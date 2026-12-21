/**
 * Host half of the session board bundle.
 *
 * The Host owns the task lifecycle used everywhere else in the plugin:
 *
 *   running ──(agent/status: idle)──▶ completed | failed | idle
 *   running ──(approval/request | user-questions/request pending)──▶ waiting ──(settled)──▶ running
 *
 * One "operation" is one running interval of an Agent: it starts when
 * `agent/status` turns `running` and ends when it turns `idle`. The outcome of
 * the last turn inside that interval decides whether the operation completed,
 * failed, or was stopped. `turn/end: completed` alone is not the notification
 * boundary because one running interval may contain several turns.
 *
 * From that lifecycle it produces:
 *  - a small JSON state feed for the browser half (`GET  /session-board/state`)
 *  - optional Windows toast notifications with the system sound (even when the
 *    DSH window is not in the foreground), raised through node-notifier's
 *    bundled snoretoast helper so no PowerShell is involved
 *  - an optional webhook (Feishu custom bot or raw JSON)
 *  - editable settings persisted through the profile's config editor
 *    (`POST /session-board/settings`)
 *
 * Nothing here writes Session events, tools, or prompts, so the model never
 * sees this plugin. Settings changes go through `ctx.configEditor.edit()`, the
 * supported way for a plugin to save its own configuration.
 */

import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import notifier from 'node-notifier'

/** Coalesced defaults; every field may be omitted from the row's `config`. */
const DEFAULTS = {
  webhookUrl: '',
  webhookKind: 'feishu',
  language: 'zh',
  notifyCompleted: true,
  notifyFailed: true,
  notifyNeedsHuman: true,
  cooldownMs: 1500,
  windowsToast: true,
  sound: true,
  /** Span of the browser's 最近 view, in hours (1–168). */
  recentHours: 6,
}

const MAX_NOTICES = 50
/** Cap notice strings before they reach command lines and webhooks. */
const MAX_TITLE = 200
const MAX_DETAIL = 500
/** Directory of this plugin's own files; the toast icon ships here. */
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
/**
 * Icon for the toast image slot. Without it snoretoast embeds its own
 * baked-in bread logo copied to %TEMP%\snoretoast\<version>\logo.png. The
 * DSH logo ships with the plugin so every install shows it, no registry
 * or host-path lookup involved.
 */
const TOAST_ICON = join(PLUGIN_DIR, 'assets', 'toast-icon.png')

const LABELS = {
  zh: {
    completed: '✅ 会话完成',
    failed: '⚠️ 会话失败',
    truncated: '⚠️ 会话输出达到上限',
    needsHuman: '🔔 需要你处理',
    approval: '等待批准工具调用',
    approvalShort: '等待批准',
    question: '等待回答提问',
    questionShort: '等待回答',
    planReview: '等待审阅计划',
    planReviewShort: '等待审阅计划',
    project: '项目',
    turn: '轮次',
    limit: '达到最大输出长度，任务可能尚未完成',
    outputLimited: '达到最大输出长度',
  },
  en: {
    completed: '✅ Session finished',
    failed: '⚠️ Session failed',
    truncated: '⚠️ Session hit its output limit',
    needsHuman: '🔔 Needs your input',
    approval: 'Waiting for tool approval',
    approvalShort: 'Waiting for approval',
    question: 'Waiting for an answer',
    questionShort: 'Waiting for an answer',
    planReview: 'Waiting for plan review',
    planReviewShort: 'Waiting for plan review',
    project: 'Project',
    turn: 'Turn',
    limit: 'Reached the output limit; the task may be incomplete',
    outputLimited: 'Reached the output limit',
  },
}

const OWNER_ONLY = (peer) => peer?.principal?.kind === 'owner'

/** Normalize a filesystem path for case-insensitive comparison on Windows. */
function normalizePath(value) {
  return String(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** Read a bounded JSON body from an IncomingMessage. */
function readJsonBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let done = false
    req.on('data', (chunk) => {
      if (done) return
      size += chunk.length
      if (size > limit) {
        done = true
        reject(new Error('request body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      done = true
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text.trim() === '' ? {} : JSON.parse(text))
      } catch {
        reject(new Error('request body is not valid JSON'))
      }
    })
    req.on('error', (error) => {
      if (done) return
      done = true
      reject(error)
    })
  })
}

