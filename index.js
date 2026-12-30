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
 *    bundled snoretoast helper under DeepSeek Harness's own AppUserModelID so
 *    both the header name and header icon belong to DSH, never SnoreToast
 *  - an optional webhook (Feishu custom bot or raw JSON)
 *  - editable settings persisted through the profile's config editor
 *    (`POST /session-board/settings`)
 *
 * Nothing here writes Session events, tools, or prompts, so the model never
 * sees this plugin. Settings changes go through `ctx.configEditor.edit()`, the
 * supported way for a plugin to save its own configuration.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { randomUUID, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import net from 'node:net'
import notifier from 'node-notifier'
import z from '@deepseek-ai/schemastery'

/** Official DSH interface locales (matches @deepseek-ai/dsh-client-locale). */
export const SUPPORTED_LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
const NOTICE_LANGUAGES = ['auto', ...SUPPORTED_LOCALES]

/** Map a BCP 47 locale tag ('zh-CN', 'pt-BR', …) to one of the 8 official ids. */
function normalizeLocaleId(value) {
  if (typeof value !== 'string') return undefined
  const tag = value.trim().toLowerCase()
  if (tag === '') return undefined
  if (SUPPORTED_LOCALES.includes(tag)) return tag
  const primary = tag.split('-')[0]
  return SUPPORTED_LOCALES.includes(primary) ? primary : undefined
}

/** Coalesced defaults; every field may be omitted from the row's `config`. */
const DEFAULTS = {
  webhookUrl: '',
  webhookKind: 'feishu',
  /** 'auto' follows the user's current DSH locale; or one of the 8 official ids. */
  language: 'auto',
  notifyCompleted: true,
  notifyFailed: true,
  notifyNeedsHuman: true,
  cooldownMs: 1500,
  windowsToast: true,
  inAppNotification: true,
  sound: true,
  /** Span of the browser's 最近 view, in hours (1–168). */
  recentHours: 6,
  /** Desktop pet: a small always-on-top floating window (Windows Desktop). */
  desktopPet: false,
  /** Take over the native left workspace browser by default (shadowing priority). */
  takeoverWorkspace: true,
}

/** Persist failed-Session outcomes across Host restarts for this long at most. */
const FAILED_PERSIST_TTL_MS = 7 * 24 * 60 * 60 * 1000
const FAILED_PERSIST_MAX = 30
/** Debounce for writing the failed-Sessions cache file. */
const FAILED_PERSIST_DEBOUNCE_MS = 300

/** Pure helper: read the last *closed* turn from an event array. */
function lastClosedTurnInEvents(events) {
  if (!Array.isArray(events)) return undefined
  let lastStart
  let lastEnd
  for (let index = events.length - 1; index >= 0 && (lastStart === undefined || lastEnd === undefined); index -= 1) {
    const event = events[index]
    if (lastEnd === undefined && event?.type === 'turn/end') lastEnd = event
    else if (lastStart === undefined && event?.type === 'turn/start') lastStart = event
  }
  if (lastEnd === undefined) return undefined
  if (lastStart !== undefined && Number(lastStart.seq ?? 0) > Number(lastEnd.seq ?? 0)) return undefined
  const reason = lastEnd.data?.reason
  return {
    kind: reason?.kind ?? null,
    error: typeof reason?.error?.message === 'string' ? reason.error.message : null,
    at: typeof lastEnd.time === 'number' ? lastEnd.time : null,
    startedAt: typeof lastStart?.time === 'number' ? lastStart.time : null,
  }
}

const MAX_NOTICES = 50
/** Cap notice strings before they reach command lines and webhooks. */
const MAX_TITLE = 200
const MAX_DETAIL = 500
/**
 * AppUserModelID registered for DeepSeek Harness Desktop (its Start Menu shortcut
 * carries this id, and HKCU\Software\Classes\AppUserModelId\com.deepseek.dsh
 * holds DisplayName="DeepSeek Harness" plus the DSH icon). Passing it as
 * node-notifier's `appName` becomes snoretoast's `-appID`, which also stops
 * snoretoast from falling back to its own `Snore.DesktopToasts.*` identity.
 */
const WINDOWS_TOAST_APP_ID = 'com.deepseek.dsh'
/** Directory of this plugin's own files; the toast icon ships here. */
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
/**
 * Icon for the toast image slot. Without it snoretoast embeds its own
 * baked-in bread logo copied to %TEMP%\snoretoast\<version>\logo.png. The
 * DSH logo ships with the plugin so every install shows it, no registry
 * or host-path lookup involved.
 */
const TOAST_ICON = join(PLUGIN_DIR, 'assets', 'toast-icon.png')

/**
 * `desktopPet` is volatile so toggling it persists through configEditor.edit
 * without remounting this plugin (no session-board reload and no pet restart
 * when unrelated settings are saved through a volatile-aware path). Cordis
 * passes volatile fields as `{ get() }` references inside the resolved config.
 * `takeoverWorkspace` is volatile for the same reason: flipping it swaps the
 * `sidebar.workspaces` occupant live without restarting the Host plugin.
 */
export const Config = z.object({
  webhookUrl: z.string().default(DEFAULTS.webhookUrl),
  webhookKind: z.union(['feishu', 'json']).default(DEFAULTS.webhookKind),
  language: z.union(NOTICE_LANGUAGES).default(DEFAULTS.language),
  notifyCompleted: z.boolean().default(DEFAULTS.notifyCompleted),
  notifyFailed: z.boolean().default(DEFAULTS.notifyFailed),
  notifyNeedsHuman: z.boolean().default(DEFAULTS.notifyNeedsHuman),
  cooldownMs: z.number().default(DEFAULTS.cooldownMs),
  windowsToast: z.boolean().default(DEFAULTS.windowsToast),
  inAppNotification: z.boolean().default(DEFAULTS.inAppNotification),
  sound: z.boolean().default(DEFAULTS.sound),
  recentHours: z.number().default(DEFAULTS.recentHours),
  desktopPet: z.boolean().default(DEFAULTS.desktopPet).volatile(),
  takeoverWorkspace: z.boolean().default(DEFAULTS.takeoverWorkspace).volatile(),
})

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
  ja: {
    completed: '✅ セッション完了',
    failed: '⚠️ セッション失敗',
    truncated: '⚠️ セッションが出力上限に達しました',
    needsHuman: '🔔 対応が必要です',
    approval: 'ツール実行の承認待ち',
    approvalShort: '承認待ち',
    question: '質問への回答待ち',
    questionShort: '回答待ち',
    planReview: '計画レビュー待ち',
    planReviewShort: '計画レビュー待ち',
    project: 'プロジェクト',
    turn: 'ターン',
    limit: '最大出力長に達しました。タスクが未完了の可能性があります',
    outputLimited: '最大出力長に到達',
  },
  es: {
    completed: '✅ Sesión terminada',
    failed: '⚠️ Sesión fallida',
    truncated: '⚠️ La sesión alcanzó el límite de salida',
    needsHuman: '🔔 Necesita tu atención',
    approval: 'Esperando aprobación de herramienta',
    approvalShort: 'Esperando aprobación',
    question: 'Esperando una respuesta',
    questionShort: 'Esperando respuesta',
    planReview: 'Esperando revisión del plan',
    planReviewShort: 'Revisión del plan',
    project: 'Proyecto',
    turn: 'Turno',
    limit: 'Se alcanzó el límite de salida; la tarea puede estar incompleta',
    outputLimited: 'Límite de salida alcanzado',
  },
  fr: {
    completed: '✅ Session terminée',
    failed: '⚠️ Session échouée',
    truncated: '⚠️ Limite de sortie atteinte pour la session',
    needsHuman: '🔔 Votre intervention est requise',
    approval: 'En attente d’approbation d’un outil',
    approvalShort: 'En attente d’approbation',
    question: 'En attente d’une réponse',
    questionShort: 'En attente d’une réponse',
    planReview: 'En attente de relecture du plan',
    planReviewShort: 'Relecture du plan',
    project: 'Projet',
    turn: 'Tour',
    limit: 'Limite de sortie atteinte ; la tâche peut être incomplète',
    outputLimited: 'Limite de sortie atteinte',
  },
  de: {
    completed: '✅ Sitzung abgeschlossen',
    failed: '⚠️ Sitzung fehlgeschlagen',
    truncated: '⚠️ Sitzung hat das Ausgabelimit erreicht',
    needsHuman: '🔔 Ihre Eingabe wird benötigt',
    approval: 'Wartet auf Tool-Freigabe',
    approvalShort: 'Wartet auf Freigabe',
    question: 'Wartet auf eine Antwort',
    questionShort: 'Wartet auf Antwort',
    planReview: 'Wartet auf Planprüfung',
    planReviewShort: 'Planprüfung ausstehend',
    project: 'Projekt',
    turn: 'Runde',
    limit: 'Ausgabelimit erreicht; die Aufgabe ist möglicherweise unvollständig',
    outputLimited: 'Ausgabelimit erreicht',
  },
  ru: {
    completed: '✅ Сессия завершена',
    failed: '⚠️ Сессия завершилась с ошибкой',
    truncated: '⚠️ Сессия достигла лимита вывода',
    needsHuman: '🔔 Требуется ваше участие',
    approval: 'Ожидание одобрения инструмента',
    approvalShort: 'Ожидание одобрения',
    question: 'Ожидание ответа на вопрос',
    questionShort: 'Ожидание ответа',
    planReview: 'Ожидание проверки плана',
    planReviewShort: 'Проверка плана',
    project: 'Проект',
    turn: 'Ход',
    limit: 'Достигнут лимит вывода; задача может быть не завершена',
    outputLimited: 'Достигнут лимит вывода',
  },
  pt: {
    completed: '✅ Sessão concluída',
    failed: '⚠️ Sessão falhou',
    truncated: '⚠️ Sessão atingiu o limite de saída',
    needsHuman: '🔔 Precisa da sua atenção',
    approval: 'Aguardando aprovação de ferramenta',
    approvalShort: 'Aguardando aprovação',
    question: 'Aguardando uma resposta',
    questionShort: 'Aguardando resposta',
    planReview: 'Aguardando revisão do plano',
    planReviewShort: 'Revisão do plano',
    project: 'Projeto',
    turn: 'Turno',
    limit: 'Limite de saída atingido; a tarefa pode estar incompleta',
    outputLimited: 'Limite de saída atingido',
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
    if (!NOTICE_LANGUAGES.includes(input.language)) throw new Error(`language must be "auto" or one of ${SUPPORTED_LOCALES.join(', ')}`)
    next.language = input.language
  }
  for (const flag of ['notifyCompleted', 'notifyFailed', 'notifyNeedsHuman', 'windowsToast', 'inAppNotification', 'sound', 'desktopPet', 'takeoverWorkspace']) {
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

/** Host plugin body. The optional third argument is a test-only seam. */
export function apply(ctx, config, deps = {}) {
  const spawnChild = deps.spawn ?? spawn
  const netModule = deps.net ?? net
  const petNotifier = deps.notifier ?? notifier
  const petRestartDelayMs = Number.isFinite(deps.petRestartDelayMs) ? deps.petRestartDelayMs : 2000
  const petReadyTimeoutMs = Number.isFinite(deps.petReadyTimeoutMs) ? deps.petReadyTimeoutMs : 15_000
  const platform = deps.platform ?? process.platform
  const petAvailableFn = deps.petAvailable ?? (() => platform === 'win32' && process.env.ELECTRON_RUN_AS_NODE === '1')
  const rawCfg = config !== null && typeof config === 'object' ? config : {}
  const cfg = { ...DEFAULTS, ...rawCfg }
  // Volatile fields are wrapped by schemastery in `{ get() }` references so
  // in-place updates (loader/volatile-update) are visible without a remount.
  const petConfigRef = cfg.desktopPet !== null && typeof cfg.desktopPet === 'object' && typeof cfg.desktopPet.get === 'function'
    ? cfg.desktopPet
    : null
  let petFlagLocal = petConfigRef !== null ? petConfigRef.get() === true : cfg.desktopPet === true
  let petOverrideActive = false
  Object.defineProperty(cfg, 'desktopPet', {
    configurable: true,
    enumerable: true,
    get: () => {
      if (petConfigRef !== null && !petOverrideActive) return petConfigRef.get() === true
      return petFlagLocal
    },
    set: (value) => {
      petOverrideActive = true
      petFlagLocal = value === true
    },
  })
  const takeoverConfigRef = rawCfg.takeoverWorkspace !== null && typeof rawCfg.takeoverWorkspace === 'object'
    && typeof rawCfg.takeoverWorkspace.get === 'function'
    ? rawCfg.takeoverWorkspace
    : null
  let takeoverLocal = takeoverConfigRef !== null ? takeoverConfigRef.get() !== false : cfg.takeoverWorkspace !== false
  let takeoverOverrideActive = false
  let pendingTakeoverTarget = null
  Object.defineProperty(cfg, 'takeoverWorkspace', {
    configurable: true,
    enumerable: true,
    get: () => {
      if (takeoverConfigRef !== null && !takeoverOverrideActive) return takeoverConfigRef.get() !== false
      return takeoverLocal
    },
    set: (value) => {
      takeoverOverrideActive = true
      takeoverLocal = value !== false
    },
  })
  const bootId = randomUUID()
  const records = new Map()
  const notices = []
  const lastNotified = new Map()
  let noticeSeq = 0
  let disposed = false
  let settingsQueue = Promise.resolve()

  // Persist failed-Session outcomes so a DSH restart does not make the 失败 list vanish.
  // Snapshot file lives in DSH cache dir (or os temp when cache dir service is absent).
  const failedCacheFile = deps.failedCacheFile ?? join(
    process.env.DSH_CACHE_DIR || join(homedir(), '.dsh', 'cache'),
    'session-board', 'failed-sessions.json',
  )
  let failedPersistTimer = null
  let failedPersistSeq = 0
  let initialFailureRestoreDone = false

  /** Last time a page asked for state; a watching page plays the chime itself. */
  let lastClientPollAt = 0

  // Browser-reported active DSH UI locale (includes browser-derived selection
  // when the user never picked an explicit preference).
  let clientLocale = undefined

  /** Read the explicit Host `locale.preference` persisted by dsh-client-locale. */
  const hostLocalePreference = () => {
    try {
      const entries = ctx.get('configEditor')?.entries?.() ?? []
      for (const entry of entries) {
        const id = entry?.options?.id ?? entry?.id
        const name = entry?.options?.name ?? entry?.name
        if (id !== 'locale' && name !== '@deepseek-ai/dsh-client-locale') continue
        const rawConfig = entry?.fiber?.config ?? entry?.config ?? entry?.options?.config ?? {}
        let value = rawConfig?.preference
        if (value !== null && typeof value === 'object' && typeof value.get === 'function') value = value.get()
        const normalized = normalizeLocaleId(value)
        if (normalized !== undefined) return normalized
      }
    } catch { /* best-effort */ }
    return undefined
  }

  /** Current DSH interface locale: browser-reported > persisted preference > en. */
  const uiLocale = () => clientLocale ?? hostLocalePreference() ?? 'en'
  /** Effective notice language: explicit setting or current DSH interface locale. */
  const noticeLanguage = () => (cfg.language !== 'auto' && SUPPORTED_LOCALES.includes(cfg.language) ? cfg.language : uiLocale())
  const labels = () => LABELS[noticeLanguage()] ?? LABELS.en

  /** Record the polling browser's DSH locale; push updates to the pet on change. */
  const reportClientLocale = (value) => {
    const normalized = normalizeLocaleId(value)
    if (normalized === undefined || normalized === clientLocale) return
    clientLocale = normalized
    schedulePetPush()
  }

  const warn = (message) => {
    try {
      ctx.logger?.warn?.(message)
    } catch {
      // A logger failure must not break the observed seam.
    }
  }

  function collectPersistableFailures() {
    const now = Date.now()
    const items = []
    for (const rec of records.values()) {
      if (rec.internal || rec.status !== 'failed') continue
      if (now - (rec.updatedAt ?? 0) > FAILED_PERSIST_TTL_MS) continue
      items.push({
        id: rec.id,
        title: typeof rec.title === 'string' ? rec.title : undefined,
        detail: typeof rec.detail === 'string' ? rec.detail : '',
        updatedAt: rec.updatedAt ?? now,
        finishedAt: rec.finishedAt ?? rec.updatedAt ?? now,
      })
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt)
    return items.slice(0, FAILED_PERSIST_MAX)
  }

  function schedulePersistFailedOutcomes() {
    if (disposed) return
    const mySeq = ++failedPersistSeq
    if (failedPersistTimer !== null) clearTimeout(failedPersistTimer)
    failedPersistTimer = setTimeout(() => {
      failedPersistTimer = null
      if (disposed) return
      void writeFailedCacheNow()
    }, FAILED_PERSIST_DEBOUNCE_MS)
    failedPersistTimer.unref?.()
    void mySeq
  }

  async function writeFailedCacheNow() {
    const payload = { version: 1, writtenAt: Date.now(), items: collectPersistableFailures() }
    const tmpPath = `${failedCacheFile}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    try {
      await mkdir(dirname(failedCacheFile), { recursive: true })
      await writeFile(tmpPath, JSON.stringify(payload), 'utf8')
      await rename(tmpPath, failedCacheFile)
    } catch (err) {
      warn(`session-board: failed-state cache write skipped: ${String(err?.message ?? err)}`)
    }
  }

  /** Recover cached failed outcomes whose durable log still ends in a failed turn. */
  async function restorePersistedFailures() {
    let raw
    let cacheMissing = false
    try {
      raw = await readFile(failedCacheFile, 'utf8')
    } catch {
      cacheMissing = true
    }
    let parsed = null
    if (!cacheMissing) {
      try { parsed = JSON.parse(raw) } catch { return }
    }
    const items = Array.isArray(parsed?.items) ? parsed.items.slice(0, FAILED_PERSIST_MAX) : []
    const query = ctx.get('sessionQuery')
    const now = Date.now()

    // One-time backfill when upgrading from a version without the cache file:
    // inspect only the most recently updated main Sessions via read-only sessionQuery
    // and adopt those whose last closed turn is still failed within the last 24 hours.
    const extraCandidates = []
    if (cacheMissing && query && typeof query.listSessions === 'function') {
      try {
        const recordsList = await query.listSessions()
        const candidates = (recordsList ?? [])
          .filter(r => {
            const h = r?.header
            if (!h || h.origin === 'subagent' || h.origin === 'side' || h.parentSession != null) return false
            if (r.formatStatus === 'migration-required') return false
            return true
          })
          .map(r => ({ id: String(r.header.id), lastAt: Number(r.header.updatedAt ?? r.header.createdAt ?? 0) || 0 }))
          .sort((a, b) => b.lastAt - a.lastAt)
          .slice(0, 25)
        for (const c of candidates) {
          if (!items.some(it => it.id === c.id)) extraCandidates.push({ id: c.id, updatedAt: now, detail: '' })
        }
      } catch (err) {
        warn(`session-board: failed-state backfill listing skipped: ${String(err?.message ?? err)}`)
      }
    }
    const allCandidates = [...items, ...extraCandidates]
    let changed = false
    for (const item of allCandidates) {
      if (disposed) return
      if (!item || typeof item.id !== 'string' || item.id === '') continue
      // Cached items honor 7-day TTL; one-time backfill items are limited to the last 24h.
      const maxAge = items.includes(item) ? FAILED_PERSIST_TTL_MS : 24 * 60 * 60 * 1000
      if (now - (Number(item.updatedAt) || 0) > maxAge) continue
      if (findAgent(item.id)?.status === 'running') continue
      const existing = records.get(item.id)
      if (existing && (existing.status === 'running' || existing.status === 'waiting' || existing.status === 'failed')) continue

      // Verify against durable log when sessionQuery is available so a turn
      // superseded while we were offline is never resurrected as failed.
      let closed
      let header
      if (query && typeof query.observeSession === 'function') {
        let obs
        try {
          obs = await query.observeSession(item.id, { projectionMode: 'none' })
          if (disposed) { closeObservation(obs); return }
          header = obs.header
          const events = Array.isArray(obs.events) ? obs.events : (obs.data?.snapshotEvents?.() ?? [])
          closed = lastClosedTurnInEvents(events)
        } catch {
          // Session deleted or unreadable: skip.
          continue
        } finally {
          closeObservation(obs)
        }
          if (closed === undefined || (closed.kind !== 'error' && closed.kind !== 'blocked')) continue
        if (!items.includes(item) && Number(closed.at ?? 0) < now - maxAge) continue
      }
      // Re-check live status after await in case the session started meanwhile.
      const afterAgent = findAgent(item.id)
      if (afterAgent && afterAgent.status === 'running') continue
      const recAfter = records.get(item.id)
      if (recAfter && (recAfter.status === 'running' || recAfter.status === 'waiting')) continue

      const sessionLike = recAfter?.session ?? { id: header?.id ?? item.id, header: header ?? { cwd: undefined } }
      const rec = recordFor(sessionLike)
      rec.status = 'failed'
      rec.detail = closed?.error || item.detail || ''
      rec.lastEndKind = closed?.kind || 'error'
      rec.lastError = rec.detail || null
      rec.startedAt = closed?.startedAt ?? null
      rec.finishedAt = closed?.at ?? (item.finishedAt || item.updatedAt)
      rec.updatedAt = closed?.at ?? item.updatedAt ?? now
      if (header?.origin === 'subagent' || header?.origin === 'side' || header?.parentSession != null) rec.internal = true
      if (typeof item.title === 'string' && item.title !== '') rec.title = item.title
      changed = true
    }
    if (changed && !disposed) {
      schedulePetPush()
      schedulePersistFailedOutcomes()
    }
  }

  function closeObservation(obs) {
    if (!obs) return
    try {
      if (typeof obs.dispose === 'function') obs.dispose()
      else if (typeof obs[Symbol.dispose] === 'function') obs[Symbol.dispose]()
    } catch { /* best-effort */ }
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
    try {
      const registry = ctx.get('workspaceRegistry')
      const workspaces = registry?.list?.() ?? []
      // Membership is tracked by Workspace id since DSH 0.4.0; fall back to the
      // default environment's main directory for sessions outside accounting.
      let match = typeof registry?.resolveBySession === 'function' && session?.id !== undefined
        ? registry.resolveBySession(session.id)
        : undefined
      if (!match && typeof cwd === 'string' && cwd !== '') {
        const mainDirOf = (item) => {
          if (registry?.environments && item?.defaultEnvironmentId !== undefined) {
            try { return registry.environments.mainDirectory(item.defaultEnvironmentId) } catch { /* missing env */ }
          }
          return typeof item?.path === 'string' ? item.path : undefined
        }
        match = workspaces.find(item => {
          const dir = mainDirOf(item)
          return typeof dir === 'string' && normalizePath(dir) === normalizePath(cwd)
        })
      }
      if (typeof match?.title === 'string' && match.title !== '') return match.title
    } catch {
      // Fall through to the directory name.
    }
    if (typeof cwd !== 'string' || cwd === '') return ''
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

  /**
   * Ask DSH Desktop's own single-instance handler to restore and focus its main
   * window. In Desktop's Electron-as-Node Host, `process.execPath` is the DSH
   * executable; launching it again hands off to the running instance and quits.
   */
  const wakeMainWindow = () => {
    if (typeof deps.wakeMainWindow === 'function') {
      deps.wakeMainWindow()
      return
    }
    const exe = process.execPath
    if (!exe || /node(\.exe)?$/i.test(exe)) return
    try {
      // Host inherits ELECTRON_RUN_AS_NODE=1 from Electron's utility process.
      // Launching DSH.exe without stripping it runs a plain Node process that
      // exits immediately instead of triggering the single-instance focus.
      const env = { ...process.env }
      delete env.ELECTRON_RUN_AS_NODE
      const child = spawnChild(exe, [], {
        env,
        cwd: dirname(exe),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
      child.unref?.()
    } catch (error) {
      warn(`session-board: waking DSH window failed: ${String(error)}`)
    }
  }

  const deliverWindowsToast = (notice) => {
    if (platform !== 'win32') return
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
      petNotifier.notify({
        title: lines[0] ?? label,
        message: lines.slice(1).join('\n') || label,
        // `appName` maps to snoretoast's -appID. Without it snoretoast uses its
        // own AppUserModelID (`Snore.DesktopToasts.*`), making the toast header
        // show "SnoreToast" and the bread icon. Point it at DeepSeek Harness's
        // registered AppUserModelID so the header name and header icon belong
        // to DSH.
        appName: WINDOWS_TOAST_APP_ID,
        // Without an icon snoretoast embeds its own bread logo in the body; pass
        // the DSH logo that ships with the plugin.
        icon: TOAST_ICON,
        sound,
        wait: false,
      }, (error, response) => {
        // node-notifier resolves on snoretoast's pipe result; clicking the
        // banner yields 'activate'. Bring DSH forward and open that Session.
        // With a registered AppUserModelID (non-fallback mode), snoretoast's
        // Activated handler exits with code 0 without writing to the named
        // pipe, so node-notifier reports `(null, undefined)` on a body click.
        // Dismissal reports 'dismissed' and timeout reports 'timeout', so
        // matching `(null, undefined)` only triggers on an actual click.
        if (response === 'activate' || (error === null && response === undefined)) {
          wakeMainWindow()
          requestOpen(notice.sessionId)
        }
        // Exit code 3 is snoretoast's normal EVENT_TIMEOUT exit once the banner
        // disappears from screen (node-notifier maps it to 'timeout' too). It is
        // not a delivery failure — the toast already appeared and timed out.
        if (error !== null && error !== undefined && error?.code !== 3) {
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
    return lastClosedTurnInEvents(events)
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
      schedulePersistFailedOutcomes()
      addNotice('failed', rec, rec.detail)
      schedulePetPush()
      return
    }
    schedulePersistFailedOutcomes()
    if (kind === null || kind === 'aborted' || kind === 'interrupted' || kind === 'forked') {
      // No closed turn, stopped by the user/parent/host restart, or the Session
      // was forked mid-turn: the interval produced no result worth reporting.
      rec.status = 'idle'
      rec.detail = ''
      schedulePetPush()
      return
    }
    // A finished operation returns to idle: the board only distinguishes
    // 进行中 / 待审批 / 失败 / 空闲, and completion is a reminder, not a state.
    rec.status = 'idle'
    rec.detail = ''
    if (kind === 'max-tokens') {
      addNotice('truncated', rec, labels().limit)
      schedulePetPush()
      return
    }
    addNotice('completed', rec, '')
    schedulePetPush()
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
      schedulePetPush()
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
      schedulePetPush()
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
      schedulePetPush()
      return
    }
    if (event.type === 'session/title') {
      if (typeof event.data?.title === 'string') rec.title = event.data.title
      schedulePetPush()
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
    schedulePetPush()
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
      schedulePetPush()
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
    schedulePetPush()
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

  // ---------------------------------------------------------- desktop pet

  /**
   * Latest navigation intent raised by the desktop pet. It stays pending until
   * a browser page acknowledges the result, so a slow/new page cannot lose it
   * merely by establishing its polling baseline.
   */
  let openSeq = 0
  let openRequest = null

  const requestOpen = (sessionId, petRequestId) => {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') return
    // Echo the pet's own requestId so openResult routes back to the click
    // that raised it; a stale pending request is simply replaced.
    const id = typeof petRequestId === 'string' && petRequestId !== '' ? petRequestId.slice(0, 64) : String(++openSeq)
    const petId = typeof petRequestId === 'string' && petRequestId !== '' ? petRequestId.slice(0, 64) : null
    openRequest = { seq: ++openSeq, requestId: id, sessionId: sessionId.slice(0, 128), status: 'pending', ...(petId !== null ? { petRequestId: petId } : {}) }
    return id
  }

  const acceptOpenResult = (requestId, ok, error) => {
    if (openRequest?.requestId !== requestId) return false
    if (!ok) warn(`session-board: pet open session failed: ${String(error ?? '')}`)
    if (openRequest.petRequestId) petSend({ type: 'openResult', requestId, ok, error: ok ? '' : String(error ?? '') })
    openRequest = null
    return true
  }

  /**
   * The pet is a WPF window owned by a PowerShell child, talking over a
   * loopback TCP socket. WPF is part of Windows' .NET Framework, so no extra
   * runtime is needed. Only this process pair can use the channel.
   */
  // `pet.child` stays non-null until its process actually exits, and
  // `pet.stopping` marks a child that is draining its WPF windows after a
  // `shutdown` request. Keeping both prevents two overlapping PowerShell pets
  // (and lets a rapid off→on toggle start the next pet only after the previous
  // one has really exited).
  const pet = {
    child: null,
    socket: undefined,
    server: null,
    token: null,
    ready: false,
    stopping: false,
    stopPromise: null,
    onExit: null,
    forceKillTimer: null,
    restarts: 0,
    restartTimer: null,
    readyTimer: null,
    disableInFlight: false,
    startingPromise: null,
  }
  let petPushTimer = null
  let petStatus = cfg.desktopPet === true ? 'starting' : 'off'
  let petError = null

  // The DSH Desktop Host runs as Electron in Node mode: ELECTRON_RUN_AS_NODE
  // is set and process.versions.electron is undefined there, so that marker —
  // not versions.electron — identifies "Desktop on Windows" for the pet.
  const petAvailable = petAvailableFn
  const desiredPet = () => !disposed && cfg.desktopPet === true && petAvailable()

  /** The pet shows exactly what the board calls 进行中 / 待审批. */
  const petSessions = () => {
    const rows = []
    for (const rec of records.values()) {
      if (rec.internal) continue
      if (rec.status !== 'running' && rec.status !== 'waiting') continue
      rows.push({
        id: rec.id,
        title: String(rec.title || titleOf(rec.session)).slice(0, MAX_TITLE),
        project: String(projectOf(rec.session)).slice(0, MAX_TITLE),
        status: rec.status,
        detail: String(rec.detail || '').slice(0, MAX_DETAIL),
        startedAt: rec.startedAt,
        updatedAt: rec.updatedAt,
      })
    }
    rows.sort((left, right) => (left.status === right.status
      ? right.updatedAt - left.updatedAt
      : left.status === 'waiting' ? -1 : 1))
    return rows.slice(0, 30)
  }

  const petSendRaw = (writer, message) => {
    if (writer === undefined || writer.destroyed) return
    try {
      writer.write(`${JSON.stringify(message)}\n`)
    } catch {
      // A broken socket is handled by its close listener.
    }
  }

  const petSend = (message) => {
    if (pet.child === null || pet.stopping) return
    petSendRaw(pet.socket, message)
  }

  const pushPetState = () => {
    if (pet.child === null || pet.stopping || !pet.ready) return
    petSend({
      type: 'state',
      now: Date.now(),
      language: uiLocale(),
      sessions: petSessions(),
    })
  }

  /** Coalesce a burst of lifecycle events into one snapshot. */
  const schedulePetPush = () => {
    if (pet.child === null || pet.stopping || !pet.ready || petPushTimer !== null) return
    petPushTimer = setTimeout(() => {
      petPushTimer = null
      pushPetState()
    }, 200)
    petPushTimer.unref?.()
  }

  const clearPetTimer = (key) => {
    const timer = key === 'pushTimer' ? petPushTimer : pet[key]
    if (timer !== null && timer !== undefined) {
      clearTimeout(timer)
      if (key === 'pushTimer') petPushTimer = null
      else pet[key] = null
    }
  }

  const closePetServer = (server) => {
    if (server === null || server === undefined) return
    try { server.close() } catch { /* already closed */ }
  }

  /**
   * Politely stop the current child (it saves its position and closes its WPF
   * windows on `shutdown`), then resolve only once that child has exited.
   * Force-kills after 1.5 s if the child is unresponsive.
   */
  const beginStopPet = () => {
    clearPetTimer('restartTimer')
    clearPetTimer('readyTimer')
    clearPetTimer('pushTimer')
    const child = pet.child
    if (child === null) {
      const server = pet.server
      pet.server = null
      pet.socket = undefined
      pet.ready = false
      pet.stopping = false
      closePetServer(server)
      return Promise.resolve()
    }
    if (pet.stopPromise !== null) return pet.stopPromise
    pet.stopping = true
    pet.ready = false
    if (petStatus !== 'failed') petStatus = 'stopping'
    let resolveDone
    const done = new Promise((resolve) => { resolveDone = resolve })
    pet.stopPromise = done
    pet.onExit = resolveDone
    const forceFinish = () => {
      if (pet.child !== child) return
      // Process did not emit `exit` in time: forget it and treat it as gone.
      try { child.kill() } catch { /* already gone */ }
      child.removeAllListeners('exit')
      childExited(child, null)
    }
    pet.forceKillTimer = setTimeout(() => {
      pet.forceKillTimer = null
      try { child.kill() } catch { /* already gone */ }
      const fallback = setTimeout(forceFinish, 1000)
      fallback.unref?.()
    }, 1500)
    pet.forceKillTimer.unref?.()
    // Ask politely: pet.ps1's 100 ms drain timer handles `shutdown` on its UI
    // thread, persists the cat's position, and closes all owned windows.
    petSendRaw(pet.socket, { type: 'shutdown' })
    return done
  }

  /**
   * Single exit path for a pet child (natural exit, shutdown exit, or
   * force-kill fallback). `code` is null for the fallback (no exit event).
   */
  const childExited = (child, code) => {
    clearPetTimer('readyTimer')
    clearPetTimer('forceKillTimer')
    const server = pet.server
    const wasStopping = pet.stopping
    const resolveExit = pet.onExit
    pet.onExit = null
    if (pet.child === child) {
      pet.child = null
      pet.ready = false
      pet.stopping = false
      pet.stopPromise = null
      pet.socket = undefined
      pet.server = null
      pet.token = null
      closePetServer(server)
    } else {
      closePetServer(null)
      resolveExit?.()
      return
    }
    resolveExit?.()

    if (disposed || !desiredPet()) {
      if (petStatus !== 'failed') petStatus = 'off'
      reconcilePet()
      return
    }
    if (petStatus === 'failed') {
      // A startup failure already recorded its reason; do not crash-loop.
      return
    }
    if (wasStopping) {
      // Intentional stop that was superseded by a newer "turn on" request:
      // restart immediately (we only reached here after the old child exited).
      pet.restarts = 0
      petStatus = 'starting'
      void startPet()
      return
    }
    if (pet.restarts >= 5) {
      failPet('the desktop pet kept crashing; turn it off and on to retry')
      return
    }
    pet.restarts += 1
    petStatus = 'starting'
    pet.restartTimer = setTimeout(() => {
      pet.restartTimer = null
      if (!disposed && desiredPet() && pet.child === null) void startPet()
    }, petRestartDelayMs)
    pet.restartTimer.unref?.()
  }

  const failPet = (message) => {
    petStatus = 'failed'
    petError = String(message).slice(0, MAX_DETAIL)
    warn(`session-board: desktop pet failed: ${petError}`)
    void beginStopPet()
  }

  const handlePetMessage = (line, source) => {
    // Ignore messages from a retired generation (e.g. an old process draining
    // its last stdout lines while a replacement is starting).
    if (source && (source.child !== pet.child || source.server !== pet.server)) return
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message?.type === 'open') {
      requestOpen(message.sessionId, message.requestId)
      return
    }
    if (message?.type === 'ready') {
      if (pet.child !== null && !pet.stopping && !disposed && desiredPet()) {
        petStatus = 'running'
        petError = null
        pet.ready = true
        pet.restarts = 0
        clearPetTimer('readyTimer')
        pushPetState()
      } else if (pet.child !== null) {
        petSendRaw(pet.socket, { type: 'shutdown' })
      }
      return
    }
    if (message?.type === 'disable') {
      // The pet's close button is the same setting as the board's switch, so
      // it persists through the config editor like every other change.
      if (pet.disableInFlight || cfg.desktopPet !== true) return
      pet.disableInFlight = true
      // Reflect "closing" on the board switch immediately rather than waiting
      // for config persistence + the next poll tick.
      if (petStatus !== 'failed') petStatus = 'stopping'
      void saveSettings({ desktopPet: false }).then(
        () => {
          pet.disableInFlight = false
          petSend({ type: 'disableResult', ok: true })
          reconcilePet()
        },
        (error) => {
          pet.disableInFlight = false
          warn(`session-board: disabling the pet failed: ${String(error)}`)
          if (pet.child !== null && !pet.stopping && petStatus !== 'failed') petStatus = pet.ready ? 'running' : 'starting'
          petSend({ type: 'disableResult', ok: false, error: String(error?.message ?? error) })
        },
      )
    }
  }

  const startPet = async () => {
    if (pet.child !== null || disposed || !desiredPet()) return
    // Two reconcile paths (e.g. the volatile-update event fired by
    // configEditor.edit and the follow-up inside saveSettings) can both run
    // while `await listen()` is still pending and `pet.child` is still null.
    // Only one start attempt may be in flight at a time.
    if (pet.startingPromise !== null) return pet.startingPromise
    const attempt = startPetOnce()
    pet.startingPromise = attempt
    try {
      await attempt
    } finally {
      if (pet.startingPromise === attempt) pet.startingPromise = null
    }
  }

  const startPetOnce = async () => {
    if (pet.child !== null || disposed || !desiredPet()) return
    clearPetTimer('restartTimer')
    pet.stopping = false
    petStatus = 'starting'
    petError = null
    // A one-time loopback listener: the pet connects with a random token. The
    // console host of powershell.exe reads stdin concurrently with the pet's
    // own reader, so stdio cannot carry the message channel reliably.
    const token = randomBytes(24).toString('base64url')
    let accepted = false
    const server = netModule.createServer((socket) => {
      if (accepted || pet.server !== server || pet.stopping || disposed) { socket.destroy(); return }
      pet.socket = socket
      let authBuffer = ''
      let authenticated = false
      let buffer = ''
      const authenticate = () => {
        if (authenticated) return
        if (pet.server !== server || pet.stopping || disposed || !desiredPet()) {
          try { socket.destroy() } catch { /* already gone */ }
          return
        }
        accepted = true
        authenticated = true
        // Keep `petStatus = 'starting'` until pet.ps1 explicitly sends `ready`
        // (after its WPF window is shown). Connecting the socket only means
        // PowerShell started, not that the desktop window is on screen yet.
        socket.setNoDelay(true)
        socket.on('data', (chunk) => {
          buffer += chunk.toString('utf8')
          if (buffer.length > 256 * 1024) { socket.destroy(); return }
          let index = buffer.indexOf('\n')
          while (index >= 0) {
            const line = buffer.slice(0, index).trim()
            buffer = buffer.slice(index + 1)
            if (line !== '') {
              try { handlePetMessage(line, { child: pet.child, server }) } catch (error) { warn(`session-board: pet message failed: ${String(error)}`) }
            }
            index = buffer.indexOf('\n')
          }
        })
        socket.on('close', () => {
          if (pet.socket === socket) pet.socket = undefined
          try { socket.destroy() } catch { /* already gone */ }
          if (pet.server === server && pet.child !== null) {
            try { pet.child.kill() } catch { /* already gone */ }
          }
        })
      }
      const onAuthData = (chunk) => {
        authBuffer += chunk.toString('utf8')
        if (authBuffer.length > 4096 && !authBuffer.includes('\n')) {
          warn('session-board: desktop pet sent an oversized auth line')
          socket.destroy()
          return
        }
        const newline = authBuffer.indexOf('\n')
        if (newline < 0) return
        const firstLine = authBuffer.slice(0, newline).trim()
        const rest = authBuffer.slice(newline + 1)
        socket.off('data', onAuthData)
        if (firstLine !== token) {
          warn('session-board: desktop pet sent an invalid token')
          socket.destroy()
          return
        }
        authenticate()
        if (rest !== '' && socket.listeners('data').length > 0) socket.emit('data', Buffer.from(rest, 'utf8'))
      }
      socket.on('data', onAuthData)
      socket.on('error', (error) => { warn(`session-board: pet socket error: ${String(error)}`) })
    })
    pet.server = server
    pet.token = token
    let listenPort = 0
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => { server.off('listening', onListening); reject(error) }
        const onListening = () => { server.off('error', onError); resolve() }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(0, '127.0.0.1')
      })
      listenPort = server.address()?.port ?? 0
      if (listenPort === 0) throw new Error('the loopback listener failed to start')
    } catch (error) {
      if (pet.server === server) pet.server = null
      closePetServer(server)
      failPet(String(error))
      return
    }
    server.on('error', (error) => { warn(`session-board: pet listener error: ${String(error)}`) })
    // While awaiting the listener, the switch may have been flipped off (or the
    // plugin disposed). Do not spawn a pet nobody wants anymore.
    if (disposed || !desiredPet() || pet.server !== server) {
      if (pet.server === server) pet.server = null
      closePetServer(server)
      if (!disposed && pet.child === null && petStatus !== 'failed') petStatus = desiredPet() ? 'starting' : 'off'
      reconcilePet()
      return
    }
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    env.DSH_SESSION_BOARD_PET = '1'
    let child
    try {
      child = spawnChild('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
        '-File', join(PLUGIN_DIR, 'pet', 'pet.ps1'),
        '-Port', String(listenPort),
        '-Token', token,
        '-MainPid', String(process.ppid ?? 0),
      ], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      if (pet.server === server) pet.server = null
      closePetServer(server)
      failPet(String(error))
      return
    }
    pet.child = child
    pet.ready = false
    pet.stopping = false
    const gen = { child, server }
    pet.readyTimer = setTimeout(() => {
      pet.readyTimer = null
      if (pet.child === child && !pet.stopping && petStatus === 'starting') failPet('the desktop pet did not become ready within 15 seconds')
    }, petReadyTimeoutMs)
    pet.readyTimer.unref?.()
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        if (line !== '') {
          try { handlePetMessage(line, gen) } catch (error) { warn(`session-board: pet message failed: ${String(error)}`) }
        }
        index = buffer.indexOf('\n')
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      const text = String(chunk).trim()
      if (text !== '') warn(`session-board: pet: ${text.slice(-500)}`)
    })
    child.on('error', (error) => {
      warn(`session-board: desktop pet error: ${String(error)}`)
      if (pet.child === child && !pet.stopping) failPet(String(error))
    })
    child.on('exit', (code) => { childExited(child, code) })
  }

  /** Reconcile the pet process with the current configuration. */
  let queuedPetStartAfterStop = false
  const reconcilePet = () => {
    if (disposed) return
    if (desiredPet()) {
      // A failed pet stays stopped until saveSettings / a real volatile flag
      // change explicitly requests `desktopPet: true` again.
      if (petStatus === 'failed') return
      if (pet.child === null) {
        if (pet.restartTimer !== null || pet.startingPromise !== null) return
        void startPet()
      } else if (pet.stopping && !queuedPetStartAfterStop) {
        // Off→on flip while the old pet is still closing: start the next one
        // strictly after the old process has exited.
        queuedPetStartAfterStop = true
        pet.stopPromise?.then(() => {
          queuedPetStartAfterStop = false
          if (!disposed && desiredPet() && pet.child === null && petStatus !== 'failed') {
            petStatus = 'starting'
            reconcilePet()
          }
        })
      }
    } else {
      queuedPetStartAfterStop = false
      if (pet.child === null && pet.restartTimer === null) {
        // Only idle when we are not still mid-listen() for a start request that
        // may itself still turn into an immediate desired=true afterwards.
        if (pet.startingPromise === null) {
          pet.stopping = false
          if (petStatus !== 'failed') petStatus = 'off'
        }
        return
      }
      void beginStopPet().then(() => {
        if (!desiredPet() && !disposed && pet.child === null && petStatus !== 'failed') petStatus = 'off'
      })
    }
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
          schedulePersistFailedOutcomes()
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
  reconcilePet()
  // Restore persisted failed Sessions from previous DSH runs asynchronously.
  void restorePersistedFailures()
    .catch(err => warn(`session-board: restore failed states failed: ${String(err)}`))
    .finally(() => { initialFailureRestoreDone = true })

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
    if (session !== undefined) {
      records.delete(String(session.id))
      schedulePetPush()
    }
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
        const langId = noticeLanguage()
        const tool = typeof request.toolName === 'string' ? request.toolName : ''
        const display = request.displayReason
        const reason = typeof display?.[langId] === 'string'
          ? display[langId]
          : (typeof display?.en === 'string' ? display.en : (typeof request.reason === 'string' ? request.reason : ''))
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
    if (failedPersistTimer !== null) {
      clearTimeout(failedPersistTimer)
      failedPersistTimer = null
    }
    // Flush the failed-outcome snapshot before exit so quitting DSH right after
    // a failure still restores the 失败 row on next boot. Await it alongside pet stop.
    // Avoid clobbering the on-disk cache if a reload interrupts initial restore.
    const flushFailed = (initialFailureRestoreDone || records.size > 0)
      ? writeFailedCacheNow().catch(() => {})
      : Promise.resolve()
    return Promise.all([beginStopPet(), flushFailed]).then(() => undefined)
  }, 'session-board: desktop pet disposal')

  // ---------------------------------------------------------------- state

  const publicSettings = () => ({
    webhookUrl: typeof cfg.webhookUrl === 'string' ? cfg.webhookUrl : '',
    webhookKind: cfg.webhookKind === 'json' ? 'json' : 'feishu',
    language: NOTICE_LANGUAGES.includes(cfg.language) ? cfg.language : 'auto',
    uiLocale: uiLocale(),
    notifyCompleted: cfg.notifyCompleted !== false,
    notifyFailed: cfg.notifyFailed !== false,
    notifyNeedsHuman: cfg.notifyNeedsHuman !== false,
    cooldownMs: Number.isFinite(cfg.cooldownMs) ? cfg.cooldownMs : DEFAULTS.cooldownMs,
    recentHours: Number.isFinite(cfg.recentHours) && cfg.recentHours >= 1 ? cfg.recentHours : DEFAULTS.recentHours,
    windowsToast: cfg.windowsToast !== false,
    inAppNotification: cfg.inAppNotification !== false,
    sound: cfg.sound !== false,
    takeoverWorkspace: cfg.takeoverWorkspace !== false,
    desktopPet: cfg.desktopPet === true,
    desktopPetAvailable: petAvailable(),
    desktopPetStatus: petStatus,
    desktopPetError: petError,
    osToastAvailable: platform === 'win32',
    platform,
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
      openRequest,
      desktopPetStatus: petStatus,
      desktopPetError: petError,
      settings: publicSettings(),
    }
  }

  const saveSettings = async (patch) => {
    const next = validateSettingsPatch(patch)
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber?.entry
    if (editor === undefined || entry === undefined) throw new Error('settings cannot be saved in this profile')
    // Serialize concurrent saves (e.g. rapid switch flips or pet-close racing a
    // settings form save) so configEditor.edit never runs re-entrantly on the
    // same entry.
    const run = settingsQueue.then(async () => {
      try {
        await editor.edit(entry, (current) => ({ ...DEFAULTS, ...(current ?? {}), ...next }))
      } catch (error) {
        // Even if reconciliation failed, reflect the running config and keep
        // the pet process aligned with it rather than leaving a zombie.
        petOverrideActive = false
        reconcilePet()
        throw error
      }
      // Apply non-volatile values locally as well (their effect updates ride
      // on `cfg`, and Cordis remounts for non-volatile changes anyway).
      // Volatile getters must not be overwritten with plain values, or their
      // live `{ get() }` binding is shadowed on `cfg`.
      for (const [key, value] of Object.entries(next)) {
        if (key === 'desktopPet' || key === 'takeoverWorkspace') continue
        cfg[key] = value
      }
      if ('takeoverWorkspace' in next) {
        cfg.takeoverWorkspace = next.takeoverWorkspace
        // Keep the optimistic value until the volatile ref reflects it (or a newer
        // external update arrives via `loader/volatile-update`). When ref is not a
        // live wrapper (plain config in tests / non-volatile runtime), clear immediately.
        pendingTakeoverTarget = next.takeoverWorkspace
        if (takeoverConfigRef === null || takeoverConfigRef.get() === pendingTakeoverTarget) {
          takeoverOverrideActive = false
          pendingTakeoverTarget = null
        }
      }
      if ('desktopPet' in next) {
        cfg.desktopPet = next.desktopPet
        // Always release the optimistic override here: while this queued write
        // was awaiting its turn in settingsQueue, a newer `loader/volatile-update`
        // (from another writer) may already have landed a different value in
        // `petConfigRef`. `petConfigRef.get()` is the live truth in that case.
        petOverrideActive = false
        if (next.desktopPet === true) {
          // Explicit "turn on / retry" also clears a previous failure even if
          // the persisted flag was already true (e.g. after a crash or startup
          // timeout). If the old child is still tearing down (failPet stops
          // asynchronously), mark status 'stopping' so reconcilePet queues the
          // fresh pet strictly after the old process exits.
          petError = null
          if (pet.child === null) {
            if (petStatus === 'failed') petStatus = 'off'
          } else if (petStatus === 'failed' || pet.stopping) {
            void beginStopPet()
            if (petStatus === 'failed') petStatus = 'stopping'
          }
        }
      }
      reconcilePet()
      return { settings: publicSettings() }
    })
    settingsQueue = run.then(() => undefined, () => undefined)
    return (await run).settings
  }

  // Keep `cfg.desktopPet` and `cfg.takeoverWorkspace` aligned with a volatile
  // update committed through another path (settings page, hand-edited profile
  // patch, etc.).
  let lastVolatilePetFlag = petConfigRef !== null ? petConfigRef.get() === true : cfg.desktopPet === true
  let lastVolatileTakeoverFlag = takeoverConfigRef !== null ? takeoverConfigRef.get() !== false : cfg.takeoverWorkspace !== false
  ctx.effect(() => ctx.on('loader/volatile-update', () => {
    if (disposed) return
    schedulePetPush()
    if (takeoverConfigRef !== null) {
      const now = takeoverConfigRef.get() !== false
      const changed = now !== lastVolatileTakeoverFlag
      lastVolatileTakeoverFlag = now
      if (pendingTakeoverTarget === null || now === pendingTakeoverTarget || !changed) {
        takeoverOverrideActive = false
        pendingTakeoverTarget = null
      }
    }
    if (petConfigRef === null) return
    const now = petConfigRef.get() === true
    // Ignore stale volatile-update callbacks belonging to an earlier write in
    // our own queue when a newer value is already in petConfigRef — reading
    // petConfigRef.get() gives the latest committed value either way.
    const changed = now !== lastVolatilePetFlag
    lastVolatilePetFlag = now
    petOverrideActive = false
    if (changed) reconcilePet()
  }), 'session-board: volatile desktopPet sync')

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
          let queryLocale
          try {
            const params = new URL(req.url ?? '', 'http://localhost').searchParams
            chimeReady = params.get('chime') === 'ready'
            queryLocale = params.get('locale')
          } catch {
            chimeReady = false
          }
          reportClientLocale(queryLocale)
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
      path: '/session-board/open-result',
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
          if (typeof body?.requestId !== 'string' || body.requestId === '' || typeof body.ok !== 'boolean') {
            sendJson(res, 400, { ok: false, error: 'requestId and boolean ok are required' })
            return
          }
          acceptOpenResult(body.requestId, body.ok, body.error)
          sendJson(res, 200, { ok: true })
        } catch (error) {
          sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
        }
      },
    }), 'session-board: POST /session-board/open-result')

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
export const __internals = { DEFAULTS, SUPPORTED_LOCALES, normalizeLocaleId, validateSettingsPatch, WINDOWS_TOAST_APP_ID, TOAST_ICON, Config, lastClosedTurnInEvents }
