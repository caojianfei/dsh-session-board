import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import net from 'node:net'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'
import { apply, __internals, Config } from '../index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ---------------------------------------------------------------------------
// 1. Toast identity: top bar must belong to DeepSeek Harness, never SnoreToast.
// ---------------------------------------------------------------------------

function makeFakeCtx(overrides = {}) {
  const effects = []
  const listeners = new Map()
  const routes = new Map()
  const config = { value: {} }
  const ctx = {
    fiber: { entry: { id: 'session-board', options: { name: '@caojianfei/dsh-session-board' } } },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'webServer') return { register: (spec) => { routes.set(spec.path, spec.handler); return () => {} } }
      return overrides[name]
    },
    inject(_names, fn) {
      fn({ effect: (fn2) => { effects.push(fn2()); }, webServer: ctx.get('webServer') })
    },
    effect(fn) { effects.push(fn()) },
    on(name, fn) {
      const list = listeners.get(name) ?? []
      list.push(fn)
      listeners.set(name, list)
      return () => {
        const i = list.indexOf(fn)
        if (i >= 0) list.splice(i, 1)
      }
    },
    emitLocal(name, ...args) {
      for (const fn of [...(listeners.get(name) ?? [])]) fn(...args)
    },
  }
  ctx.configEditor = {
    edits: [],
    async edit(entry, change) {
      const current = config.value
      const next = change(current)
      this.edits.push(next)
      config.value = next
      if (overrides.onConfigEdit) await overrides.onConfigEdit(next, ctx)
    },
  }
  return { ctx, config, routes, effects }
}

test('toast passes DeepSeek Harness AppUserModelID and bundled DSH logo', () => {
  const calls = []
  const fakeNotifier = { notify(options, cb) { calls.push(options); cb?.(null, 'activate') } }
  const { ctx } = makeFakeCtx({
    sessions: { list: () => [] },
    agents: { get: () => undefined },
  })
  apply(ctx, { windowsToast: true, sound: true, notifyCompleted: true, cooldownMs: 0 }, {
    platform: 'win32',
    notifier: fakeNotifier,
  })
  assert.equal(__internals.WINDOWS_TOAST_APP_ID, 'com.deepseek.dsh')

  const rec = { id: 's1', internal: false, title: '要求在此思考100秒', status: 'idle', pending: new Map() }
  const fakeSession = { id: 's1', header: { cwd: 'C:\\demo' }, snapshotEvents: () => [{ type: 'turn/end', seq: 2, time: Date.now(), data: { reason: { kind: 'completed' } } }] }
  ctx.emitLocal('agent/status', { agent: { session: fakeSession }, status: 'running' })
  ctx.emitLocal('agent/status', { agent: { session: fakeSession }, status: 'idle' })
  assert.ok(calls.length >= 1, `expected at least one toast, got ${calls.length}`)
  const first = calls[0]
  assert.equal(first.appName, 'com.deepseek.dsh')
  assert.equal(first.icon, path.join(ROOT, 'assets', 'toast-icon.png'))
  assert.ok(fs.existsSync(first.icon), 'bundled DSH toast icon exists')
  assert.equal(first.appName.startsWith('Snore'), false)
})

test('clicking a Windows toast activates DSH window and requests opening that Session without pet reply', async () => {
  const calls = []
  let toastCallback
  const fakeNotifier = { notify(options, cb) { calls.push(options); toastCallback = cb } }
  const wakes = []
  const routes = new Map()
  const listeners = new Map()
  const ctx = {
    fiber: { entry: { id: 'session-board', options: { name: '@caojianfei/dsh-session-board' } } },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'webServer') return { register: (spec) => { routes.set(spec.path, spec.handler); return () => {} } }
      if (name === 'sessions') return { list: () => [] }
      if (name === 'agents') return { get: () => undefined }
      return undefined
    },
    inject(_names, fn) { fn({ effect: (fn2) => { fn2() }, webServer: ctx.get('webServer') }) },
    effect(fn) { fn() },
    on(name, fn) { listeners.set(name, [...(listeners.get(name) ?? []), fn]); return () => {} },
  }
  apply(ctx, { windowsToast: true, sound: false, notifyCompleted: true, cooldownMs: 0 }, {
    platform: 'win32',
    notifier: fakeNotifier,
    wakeMainWindow: () => { wakes.push(1) },
  })
  const emit = (s) => forEach(listeners.get('agent/status'), fn => fn(s))
  function forEach(list, fn) { for (const item of list ?? []) fn(item) }
  const fakeSession = { id: 's-toast-open', header: { cwd: 'C:\\demo' }, snapshotEvents: () => [{ type: 'turn/end', seq: 2, time: Date.now(), data: { reason: { kind: 'completed' } } }] }
  emit({ agent: { session: fakeSession }, status: 'running' })
  emit({ agent: { session: fakeSession }, status: 'idle' })
  assert.equal(calls.length, 1)
  assert.equal(wakes.length, 0, 'sending a toast does not wake the window')

  toastCallback(null, 'activate')
  assert.equal(wakes.length, 1, 'toast click wakes the main window')

  // Real registered-AUMID click: snoretoast exits 0 without pipe payload -> (null, undefined).
  emit({ agent: { session: fakeSession }, status: 'running' })
  emit({ agent: { session: fakeSession }, status: 'idle' })
  assert.equal(calls.length, 2)
  toastCallback(null, undefined)
  assert.equal(wakes.length, 2, 'empty-pipe click (response undefined) also wakes the main window')

  // Timeout and dismiss must NOT wake the window.
  toastCallback(new Error('exit code 3'), 'timeout')
  toastCallback(null, 'dismissed')
  assert.equal(wakes.length, 2, 'timeout and dismiss never wake the window')

  const stateHandler = routes.get('/session-board/state')
  assert.ok(stateHandler)
  const body = await new Promise((resolve) => {
    const req = new EventEmitter()
    req.method = 'GET'
    req.url = '/session-board/state'
    const res = { writeHead() {}, end(text) { resolve(JSON.parse(text)) } }
    void stateHandler(req, res, { principal: { kind: 'owner' } })
  })
  assert.equal(body.openRequest?.sessionId, 's-toast-open')
})