/** Validate a partial settings patch; returns only the recognized fields. */
function validateSettingsPatch(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('settings must be a JSON object')
  }
  const next = {}
  if ('webhookUrl' in input) {
    if (typeof input.webhookUrl !== 'string') throw new Error('webhookUrl must be a string')
    const url = input.webhookUrl.trim()
    if (url !== '' && !/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('webhookUrl must be an http(s) URL or empty')
    next.webhookUrl = url
  }
  if ('webhookKind' in input) {
    if (input.webhookKind !== 'feishu' && input.webhookKind !== 'json') throw new Error('webhookKind must be "feishu" or "json"')
    next.webhookKind = input.webhookKind
  }
  if ('language' in input) {
    if (input.language !== 'zh' && input.language !== 'en') throw new Error('language must be "zh" or "en"')
    next.language = input.language
  }
  for (const flag of ['notifyCompleted', 'notifyFailed', 'notifyNeedsHuman', 'windowsToast', 'sound']) {
    if (flag in input) {
      if (typeof input[flag] !== 'boolean') throw new Error(`${flag} must be a boolean`)
      next[flag] = input[flag]
    }
  }
  if ('cooldownMs' in input) {
    const value = input.cooldownMs
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > 60_000) {
      throw new Error('cooldownMs must be a whole number from 0 to 60000')
    }
    next.cooldownMs = value
  }
  if ('recentHours' in input) {
    const value = input.recentHours
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 1 || value > 168) {
      throw new Error('recentHours must be a whole number from 1 to 168')
    }
    next.recentHours = value
  }
  return next
}