// ---------------------------------------------------------------------------
// 2. Config schema marks desktopPet volatile; other fields stay ordinary.
// ---------------------------------------------------------------------------

test('Config declares desktopPet as volatile so toggles do not remount the plugin', () => {
  const parsed = Config['~standard'].validate({ desktopPet: true, notifyCompleted: false, webhookUrl: 'https://example.com' })
  assert.equal(parsed.issues, undefined)
  assert.equal(typeof parsed.value.desktopPet?.get, 'function', 'desktopPet is a volatile reference')
  assert.equal(parsed.value.desktopPet.get(), true)
  assert.equal(parsed.value.notifyCompleted, false, 'ordinary fields stay plain values')
  assert.equal(parsed.value.webhookUrl, 'https://example.com')

  // Simulate Loader._commitVolatile updating the volatile reference in place.
  const nextParsed = Config['~standard'].validate({ desktopPet: false })
  const write = Object.getOwnPropertySymbols(parsed.value.desktopPet).find(s => s.toString().includes('volatile'))
    ?? Symbol.for('cosmokit.volatile.write')
  parsed.value.desktopPet[write](nextParsed.value.desktopPet.get())
  assert.equal(parsed.value.desktopPet.get(), false)
  const truePet = Config['~standard'].validate({ desktopPet: true }).value.desktopPet
  const simplified = Config.simplify({ desktopPet: truePet })
  assert.equal(simplified.desktopPet, true, 'simplify unwraps volatile refs into plain booleans')
})

// ---------------------------------------------------------------------------
// 3. Pet lifecycle & persistence without plugin remount (simulated real TCP).
// ---------------------------------------------------------------------------

function createFakeChild(commandLine, opts = {}) {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stdout.setEncoding = () => {}
  child.stderr = new EventEmitter()
  child.stderr.setEncoding = () => {}
  child.exited = false
  child.exitCode = null
  child.writes = []
  child.killCount = 0
  child.cmd = commandLine
  child.opts = opts
  child.finishExit = (code = 0) => {
    if (child.exited) return
    child.exited = true
    child.exitCode = code
    if (child._readyTimer) clearTimeout(child._readyTimer)
    // Like a real dead process, its TCP socket is closed by the OS on exit.
    try { child.socket?.destroy() } catch {}
    child.emit('exit', code, null)
    child.emit('close', code, null)
  }
  child.kill = () => {
    child.killCount += 1
    setTimeout(() => child.finishExit(1), 5)
    return true
  }
  return child
}

/** A fake pet client that connects over real loopback TCP like pet.ps1 does. */
async function simulatePetClient(child, { autoReady = true, respondToShutdown = true, shutdownDelayMs = 40 } = {}) {
  const args = child.cmd
  const port = Number(args[args.indexOf('-Port') + 1])
  const token = args[args.indexOf('-Token') + 1]
  const socket = net.createConnection({ host: '127.0.0.1', port })
  child.socket = socket
  const inbox = []
  socket.on('data', chunk => {
    inbox.push(chunk.toString('utf8'))
    const text = inbox.join('')
    const lines = text.split('\n')
    for (let i = 0; i < lines.length - 1; i++) {
      const line = lines[i].trim()
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      child.writes.push(msg)
      if (msg.type === 'shutdown' && respondToShutdown && !child.exited) {
        setTimeout(() => {
          try { socket.destroy() } catch {}
          child.finishExit(0)
        }, shutdownDelayMs)
      }
    }
    inbox.length = 0
    inbox.push(lines[lines.length - 1])
  })
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve)
    socket.once('error', reject)
  })
  socket.write(token + '\n')
  child.sendMsg = (obj) => socket.write(JSON.stringify(obj) + '\n')
  child.readySent = false
  child.sendReady = () => {
    child.readySent = true
    child.sendMsg({ type: 'ready' })
  }
  if (autoReady || child.__autoReadyOverride) {
    child._readyTimer = setTimeout(() => child.sendReady(), 25)
  }
  return child
}

const tick = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms))

function buildHostHarness({ initialPet = false, petOpts = {}, platform = 'win32', petAvailable = true, petRestartDelayMs = 2000, petReadyTimeoutMs = 15_000 } = {}) {
  let current = { ...__internals.DEFAULTS, desktopPet: initialPet }
  const validated = Config['~standard'].validate(current).value
  const petRef = validated.desktopPet
  const writeSymbol = Symbol.for('cosmokit.volatile.write')
  const spawned = []
  const routes = new Map()
  const effects = []
  const listeners = new Map()
  let applyCount = 0
  let onEditFail = null
  const bootIds = []

  const warnings = []
  const ctx = {
    fiber: { entry: { id: 'session-board', options: { name: '@caojianfei/dsh-session-board' } } },
    logger: { warn(m) { warnings.push(String(m)) }, error(m) { warnings.push(String(m)) } },
    get(name) {
      if (name === 'configEditor') return ctx.configEditor
      if (name === 'webServer') return { register: (spec) => { routes.set(spec.path, spec.handler); return () => {} } }
      if (name === 'sessions') return { list: () => [] }
      if (name === 'agents') return { get: () => undefined }
      if (name === 'sessionTitle') return undefined
      if (name === 'workspaceRegistry') return { list: () => [] }
      return undefined
    },
    inject(names, fn) {
      if (Array.isArray(names) && names.includes('webServer')) {
        fn({ effect: (fn2) => { const d = fn2(); effects.push(d); }, webServer: ctx.get('webServer') })
      } else {
        ctx.inject(names, fn)
      }
    },
    effect(fn) { effects.push(fn()); return () => {} },
    on(name, fn) {
      const list = listeners.get(name) ?? []
      list.push(fn)
      listeners.set(name, list)
      return () => {}
    },
  }

  ctx.configEditor = {
    async edit(_entry, change) {
      const next = change(current)
      if (onEditFail) throw onEditFail
      current = next
      // Commit volatile ref in place, exactly like cordis-plugin-loader _commitVolatile.
      petRef[writeSymbol](next.desktopPet === true)
      for (const fn of [...(listeners.get('loader/volatile-update') ?? [])]) {
        try { fn([['desktopPet']]) } catch {}
      }
    },
  }

  let nextAutoReady = petOpts.autoReady
  const deps = {
    platform,
    petAvailable: () => petAvailable,
    petRestartDelayMs,
    petReadyTimeoutMs,
    notifier: { notify() {} },
    spawn: (_bin, args, opts) => {
      const child = createFakeChild(args, opts)
      spawned.push(child)
      const autoForThis = nextAutoReady
      setTimeout(() => {
        if (!child.exited) void simulatePetClient(child, { ...petOpts, autoReady: autoForThis }).catch(() => child.finishExit(1))
      }, 5)
      return child
    },
  }

  applyCount += 1
  apply(ctx, { ...validated, desktopPet: petRef }, deps)
  assert.equal(ctx, ctx)

  const callRoute = async (routePath, method, body) => {
    const handler = routes.get(routePath)
    assert.ok(handler, `route ${routePath} registered`)
    const req = new EventEmitter()
    req.method = method
    req.url = routePath
    let status = 0
    let payload = null
    const res = {
      headersSent: false,
      writableEnded: false,
      writeHead(s) { status = s; this.headersSent = true },
      end(text) { payload = JSON.parse(text); this.writableEnded = true },
    }
    const p = handler(req, res, { principal: { kind: 'owner' } })
    if (method === 'POST') {
      queueMicrotask(() => {
        req.emit('data', Buffer.from(JSON.stringify(body ?? {})))
        req.emit('end')
      })
    }
    await p
    return { status, body: payload }
  }

  return {
    ctx, spawned, callRoute, bootIds, warnings,
    getApplyCount: () => applyCount,
    setNextAutoReady: (v) => { nextAutoReady = v },
    setEditFailure: (err) => { onEditFail = err },
    async dispose() {
      // Run effect disposers in reverse (pet shutdown is registered last-ish).
      for (const fn of [...effects].reverse()) {
        if (typeof fn === 'function') await fn()
      }
    },
  }
}

test('pet toggle persists via volatile ref without remount, locks through startup and shutdown, and serializes rapid flips', async (t) => {
  const h = buildHostHarness({ initialPet: false, petOpts: { shutdownDelayMs: 120, autoReady: true } })
  t.after(async () => { await h.dispose() })

  // Turn on through the real HTTP settings route.
  const r1 = await h.callRoute('/session-board/settings', 'POST', { desktopPet: true })
  assert.equal(r1.status, 200)
  assert.equal(r1.body.ok, true)
  assert.equal(r1.body.settings.desktopPet, true)
  assert.equal(h.getApplyCount(), 1, 'plugin apply() did not re-run')
  assert.equal(r1.body.settings.desktopPetStatus, 'starting', 'non-blocking save returns while pet is starting')
  await tick(50)
  assert.equal(h.spawned.length, 1, `one pet process spawned; warnings=${JSON.stringify(h.warnings)}`)

  // Immediately poll: before the child signals ready it is 'starting'.
  const poll1 = await h.callRoute('/session-board/state', 'GET')
  assert.equal(poll1.body.settings.desktopPet, true)
  assert.ok(['starting', 'running'].includes(poll1.body.desktopPetStatus))

  // Wait for socket ready -> running.
  await tick(200)
  const poll2 = await h.callRoute('/session-board/state', 'GET')
  assert.equal(poll2.body.desktopPetStatus, 'running', `pet reported running once connected and ready; got ${poll2.body.desktopPetStatus} warnings=${JSON.stringify(h.warnings)}`)

  // Toggle off: status is 'stopping' while the WPF child is still alive, 'off' only after exit.
  const rOff = await h.callRoute('/session-board/settings', 'POST', { desktopPet: false })
  assert.equal(rOff.status, 200)
  assert.equal(rOff.body.settings.desktopPet, false)
  const midPoll = await h.callRoute('/session-board/state', 'GET')
  assert.equal(midPoll.body.settings.desktopPet, false)
  assert.equal(midPoll.body.desktopPetStatus, 'stopping', 'pet reports stopping until the child actually exits')

  // Rapidly toggle back ON *while* the old child is still draining:
  await tick(20)
  await h.callRoute('/session-board/settings', 'POST', { desktopPet: true })
  await tick(20)
  // Old child is still exiting; no second process may have been spawned yet.
  assert.equal(h.spawned.length, 1, 'never spawns a second pet while the first is still alive')
  assert.equal(h.spawned[0].exited, false, 'first pet has not exited yet')

  // Now let the first exit; Host should start the second one cleanly afterwards.
  await tick(250)
  assert.equal(h.spawned[0].exited, true, 'first pet exited')
  assert.equal(h.spawned.length, 2, 'second pet spawned only after first exited')
  await tick(120)
  const finalPoll = await h.callRoute('/session-board/state', 'GET')
  assert.equal(finalPoll.body.settings.desktopPet, true)
  assert.equal(finalPoll.body.desktopPetStatus, 'running', 'final pet is running after rapid flip')
  assert.equal(h.getApplyCount(), 1)
})

test('pet close message persists desktopPet:false and failing editor write rejects cleanly without lying about state', async (t) => {
  const h = buildHostHarness({ initialPet: true, petOpts: { autoReady: true, shutdownDelayMs: 30 } })
  t.after(async () => { await h.dispose() })
  await tick(160)
  const before = await h.callRoute('/session-board/state', 'GET')
  assert.equal(before.body.desktopPetStatus, 'running', `expected running; got ${before.body.desktopPetStatus} (${before.body.desktopPetError}); warnings=${JSON.stringify(h.warnings)}`)

  // Pet's own close button sends { type: 'disable' }.
  h.spawned[0].sendMsg({ type: 'disable' })
  await tick(150)
  const after = await h.callRoute('/session-board/state', 'GET')
  assert.equal(after.body.settings.desktopPet, false, 'pet close persists setting to false')
  assert.equal(after.body.desktopPetStatus, 'off')
  assert.equal(h.spawned.length, 1, 'no replacement spawned')

  // Simulate config editor failure when toggling on.
  h.setEditFailure(new Error('configuration is overridden by home patch'))
  const failed = await h.callRoute('/session-board/settings', 'POST', { desktopPet: true })
  assert.equal(failed.status, 400)
  assert.equal(failed.body.ok, false)
  assert.match(failed.body.error, /overridden by home patch/)
  assert.equal(failed.body.settings, undefined)
  assert.equal(h.spawned.length, 1, 'failed save never spawns a pet')
  const stateAfterFail = await h.callRoute('/session-board/state', 'GET')
  assert.equal(stateAfterFail.body.settings.desktopPet, false)
  assert.equal(stateAfterFail.body.desktopPetStatus, 'off')
})