/** Host plugin body. */
export function apply(ctx, config) {
  const cfg = { ...DEFAULTS, ...(config !== null && typeof config === 'object' ? config : {}) }
  const bootId = randomUUID()
  const records = new Map()
  const notices = []
  const lastNotified = new Map()
  let noticeSeq = 0
  let disposed = false
  /** Last time a page asked for state; a watching page plays the chime itself. */
  let lastClientPollAt = 0

  const labels = () => LABELS[cfg.language === 'en' ? 'en' : 'zh']

  const warn = (message) => {
    try {
      ctx.logger?.warn?.(message)
    } catch {
      // A logger failure must not break the observed seam.
    }
  }

  /** Best-effort title: folded title, then project directory name, then id. */
  const titleOf = (session) => {
    let title
    try {
      title = ctx.get('sessionTitle')?.get(session)?.title
    } catch {
      title = undefined
    }
    if (typeof title === 'string' && title.trim() !== '') return title.trim()
    const cwd = session?.header?.cwd
    const dir = typeof cwd === 'string' ? basename(cwd) : ''
    return dir !== '' ? dir : String(session?.id ?? '')
  }

  /** Project label: registered Workspace title, else directory name. */
  const projectOf = (session) => {
    const cwd = session?.header?.cwd
    if (typeof cwd !== 'string' || cwd === '') return ''
    try {
      const workspaces = ctx.get('workspaceRegistry')?.list?.() ?? []
      const match = workspaces.find(item => typeof item?.path === 'string' && normalizePath(item.path) === normalizePath(cwd))
      if (typeof match?.title === 'string' && match.title !== '') return match.title
    } catch {
      // Fall through to the directory name.
    }
    const dir = basename(cwd)
    return dir !== '' ? dir : cwd
  }

  /** Subagent and side conversations are hidden by the sidebar; stay quiet for them. */
  const isInternal = (session) => {
    const header = session?.header
    if (header === undefined) return false
    // A child created by a main Session is never a task the user watches: the
    // main Session owns it, so the board and the reminders follow the parent.
    if (header.origin === 'subagent' || header.origin === 'side') return true
    if (header.parentSession !== undefined && header.parentSession !== null) return true
    if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) return true
    return false
  }

  const recordFor = (session) => {
    if (session === undefined || session === null) return undefined
    let rec = records.get(session.id)
    if (rec === undefined) {
      rec = {
        id: String(session.id),
        session,
        status: 'idle',
        pending: new Map(),
        startedAt: null,
        finishedAt: null,
        updatedAt: Date.now(),
        lastEndKind: null,
        lastError: null,
        detail: '',
        internal: isInternal(session),
      }
      records.set(rec.id, rec)
    } else {
      rec.session = session
      rec.internal = isInternal(session)
    }
    return rec
  }

  const findAgent = (id) => {
    try {
      return ctx.get('agents')?.get?.(id)
    } catch {
      return undefined
    }
  }

  // ---------------------------------------------------------------- delivery

  const deliverWebhook = (notice) => {
    const url = typeof cfg.webhookUrl === 'string' ? cfg.webhookUrl.trim() : ''
    if (!/^https?:\/\//i.test(url)) return
    const lang = labels()
    const head = lang[notice.kind] ?? notice.kind
    const lines = [`${head}｜${notice.title}`]
    if (notice.project !== '') lines.push(`${lang.project}: ${notice.project}`)
    if (notice.detail !== '') lines.push(notice.detail)
    const payload = {
      kind: notice.kind === 'needsHuman' ? 'attention' : notice.kind,
      sessionId: notice.sessionId,
      title: notice.title,
      project: notice.project,
      text: lines.join('\n'),
      detail: notice.detail,
      reason: notice.reason ?? null,
      at: new Date(notice.at).toISOString(),
    }
    const body = cfg.webhookKind === 'json' ? payload : { msg_type: 'text', content: { text: payload.text } }
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      void fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      }).then(
        (response) => {
          if (!response.ok) warn(`session-board: webhook answered HTTP ${String(response.status)}`)
        },
        (error) => warn(`session-board: webhook delivery failed: ${String(error)}`),
      ).finally(() => { clearTimeout(timer) })
    } catch (error) {
      warn(`session-board: webhook delivery failed: ${String(error)}`)
    }
  }

  const deliverWindowsToast = (notice) => {
    if (process.platform !== 'win32') return
    try {
      // A focused page with unlocked audio polls with `?chime=ready` and plays
      // its own chime, so the toast stays silent while that page is sounding.
      // Otherwise (hidden, unfocused, audio still blocked, or no page at all)
      // the toast itself carries the system notification sound.
      const pageWatching = Date.now() - lastClientPollAt < 3000
      const sound = cfg.sound === true && !pageWatching
      const label = labels()[notice.kind] ?? labels().completed
      const sub = [notice.title, notice.project].filter(Boolean).join(' · ')
      const lines = [label, sub, typeof notice.detail === 'string' ? notice.detail : ''].filter(Boolean)
      notifier.notify({
        title: lines[0] ?? label,
        message: lines.slice(1).join('\n') || label,
        // Without an icon snoretoast embeds its own bread logo; pass the DSH
        // logo that ships with the plugin.
        icon: TOAST_ICON,
        sound,
        // Returning without waiting keeps delivery fire-and-forget; errors
        // surface through the callback below.
        wait: false,
      }, (error) => {
        if (error !== null && error !== undefined) {
          warn(`session-board: Windows toast failed: ${String(error)}`)
        }
      })
    } catch (error) {
      warn(`session-board: Windows toast failed: ${String(error)}`)
    }
  }

  /** Create one notice, apply the per-Session/per-kind cooldown, and deliver it. */
  const addNotice = (kind, rec, detail, reason) => {
    if (disposed || rec === undefined || rec.internal) return
    if (kind === 'completed' && cfg.notifyCompleted !== true) return
    if ((kind === 'failed' || kind === 'truncated') && cfg.notifyFailed !== true) return
    if (kind === 'needsHuman' && cfg.notifyNeedsHuman !== true) return
    const now = Date.now()
    const key = `${rec.id}:${kind}`
    const cooldown = Number.isFinite(cfg.cooldownMs) ? Math.max(0, cfg.cooldownMs) : 0
    const previous = lastNotified.get(key) ?? 0
    if (now - previous < cooldown) return
    lastNotified.set(key, now)
    const notice = {
      seq: ++noticeSeq,
      kind,
      sessionId: rec.id,
      title: String(rec.title || titleOf(rec.session)).slice(0, MAX_TITLE),
      project: String(projectOf(rec.session)).slice(0, MAX_TITLE),
      detail: typeof detail === 'string' ? detail.slice(0, MAX_DETAIL) : '',
      reason: reason ?? null,
      at: now,
    }
    notices.push(notice)
    while (notices.length > MAX_NOTICES) notices.shift()
    deliverWebhook(notice)
    if (cfg.windowsToast === true) deliverWindowsToast(notice)
  }

  // ------------------------------------------------------------ lifecycle

  /**
   * Last *closed* turn of one Session log, or undefined when no turn is closed.
   *
   * "Closed" means a `turn/end` that no later `turn/start` has superseded. This
   * is the only source that can say an operation produced an outcome, so it
   * both seeds restored Sessions and rescues an `idle` that arrived before its
   * `turn/end` was observed.
   */
  const lastClosedTurn = (session) => {
    let events = []
    try {
      events = session?.snapshotEvents?.() ?? session?.ownEvents?.() ?? []
    } catch {
      return undefined
    }
    let lastStart
    let lastEnd
    for (let index = events.length - 1; index >= 0 && (lastStart === undefined || lastEnd === undefined); index -= 1) {
      const event = events[index]
      if (lastEnd === undefined && event?.type === 'turn/end') lastEnd = event
      else if (lastStart === undefined && event?.type === 'turn/start') lastStart = event
    }
    if (lastEnd === undefined) return undefined
    if (lastStart !== undefined && lastStart.seq > lastEnd.seq) return undefined
    const reason = lastEnd.data?.reason
    return {
      kind: reason?.kind ?? null,
      error: typeof reason?.error?.message === 'string' ? reason.error.message : null,
      at: typeof lastEnd.time === 'number' ? lastEnd.time : null,
      startedAt: typeof lastStart?.time === 'number' ? lastStart.time : null,
    }
  }

  const finalize = (rec) => {
    if (rec.status !== 'running' && rec.status !== 'waiting') return
    rec.pending.clear()
    rec.finishedAt = Date.now()
    rec.updatedAt = rec.finishedAt
    rec.title = titleOf(rec.session)
    let kind = rec.lastEndKind
    let error = rec.lastError
    if (kind === null) {
      // The idle notification can win the race against its own turn/end; read
      // the just-closed turn from the log rather than guessing.
      const closed = lastClosedTurn(rec.session)
      if (closed !== undefined) {
        kind = closed.kind
        error = error ?? closed.error
        rec.lastEndKind = closed.kind
        rec.lastError = error
      }
    }
    if (kind === 'error' || kind === 'blocked') {
      rec.status = 'failed'
      rec.detail = error || ''
      addNotice('failed', rec, rec.detail)
      return
    }
    if (kind === null || kind === 'aborted' || kind === 'interrupted' || kind === 'forked') {
      // No closed turn, stopped by the user/parent/host restart, or the Session
      // was forked mid-turn: the interval produced no result worth reporting.
      rec.status = 'idle'
      rec.detail = ''
      return
    }
    // A finished operation returns to idle: the board only distinguishes
    // 进行中 / 待审批 / 失败 / 空闲, and completion is a reminder, not a state.
    rec.status = 'idle'
    rec.detail = ''
    if (kind === 'max-tokens') {
      addNotice('truncated', rec, labels().limit)
      return
    }
    addNotice('completed', rec, '')
  }

  const handleStatus = (payload) => {
    const agent = payload?.agent
    const session = agent?.session
    if (session === undefined) return
    const rec = recordFor(session)
    const status = payload?.status
    if (status === 'running') {
      if (rec.status !== 'running' && rec.status !== 'waiting') {
        rec.startedAt = Date.now()
        rec.finishedAt = null
        rec.lastEndKind = null
        rec.lastError = null
        rec.detail = ''
        rec.status = 'running'
        rec.title = titleOf(session)
      }
      rec.updatedAt = Date.now()
      return
    }
    if (status === 'idle') {
      if (rec.status === 'running' || rec.status === 'waiting') finalize(rec)
    }
  }

  const handleSessionEvent = (session, event) => {
    if (session === undefined || event === undefined) return
    const rec = recordFor(session)
    if (event.type === 'turn/start') {
      rec.lastEndKind = null
      rec.lastError = null
      if (rec.status !== 'running' && rec.status !== 'waiting') {
        rec.status = 'running'
        rec.startedAt = event.time ?? Date.now()
        rec.finishedAt = null
        rec.detail = ''
        rec.title = titleOf(session)
        rec.updatedAt = Date.now()
      }
      return
    }
    if (event.type === 'turn/end') {
      const reason = event.data?.reason
      rec.lastEndKind = reason?.kind ?? null
      rec.lastError = reason?.kind === 'error' && typeof reason?.error?.message === 'string' ? reason.error.message : null
      rec.updatedAt = event.time ?? Date.now()
      // Normally `agent/status: idle` follows right after the last turn. If the
      // Agent is already idle (or gone) and that transition was missed, settle.
      const timer = setTimeout(() => {
        if (disposed || records.get(rec.id) !== rec) return
        if (rec.status !== 'running' && rec.status !== 'waiting') return
        const agent = findAgent(rec.id)
        if (agent === undefined || agent.status === 'idle') finalize(rec)
      }, 400)
      timer.unref?.()
      return
    }
    if (event.type === 'session/title') {
      if (typeof event.data?.title === 'string') rec.title = event.data.title
    }
  }

  const handleAgentError = (payload) => {
    const session = payload?.agent?.session
    if (session === undefined) return
    const rec = recordFor(session)
    const error = payload?.error
    if (typeof error?.message === 'string') rec.lastError = error.message
    else if (typeof error === 'string') rec.lastError = error
  }

  const beginPending = (session, kind, detail) => {
    if (session === undefined) return null
    const rec = recordFor(session)
    if (rec.internal) return null
    const token = { kind, detail }
    rec.pending.set(token, token)
    rec.status = 'waiting'
    rec.detail = detail
    rec.updatedAt = Date.now()
    addNotice('needsHuman', rec, detail, kind)
    return token
  }

  const endPending = (token) => {
    if (token?.rec === undefined) return
    const rec = token.rec
    if (!rec.pending.delete(token)) return
    if (rec.pending.size > 0) {
      const first = rec.pending.values().next().value
      rec.detail = first?.detail ?? ''
      rec.status = 'waiting'
      rec.updatedAt = Date.now()
      return
    }
    rec.detail = ''
    rec.updatedAt = Date.now()
    if (rec.status !== 'waiting') return
    const agent = findAgent(rec.id)
    if (agent !== undefined && agent.status === 'idle') {
      finalize(rec)
      return
    }
    rec.status = 'running'
  }

  const trackPending = (session, kind, detail) => {
    let token = null
    try {
      token = beginPending(session, kind, detail)
      if (token !== null) token.rec = records.get(String(session.id))
    } catch (error) {
      warn(`session-board: tracking pending interaction failed: ${String(error)}`)
    }
    return token
  }

  // -------------------------------------------------------------- seeding

  const seed = () => {
    let sessions = []
    try {
      sessions = ctx.get('sessions')?.list?.() ?? []
    } catch {
      sessions = []
    }
    for (const session of sessions) {
      const rec = recordFor(session)
      try {
        rec.title = titleOf(session)
      } catch {
        rec.title = undefined
      }
      let agent
      try {
        agent = ctx.get('agents')?.get?.(session.id)
      } catch {
        agent = undefined
      }
      const now = Date.now()
      const closed = lastClosedTurn(session)
      if (agent?.status === 'running') {
        rec.status = 'running'
        rec.startedAt = closed?.startedAt ?? now
        rec.updatedAt = now
        continue
      }
      if (closed !== undefined) {
        const kind = closed.kind
        rec.lastEndKind = kind
        rec.lastError = closed.error
        rec.startedAt = closed.startedAt
        rec.finishedAt = closed.at
        rec.updatedAt = closed.at ?? now
        if (kind === 'error' || kind === 'blocked') {
          rec.status = 'failed'
          rec.detail = rec.lastError || ''
        } else {
          // Every other closed turn — including a normal completion — reads as
          // idle; the outcome survives only for the optional detail hint.
          rec.status = 'idle'
        }
      }
    }
    // Requests already pending when the plugin (re)loads.
    try {
      const pending = ctx.get('typertGateway')?.getPendingRemoteEvents?.() ?? []
      for (const item of pending) {
        const rec = records.get(String(item.agentId))
        if (rec === undefined || rec.internal) continue
        const kind = item.event === 'approval/request' ? 'approval' : item.event === 'user-questions/request' ? 'question' : null
        if (kind === null) continue
        const detail = kind === 'approval' ? labels().approvalShort : labels().questionShort
        const token = { kind, detail, rec }
        rec.pending.set(token, token)
        rec.status = 'waiting'
        rec.detail = detail
        rec.updatedAt = Date.now()
      }
    } catch {
      // Without the gateway there is simply nothing to reconcile.
    }
  }

  seed()

  // ------------------------------------------------------------- listeners

  ctx.effect(() => ctx.on('agent/status', (payload) => {
    try {
      handleStatus(payload)
    } catch (error) {
      warn(`session-board: agent/status handling failed: ${String(error)}`)
    }
  }), 'session-board: agent lifecycle')

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    try {
      handleSessionEvent(session, event)
    } catch (error) {
      warn(`session-board: session/event handling failed: ${String(error)}`)
    }
  }), 'session-board: turn boundaries')

  ctx.effect(() => ctx.on('agent/created', (payload) => {
    try {
      if (payload?.agent?.session !== undefined) recordFor(payload.agent.session)
    } catch (error) {
      warn(`session-board: agent/created handling failed: ${String(error)}`)
    }
  }), 'session-board: agent created')

  ctx.effect(() => ctx.on('agent/error', (payload) => {
    try {
      handleAgentError(payload)
    } catch (error) {
      warn(`session-board: agent/error handling failed: ${String(error)}`)
    }
  }), 'session-board: agent errors')

  ctx.effect(() => ctx.on('session/disposed', (session) => {
    if (session !== undefined) records.delete(String(session.id))
  }), 'session-board: session disposal')

  // `prepend` puts this observer ahead of the forwarding listener so it sees
  // every request, and it always delegates with next() to keep the original
  // approval / question UI working exactly as before.
  ctx.effect(() => ctx.on('approval/request', function (request, next) {
    let token = null
    try {
      const session = request?.agent?.session
      if (session !== undefined) {
        const lang = labels()
        const tool = typeof request.toolName === 'string' ? request.toolName : ''
        const display = request.displayReason
        const reason = typeof display?.[cfg.language] === 'string'
          ? display[cfg.language]
          : (typeof request.reason === 'string' ? request.reason : '')
        const detail = [lang.approval, tool, reason].filter(Boolean).join(' · ')
        token = trackPending(session, 'approval', detail)
      }
    } catch (error) {
      warn(`session-board: approval observation failed: ${String(error)}`)
    }
    let result
    try {
      result = next()
    } catch (error) {
      try { endPending(token) } catch {}
      throw error
    }
    return Promise.resolve(result).finally(() => {
      try { endPending(token) } catch (error) { warn(`session-board: approval release failed: ${String(error)}`) }
    })
  }, { prepend: true }), 'session-board: approval reminders')

  ctx.effect(() => ctx.on('user-questions/request', function (request, next) {
    let token = null
    try {
      const session = request?.agent?.session
      if (session !== undefined) {
        const lang = labels()
        const questions = Array.isArray(request.questions) ? request.questions : []
        const first = questions[0]
        const isPlan = questions.some(item => item?.intent?.kind === 'plan-review')
        const text = typeof first?.question === 'string' ? first.question : ''
        const detail = isPlan
          ? [lang.planReview, text].filter(Boolean).join(' · ')
          : [lang.question, text].filter(Boolean).join(' · ')
        token = trackPending(session, isPlan ? 'plan-review' : 'question', detail)
      }
    } catch (error) {
      warn(`session-board: question observation failed: ${String(error)}`)
    }
    let result
    try {
      result = next()
    } catch (error) {
      try { endPending(token) } catch {}
      throw error
    }
    return Promise.resolve(result).finally(() => {
      try { endPending(token) } catch (error) { warn(`session-board: question release failed: ${String(error)}`) }
    })
  }, { prepend: true }), 'session-board: question reminders')

  ctx.effect(() => () => {
    disposed = true
  }, 'session-board: disposal guard')

  // ---------------------------------------------------------------- state

  const publicSettings = () => ({
    webhookUrl: typeof cfg.webhookUrl === 'string' ? cfg.webhookUrl : '',
    webhookKind: cfg.webhookKind === 'json' ? 'json' : 'feishu',
    language: cfg.language === 'en' ? 'en' : 'zh',
    notifyCompleted: cfg.notifyCompleted !== false,
    notifyFailed: cfg.notifyFailed !== false,
    notifyNeedsHuman: cfg.notifyNeedsHuman !== false,
    cooldownMs: Number.isFinite(cfg.cooldownMs) ? cfg.cooldownMs : DEFAULTS.cooldownMs,
    recentHours: Number.isFinite(cfg.recentHours) && cfg.recentHours >= 1 ? cfg.recentHours : DEFAULTS.recentHours,
    windowsToast: cfg.windowsToast !== false,
    sound: cfg.sound !== false,
    osToastAvailable: process.platform === 'win32',
    platform: process.platform,
    editable: ctx.get('configEditor') !== undefined && ctx.fiber?.entry !== undefined,
  })

  const snapshot = () => {
    const sessions = {}
    for (const [id, rec] of records) {
      if (rec.internal) continue
      sessions[id] = {
        status: rec.status,
        detail: rec.detail || '',
        updatedAt: rec.updatedAt,
        startedAt: rec.startedAt,
        finishedAt: rec.finishedAt,
        outcome: rec.lastEndKind,
      }
    }
    return {
      bootId,
      now: Date.now(),
      noticeSeq,
      notices: notices.slice(-MAX_NOTICES),
      sessions,
      settings: publicSettings(),
    }
  }

  const saveSettings = async (patch) => {
    const next = validateSettingsPatch(patch)
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber?.entry
    if (editor === undefined || entry === undefined) throw new Error('settings cannot be saved in this profile')
    await editor.edit(entry, (current) => ({ ...DEFAULTS, ...(current ?? {}), ...next }))
    Object.assign(cfg, next)
    return publicSettings()
  }

  // --------------------------------------------------------------- routes

  const sendJson = (res, status, value) => {
    if (res.headersSent || res.writableEnded) return
    const body = JSON.stringify(value)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body),
    })
    res.end(body)
  }

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      auth: 'required',
      path: '/session-board/state',
      handler: (req, res, peer) => {
        if (!OWNER_ONLY(peer)) {
          sendJson(res, 403, { error: 'owner access required' })
          return
        }
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'method not allowed' })
          return
        }
        try {
          let chimeReady = false
          try {
            chimeReady = new URL(req.url ?? '', 'http://localhost').searchParams.get('chime') === 'ready'
          } catch {
            chimeReady = false
          }
          if (chimeReady) lastClientPollAt = Date.now()
          sendJson(res, 200, snapshot())
        } catch (error) {
          sendJson(res, 500, { error: String(error?.message ?? error) })
        }
      },
    }), 'session-board: GET /session-board/state')

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      auth: 'required',
      path: '/session-board/settings',
      handler: async (req, res, peer) => {
        if (!OWNER_ONLY(peer)) {
          sendJson(res, 403, { error: 'owner access required' })
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' })
          return
        }
        try {
          const body = await readJsonBody(req)
          const settings = await saveSettings(body)
          sendJson(res, 200, { ok: true, settings })
        } catch (error) {
          sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'session-board: POST /session-board/settings')
  })
}

/** Pure helpers exposed for the bundle's own checks; not part of the plugin API. */
export const __internals = { DEFAULTS, validateSettingsPatch }