test('desktopPet switch is absent from reminder settings form payload and draft', () => {
  const src = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  assert.ok(!src.includes("'settings.desktopPet'"), 'old settings.desktopPet field label removed')
  // draftOf and SettingsForm.submit must not carry desktopPet anymore.
  const draftMatch = src.match(/function draftOf\(settings\) \{[\s\S]*?\n    \}/)
  assert.ok(draftMatch && !draftMatch[0].includes('desktopPet'), 'settings draft excludes desktopPet')
  const submitMatch = src.match(/const result = await onSave\(\{[\s\S]*?\}\)/)
  assert.ok(submitMatch && !submitMatch[0].includes('desktopPet'), 'settings save payload excludes desktopPet')
})

test('pet switch CSS keeps track and thumb contrast in both themes and opts out of superellipse corners', () => {
  const src = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  const rule = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = src.match(new RegExp(`${escaped}\\s*\\{([^}]+)\\}`))
    assert.ok(match, `CSS rule for ${selector} exists`)
    return match[1]
  }

  const track = rule('.sb-switch')
  const thumb = rule('.sb-switch::after')
  const trackOn = rule('.sb-switch[aria-checked="true"]')
  const thumbOn = rule('.sb-switch[aria-checked="true"]::after')

  // Host global corner-shape.css sets superellipse(1.5) on * and *::after;
  // capsule track and circular thumb must opt out explicitly.
  assert.match(track, /border-radius:\s*999px/)
  assert.match(track, /corner-shape:\s*round/)
  assert.match(thumb, /border-radius:\s*50%/)
  assert.match(thumb, /corner-shape:\s*round/)

  // --dsw-alias-brand-primary is near-white in dark theme; thumb must switch to
  // --dsw-alias-label-primary-foreground (dark in dark theme) instead of fixed #fff.
  assert.match(trackOn, /background:\s*var\(--dsw-alias-brand-primary\)/)
  assert.match(thumbOn, /background:\s*var\(--dsw-alias-label-primary-foreground\)/)
  assert.doesNotMatch(thumbOn, /#fff\b|#ffffff\b|white\b/i)
})

// ---------------------------------------------------------------------------
// 4. Client PetSwitch interaction: simulated React hook runner.
// ---------------------------------------------------------------------------

function createHookRunner() {
  const hooks = []
  let index = 0
  let pendingEffects = []
  const runner = {
    begin() { index = 0; pendingEffects = [] },
    useState(initial) {
      const i = index++
      if (!(i in hooks)) hooks[i] = { value: typeof initial === 'function' ? initial() : initial }
      const setState = (next) => {
        const val = typeof next === 'function' ? next(hooks[i].value) : next
        hooks[i].value = val
      }
      return [hooks[i].value, setState]
    },
    useRef(initial) {
      const i = index++
      if (!(i in hooks)) hooks[i] = { current: initial }
      return hooks[i]
    },
    useMemo(fn, deps) {
      const i = index++
      const prev = hooks[i]
      if (!prev || deps.some((d, k) => !Object.is(d, prev.deps[k])) || deps.length !== prev.deps.length) {
        hooks[i] = { value: fn(), deps: [...deps] }
      }
      return hooks[i].value
    },
    useEffect(fn, deps) {
      const i = index++
      const prev = hooks[i]
      const changed = !prev || !deps || deps.some((d, k) => !Object.is(d, prev.deps[k])) || deps.length !== prev.deps.length
      hooks[i] = { deps: deps ? [...deps] : undefined, cleanup: prev?.cleanup }
      if (changed) {
        pendingEffects.push(() => {
          if (hooks[i].cleanup) hooks[i].cleanup()
          const clean = fn()
          hooks[i].cleanup = typeof clean === 'function' ? clean : null
        })
      }
    },
    flush() { for (const f of pendingEffects.splice(0)) f() },
  }
  return runner
}

function findAll(node, predicate, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (predicate(node)) acc.push(node)
  const children = node.props?.children
  if (Array.isArray(children)) for (const c of children) findAll(c, predicate, acc)
  return acc
}

function findPetButton(root) {
  const buttons = findAll(root, n => n.props?.role === 'switch')
  assert.equal(buttons.length, 1, 'exactly one switch button on the board page')
  return buttons[0]
}

test('petSwitchView state machine locks busy states, reflects host status, and rolls back on failure', async () => {
  const code = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  // petSwitchView lives inside the ModuleLoader factory closure; expose it on globalThis there.
  const transformed = code.replace('    /** The board page in the main column. */', '    globalThis.__petTestExports = { petSwitchView, PetSwitch };\n    /** The board page in the main column. */')
  const noop = () => {}
  const fakeReact = {
    createElement: () => ({}), Fragment: 'F',
    useState: noop, useEffect: noop, useRef: () => ({ current: null }), useMemo: f => f(),
  }
  const sandbox2 = {
    window: {
      __ModuleLoader__: {
        load(spec) {
          const fakeCtx = { effect: noop, on: noop, locale: { register: () => noop }, slots: { register: noop, inject: noop }, inject: noop, get: () => undefined }
          try {
            const out = spec.factory(n => n === 'react' ? fakeReact : new Proxy({}, { get: () => noop }))
            if (out?.apply) {
              fakeCtx.slots = { register: (opts, comp) => { sandbox2.__slots.push({ opts, comp }); return noop }, inject: noop }
              fakeCtx.locale = { register: noop, t: (k) => k }
              out.apply(fakeCtx)
            }
          } catch {}
        },
      },
    },
    __slots: [],
    setInterval: () => 0, clearInterval: noop, setTimeout, clearTimeout, Date, JSON, Map, Set, console: { warn: noop, error: noop },
  }
  sandbox2.globalThis = sandbox2
  vm.runInNewContext(transformed, sandbox2)

  const t = (key) => ({
    'pet.on': '已开启', 'pet.off': '已关闭', 'pet.turningOn': '正在开启…', 'pet.turningOff': '正在关闭…',
    'pet.unavailable': '仅 Windows 桌面版 DSH 可用',
    'pet.readonly': '当前环境不支持在页面内修改', 'pet.disconnected': '提醒服务未连接，暂不可切换',
    'pet.failedShort': '启动失败', 'pet.timeoutDetail': '状态确认超时，仍在同步中。',
    'pet.failedDetail': '布偶猫启动失败：{error}。开关已恢复关闭，可直接再次开启重试。',
    'pet.saveFailed': '切换失败：{error}',
  }[key] ?? key)

  const pv = (over) => sandbox2.__petTestExports.petSwitchView({
    available: true, editable: true, online: true, desired: false, status: 'off', pending: null, lastError: '', hostError: '', t, ...over,
  })

  // Idle off
  let v = pv({})
  assert.deepEqual([v.checked, v.disabled, v.statusLabel], [false, false, '已关闭'])

  // Unconfirmed on-request: disabled and latched visually on, label 正在开启…
  v = pv({ pending: { target: true, accepted: false, seq: 1 } })
  assert.deepEqual([v.checked, v.disabled, v.busy, v.statusLabel], [true, true, true, '正在开启…'])

  // Accepted but Host still 'starting': stays disabled with 正在来到桌面…
  v = pv({ desired: true, status: 'starting', pending: { target: true, accepted: true, seq: 1 } })
  assert.deepEqual([v.checked, v.disabled, v.busy, v.statusLabel], [true, true, true, '正在开启…'])

  // Host status === starting even without local pending (another tab toggled it): still locked!
  v = pv({ desired: true, status: 'starting', pending: null })
  assert.deepEqual([v.checked, v.disabled, v.busy], [true, true, true])

  // Running & on
  v = pv({ desired: true, status: 'running' })
  assert.deepEqual([v.checked, v.disabled, v.busy, v.statusLabel], [true, false, false, '已开启'])

  // Turning off
  v = pv({ desired: false, status: 'stopping', pending: { target: false, accepted: true, seq: 2 } })
  assert.deepEqual([v.checked, v.disabled, v.busy, v.statusLabel], [false, true, true, '正在关闭…'])

  // Failed after startup attempt: switch shows off + unlocked + retry prompt + detail with error.
  v = pv({ desired: true, status: 'failed', pending: null, hostError: 'WPF boom' })
  assert.deepEqual([v.checked, v.disabled, v.busy, v.failed], [false, false, false, true])
  assert.equal(v.statusLabel, '启动失败')
  assert.ok(v.errorText.includes('WPF boom'))

  // Save failed: local error shown, switch unlocked & off.
  v = pv({ desired: false, status: 'off', lastError: 'HTTP 400' })
  assert.deepEqual([v.checked, v.disabled, v.statusLabel], [false, false, '已关闭'])
  assert.ok(v.errorText.includes('HTTP 400'))

  // Unavailable / readonly / offline
  assert.equal(pv({ available: false }).disabled, true)
  assert.equal(pv({ editable: false }).disabled, true)
  assert.equal(pv({ online: false }).disabled, true)
})

test('PetSwitch + real createHostBridge: rapid clicks, StrictMode remount, dismissible failure banner, status-text retry', async () => {
  const code = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  const noop = () => {}
  let bridgeRef = null
  const sandbox = {
    window: { __ModuleLoader__: { load(spec) { sandbox.__factory = spec.factory } } },
    document: undefined, navigator: undefined,
    setInterval: () => 0, clearInterval() {}, setTimeout, clearTimeout,
    Map, Set, Date, JSON, Number, String, Boolean, Object, Array, Promise, Math, console: { warn() {}, error() {} },
    fetch: (...args) => sandbox.__fetch(...args),
  }
  sandbox.globalThis = sandbox
  const transformed = code.replace('    /** The board page in the main column. */', '    globalThis.__PetSwitch = PetSwitch; globalThis.__petSwitchView = petSwitchView; globalThis.__draftOf = draftOf; globalThis.__createHostBridge = createHostBridge;\n    /** The board page in the main column. */')
  vm.runInNewContext(transformed, sandbox)
  const runner = createHookRunner()
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) } }),
    Fragment: 'Fragment', useState: (...a) => runner.useState(...a), useEffect: (...a) => runner.useEffect(...a), useRef: (...a) => runner.useRef(...a), useMemo: (...a) => runner.useMemo(...a),
  }
  sandbox.__factory(n => n === 'react' ? React : new Proxy({}, { get: () => noop }))
  const PetSwitch = sandbox.__PetSwitch
  const petSwitchView = sandbox.__petSwitchView
  const draftOf = sandbox.__draftOf
  const createHostBridge = sandbox.__createHostBridge

  const dict = {
    'pet.label': '桌面宠物', 'pet.hint': '提示', 'pet.on': '已开启', 'pet.off': '已关闭',
    'pet.turningOn': '正在开启…', 'pet.turningOff': '正在关闭…',
    'pet.unavailable': '仅 Windows 桌面版 DSH 可用', 'pet.unavailableShort': '仅桌面版可用',
    'pet.readonly': '只读', 'pet.readonlyShort': '只读模式', 'pet.disconnected': '未连接', 'pet.disconnectedShort': '未连接', 'pet.connectingShort': '连接中…',
    'pet.failedShort': '启动失败', 'pet.failedDetail': '布偶猫启动失败：{error}。', 'pet.timeoutDetail': '等待超时，继续同步', 'pet.saveFailed': '切换失败：{error}',
    'settings.close': '收起',
  }
  const t = k => dict[k] ?? k

  let hostState = { desktopPet: false, desktopPetAvailable: true, desktopPetStatus: 'off', desktopPetError: null, editable: true }
  const calls = []
  let resolveCall = null
  let manualPost = true
  sandbox.__fetch = async (url, opts) => {
    if (opts?.method === 'POST') {
      const body = JSON.parse(opts.body)
      calls.push(body)
      if (manualPost) {
        return await new Promise(resolve => { resolveCall = (payload) => {
          if (payload.ok !== false) hostState = { ...hostState, desktopPet: body.desktopPet, desktopPetStatus: body.desktopPet ? 'starting' : 'stopping' }
          resolve({ ok: payload.ok !== false, status: payload.ok === false ? 400 : 200, json: async () => ({ ok: payload.ok !== false, settings: { ...hostState }, error: payload.error }) })
        } })
      }
      if (typeof body.desktopPet === 'boolean') hostState = { ...hostState, desktopPet: body.desktopPet, desktopPetStatus: body.desktopPet ? 'starting' : 'stopping' }
      return { ok: true, status: 200, json: async () => ({ ok: true, settings: { ...hostState } }) }
    }
    return { ok: true, status: 200, json: async () => ({ settings: { ...hostState }, sessions: {}, notices: [] }) }
  }

  const bridge = createHostBridge()
  bridgeRef = bridge
  await bridge.refresh()
  const renderSwitch = () => {
    const s = bridge.getSnapshot()
    const settings = s.state?.settings ?? hostState
    const ctl = bridge.getPetSwitchState()
    const view = petSwitchView({
      available: settings.desktopPetAvailable, editable: settings.editable, online: s.online !== false,
      desired: settings.desktopPet, status: settings.desktopPetStatus, pending: ctl.pending,
      lastError: ctl.localError, hostError: settings.desktopPetError || '', dismissedHostError: ctl.dismissedHostError, t,
    })
    const onToggle = () => {
      if (view.disabled) return
      return bridge.togglePetSwitch(view.failed ? true : !view.checked)
    }
    return PetSwitch({ view, t, onToggle, onStatusClick: onToggle })
  }
  const settle = async (ms = 15) => { await tick(ms); renderSwitch() }

  // Scenario A: double-click + StrictMode-style unmount/remount mid-flight.
  let tree = renderSwitch()
  let btn = findPetButton(tree)
  assert.equal(btn.props['aria-checked'], false)
  assert.equal(btn.props['aria-disabled'], 'false')

  btn.props.onClick()
  btn.props.onClick() // synchronous second click hits view closure; bridge.togglePetSwitch guard also blocks
  // Also invoke bridge.togglePetSwitch directly a 3rd time to prove bridge-level lock:
  void bridge.togglePetSwitch(true)
  await settle(0)
  assert.equal(calls.length, 1, 'rapid clicks only send one HTTP POST')
  tree = renderSwitch()
  btn = findPetButton(tree)
  assert.equal(btn.props['aria-disabled'], 'true')
  assert.equal(btn.props['aria-checked'], true)
  assert.ok(JSON.stringify(tree).includes('正在开启'))

  // Host accepts write -> starting; even if view were re-created from scratch (StrictMode remount), latch stays.
  resolveCall({ ok: true })
  await settle(20)
  await bridge.refresh()
  tree = renderSwitch()
  btn = findPetButton(tree)
  assert.equal(btn.props['aria-disabled'], 'true', 'still locked while Host is starting')
  assert.ok(JSON.stringify(tree).includes('正在开启'))

  // Host reaches running -> unlocks cleanly.
  hostState = { ...hostState, desktopPet: true, desktopPetStatus: 'running' }
  await bridge.refresh()
  tree = renderSwitch()
  btn = findPetButton(tree)
  assert.equal(btn.props['aria-disabled'], 'false', 'unlocked once running')
  assert.equal(btn.props['aria-checked'], true)

  // Scenario B: turning off fails -> rolls back to ON (Host truth), unlocks, shows save-failed message, dismiss × clears it.
  tree = renderSwitch()
  btn = findPetButton(tree)
  btn.props.onClick()
  await settle(5)
  resolveCall({ ok: false, error: 'HTTP 400 配置被覆盖' })
  await settle(30)
  await bridge.refresh()
  tree = renderSwitch()
  btn = findPetButton(tree)
  assert.equal(btn.props['aria-disabled'], 'false', 'unlocked after failed POST')
  assert.equal(btn.props['aria-checked'], true, 'switch returns to Host truth (ON)')
  assert.ok(JSON.stringify(tree.props?.children) !== '')
  assert.ok(bridge.getPetSwitchState().localError.includes('HTTP 400 配置被覆盖'), 'local save error recorded in bridge')
  bridge.dismissPetError('')
  assert.equal(bridge.getPetSwitchState().localError, '', 'dismissing clears local error')

  // Scenario C: startup failed on Host -> switch OFF + unlocked, banner shows hostError; dismiss × closes banner permanently for that error.
  hostState = { ...hostState, desktopPet: true, desktopPetStatus: 'failed', desktopPetError: 'powershell missing' }
  await bridge.refresh()
  tree = renderSwitch()
  btn = findPetButton(tree)
  assert.equal(btn.props['aria-disabled'], 'false')
  assert.equal(btn.props['aria-checked'], false, 'failed startup rests in OFF')
  const s = bridge.getSnapshot().state.settings
  const beforeDismiss = petSwitchView({ available: true, editable: true, online: true, desired: s.desktopPet, status: s.desktopPetStatus, pending: null, hostError: s.desktopPetError, dismissedHostError: bridge.getPetSwitchState().dismissedHostError, t })
  assert.ok(beforeDismiss.errorText.includes('powershell missing'), 'host failure detail shown')
  assert.equal(beforeDismiss.failed, true)

  // Simulate clicking × on the banner:
  bridge.dismissPetError(s.desktopPetError)
  const afterDismiss = petSwitchView({ available: true, editable: true, online: true, desired: s.desktopPet, status: s.desktopPetStatus, pending: null, hostError: s.desktopPetError, dismissedHostError: bridge.getPetSwitchState().dismissedHostError, t })
  assert.equal(afterDismiss.errorText, '', 'clicking × hides host failure banner')

  // Clicking the status text itself retries ON (and clears dismissedHostError):
  manualPost = false
  tree = renderSwitch()
  const statusBtn = findAll(tree, n => n.props?.role === 'button' && n.props?.tabIndex === 0)
  assert.equal(statusBtn.length, 1, 'status text is clickable')
  statusBtn[0].props.onClick()
  await settle(10)
  assert.deepEqual({ ...calls[calls.length - 1] }, { desktopPet: true }, 'status text click requests turning ON')
  assert.equal(bridge.getPetSwitchState().dismissedHostError, '', 'new attempt resets dismissedHostError so a fresh failure would show again')
  bridge.stop()

  // SettingsForm draft signature derives from draftOf (immune to pet status changes).
  const s1 = { notifyCompleted: true, notifyFailed: true, notifyNeedsHuman: true, windowsToast: true, sound: true, language: 'zh', webhookKind: 'feishu', webhookUrl: 'https://a', cooldownMs: '1500', recentHours: '6', desktopPet: true, desktopPetStatus: 'running' }
  const s2 = { ...s1, desktopPet: false, desktopPetStatus: 'off', desktopPetError: 'x' }
  assert.equal(JSON.stringify(draftOf(s1)), JSON.stringify(draftOf(s2)))
  assert.ok(code.includes('const signature = JSON.stringify(draftOf(settings))'))
})
test('startup timeout puts pet into failed (never crash-loops), and an explicit turn-on retries cleanly', async (t) => {
  const h = buildHostHarness({ initialPet: true, petOpts: { autoReady: false, shutdownDelayMs: 20 }, petReadyTimeoutMs: 120, petRestartDelayMs: 40 })
  t.after(async () => { await h.dispose() })
  await tick(30) // wait for listen + spawn
  assert.equal(h.spawned.length, 1, 'initial pet spawned')
  // Never signals ready -> hits petReadyTimeoutMs -> failed.
  await tick(200)
  let state = (await h.callRoute('/session-board/state', 'GET')).body
  assert.equal(state.desktopPetStatus, 'failed', 'stops in failed after startup timeout')
  assert.ok(String(state.desktopPetError).includes('15 seconds'), 'timeout reason surfaced')
  const spawnCountAfterFail = h.spawned.length
  await tick(150)
  assert.equal(h.spawned.length, spawnCountAfterFail, 'no crash-loop after failed')

  // Allow the next spawned pet to report ready:
  h.setNextAutoReady(true)

  // Explicit user retry (POST desktopPet:true while cfg already true):
  const retry = await h.callRoute('/session-board/settings', 'POST', { desktopPet: true })
  assert.equal(retry.status, 200)
  assert.notEqual(retry.body.settings.desktopPetStatus, 'failed', 'explicit retry clears failed status immediately')
  await tick(30) // allow listen() + spawn to run
  assert.ok(h.spawned.length > spawnCountAfterFail, 'spawns a fresh pet on explicit retry')
  await tick(120)
  state = (await h.callRoute('/session-board/state', 'GET')).body
  assert.equal(state.desktopPetStatus, 'running', 'retried pet comes up running')
  assert.equal(state.desktopPetError, null)
}, { timeout: 30_000 })

test('plugin disposal awaits pet shutdown and never starts a new pet afterwards', async (t) => {
  const h = buildHostHarness({ initialPet: true, petOpts: { autoReady: true, shutdownDelayMs: 80 } })
  await tick(150)
  assert.equal(h.spawned.length, 1)
  assert.equal(h.spawned[0].exited, false)

  // Run disposers and await all of them (like Cordis Fiber._unload does).
  await h.dispose()
  assert.equal(h.spawned[0].exited, true, 'dispose waited until the pet process actually exited')
  await tick(200)
  assert.equal(h.spawned.length, 1, 'no new pet spawned after disposal')
})

test('immediate retry while failed pet child is still tearing down queues a clean restart once old child exits', async (t) => {
  const h2 = buildHostHarness({ initialPet: true, petOpts: { autoReady: false, shutdownDelayMs: 400 }, petReadyTimeoutMs: 60 })
  t.after(async () => { await h2.dispose() })
  await tick(110) // 60ms ready timeout already fired -> failPet -> beginStopPet running, child still alive
  let state = (await h2.callRoute('/session-board/state', 'GET')).body
  assert.equal(state.desktopPetStatus, 'failed', 'timed-out pet is in failed while its child is still exiting')
  assert.equal(h2.spawned.length, 1)
  assert.equal(h2.spawned[0].exited, false, 'old pet child has NOT exited yet')

  // Allow the NEXT pet to autoReady, and immediately click retry while old child is still alive.
  h2.setNextAutoReady(true)
  const retry = await h2.callRoute('/session-board/settings', 'POST', { desktopPet: true })
  assert.equal(retry.status, 200)
  assert.notEqual(retry.body.settings.desktopPetStatus, 'failed', 'retry clears failed status immediately even while old child alive')
  await tick(80)
  // Old child still within its 400ms shutdown delay: NO second pet spawned yet!
  assert.equal(h2.spawned[0].exited, false, 'old pet still closing during queued retry')
  assert.equal(h2.spawned.length, 1, 'never spawns replacement while failed pet child is still alive')

  // After old child finishes exiting (~400ms), replacement must start automatically and become running.
  await tick(450)
  assert.equal(h2.spawned[0].exited, true, 'first failed pet exited')
  assert.equal(h2.spawned.length, 2, 'replacement spawned after old pet exited')
  await tick(150)
  state = (await h2.callRoute('/session-board/state', 'GET')).body
  assert.equal(state.desktopPetStatus, 'running', 'retried pet reaches running')
}, { timeout: 10_000 })

test('pet spawn receives -MainPid and pet open/ack round-trip logs and acks cleanly', async (t) => {
  const h = buildHostHarness({ initialPet: true, petOpts: { autoReady: true, shutdownDelayMs: 20 } })
  t.after(() => h.dispose())
  await tick(120)
  assert.ok(h.spawned.length >= 1, 'pet spawned')
  const args = h.spawned[0].cmd
  assert.ok(args.includes('-MainPid'), 'pet receives -MainPid argument')
  assert.equal(args[args.indexOf('-MainPid') + 1], String(process.ppid ?? 0), '-MainPid is the Host parent (Electron main) PID')

  // Simulate a pet row click over the real loopback socket and an open-result POST.
  const startIdx = h.spawned[0].writes.length
  h.spawned[0].sendMsg({ type: 'open', sessionId: 'session-pet-nav-1', requestId: 'req-nav-1' })
  await tick(80)
  const st = (await h.callRoute('/session-board/state', 'GET')).body
  assert.equal(st.openRequest?.sessionId, 'session-pet-nav-1')
  assert.equal(st.openRequest?.requestId, 'req-nav-1')
  const ack = await h.callRoute('/session-board/open-result', 'POST', { requestId: 'req-nav-1', ok: true })
  assert.equal(ack.status, 200)
  await tick(40)
  const openMsg = h.spawned[0].writes.slice(startIdx).find(m => m.type === 'openResult')
  assert.ok(openMsg, 'pet received openResult reply')
  assert.equal(openMsg.ok, true)
  assert.equal(h.warnings.filter(w => w.includes('pet open session failed')).length, 0, 'no failure warnings on successful open')
})

test('failed pet open sends error back to pet and logs a warning', async (t) => {
  const h = buildHostHarness({ initialPet: true, petOpts: { autoReady: true, shutdownDelayMs: 20 } })
  t.after(() => h.dispose())
  await tick(120)
  h.spawned[0].sendMsg({ type: 'open', sessionId: 'session-bad', requestId: 'req-bad' })
  await tick(80)
  const ack = await h.callRoute('/session-board/open-result', 'POST', { requestId: 'req-bad', ok: false, error: 'not found' })
  assert.equal(ack.status, 200)
  await tick(40)
  const msg = h.spawned[0].writes.find(m => m.type === 'openResult' && m.requestId === 'req-bad')
  assert.ok(msg && msg.ok === false)
  assert.ok(h.warnings.some(w => w.includes('pet open session failed: not found')))
})

test('client pet navigation: window focus during an in-flight poll opens the requested Session and posts open-result', async () => {
  const code = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  const noop = () => {}
  const winListeners = new Map()
  const addedWin = []
  const fakeWindow = {
    __ModuleLoader__: { load(spec) { fakeWindow.__factory = spec.factory } },
    addEventListener(type, fn) { winListeners.set(type, [...(winListeners.get(type) ?? []), fn]); if (type === 'focus') addedWin.push(fn) },
    removeEventListener(type, fn) { winListeners.set(type, (winListeners.get(type) ?? []).filter(f => f !== fn)) },
    location: { href: 'http://127.0.0.1:59000/' },
  }
  const fakeDocument = {
    visibilityState: 'visible', readyState: 'complete', documentElement: { dataset: {} },
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
  }
  const sandbox = {
    window: fakeWindow, document: fakeDocument, navigator: { platform: 'Win32' },
    setInterval: () => 1, clearInterval() {}, setTimeout, clearTimeout, queueMicrotask,
    Map, Set, Date, JSON, Number, String, Boolean, Object, Array, Promise, Math, Error, URL, Symbol,
    AbortSignal, CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; Object.assign(this, init) } },
    console: { warn() {}, error() {} },
    fetch: (...args) => sandbox.__fetch(...args),
  }
  sandbox.globalThis = sandbox

  const effects = []
  const opened = []
  const acked = []
  const chimeAllowedState = { settings: { inAppNotification: false, takeoverWorkspace: false, desktopPet: false }, openRequest: null, sessions: {}, notices: [] }
  let callCount = 0
  let releaseFirst
  const firstGate = new Promise(r => { releaseFirst = r })

  sandbox.__fetch = async (url, opts) => {
    if (opts?.method === 'POST' && String(url).includes('open-result')) {
      acked.push(JSON.parse(opts.body))
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }
    callCount += 1
    if (callCount === 1) {
      await firstGate
      return { ok: true, status: 200, json: async () => ({ ...chimeAllowedState }) }
    }
    return { ok: true, status: 200, json: async () => ({ ...chimeAllowedState }) }
  }

  const react = { useState: (v) => [typeof v === 'function' ? v() : v, noop], useEffect: noop, useMemo: (f) => f(), useCallback: (f) => f, useRef: (v) => ({ current: v }), createElement: () => null, Fragment: 'Fragment' }
  const proxyDeps = new Proxy({}, { get: (_t, k) => {
    if (k === 'slots') return { inject: noop, register: () => ({ unmount: noop }), useHost: noop }
    if (k === 'locale') return { register: noop, bind: () => (k2) => k2 }
    if (k === 'inject' || k === 'name') return undefined
    return noop
  } })
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d) },
    locale: { register: noop, bind: () => (k2) => k2 },
    slots: { inject: noop, register: () => noop },
    uiWorkspace: { openSession: (id) => { opened.push(id) } },
    uiSession: { sessionStatus: { mark: noop } },
    shortcuts: { register: () => noop, subscribe: () => noop },
    on: noop, get: () => undefined,
  }
  let modApi
  sandbox.window.__ModuleLoader__ = { load(spec) { modApi = spec.factory((id) => id === 'react' ? react : proxyDeps) } }
  vm.runInNewContext(code, sandbox)
  modApi.apply(ctx)
  await tick(10)
  assert.equal(callCount, 1, 'initial poll is in flight')
  assert.ok(addedWin.length > 0, 'window focus listener registered')

  // Simulate Host receiving a pet click while our poll is still in flight.
  chimeAllowedState.openRequest = { requestId: 'req-focus-1', sessionId: 'sess-focus-1', status: 'pending' }
  addedWin.forEach(fn => fn())
  await tick(5)
  assert.equal(callCount, 1, 'focus during in-flight poll does not start a concurrent GET yet')
  releaseFirst()
  await tick(30)
  assert.equal(callCount, 2, 'focus wake triggers a follow-up GET immediately after the in-flight GET completes')
  assert.deepEqual(opened, ['sess-focus-1'], 'openSession called with the requested session')
  assert.equal(acked.length, 1)
  assert.equal(acked[0].requestId, 'req-focus-1')
  assert.equal(acked[0].ok, true)
  for (const dispose of effects) dispose()
})

test('pet-side disable message immediately reports stopping and persists desktopPet:false', async (t) => {
  const h = buildHostHarness({ initialPet: true, petOpts: { autoReady: true, shutdownDelayMs: 120 } })
  t.after(async () => { await h.dispose() })
  await tick(150)
  assert.equal((await h.callRoute('/session-board/state', 'GET')).body.desktopPetStatus, 'running')
  h.spawned[0].sendMsg({ type: 'disable' })
  await tick(20)
  const immediate = (await h.callRoute('/session-board/state', 'GET')).body
  assert.equal(immediate.desktopPetStatus, 'stopping', 'pet disable shows stopping immediately on the board switch')
  await tick(200)
  const finalState = (await h.callRoute('/session-board/state', 'GET')).body
  assert.equal(finalState.settings.desktopPet, false)
  assert.equal(finalState.desktopPetStatus, 'off')
})
