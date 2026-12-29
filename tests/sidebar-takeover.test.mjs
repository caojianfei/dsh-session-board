import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { Config, __internals, apply as hostApply } from '../index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_CODE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const PURE_EXPORT_ANCHOR = '    /** Required client services: slots, copy, the Session status table, and Session opening. */'
assert.ok(CLIENT_CODE.includes(PURE_EXPORT_ANCHOR), 'client.js export seam anchor exists')

/** Load client.js pure logic and takeover controller inside a Node VM with mocked React/primitives. */
function loadClientInternals(extraSandbox = {}) {
  const injected = `
    globalThis.__swTest = {
      deriveSwGroups, deriveSwSearch, readSwViewPrefs, writeSwViewPrefs, sanitizeSwPrefs, swBlankOrderUpdates,
      createTakeoverController,
      deriveBoardGroups: buildBoard, stateOf,
    }
`
  const transformed = CLIENT_CODE.replace(PURE_EXPORT_ANCHOR, `${injected}${PURE_EXPORT_ANCHOR}`)
  const noop = () => {}
  class FakeComponent {}
  const fakeReact = {
    Component: FakeComponent, Fragment: 'Fragment',
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) } }),
    useState: (init) => [typeof init === 'function' ? init() : init, noop],
    useEffect: noop, useRef: (v) => ({ current: v }), useMemo: (fn) => fn(), useCallback: (fn) => fn,
    useId: () => 'test-id', useSyncExternalStore: (sub, get) => get(),
  }
  const store = new Map()
  const localStorage = extraSandbox.localStorage ?? {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
  const windowListeners = []
  const { window: extraWindow, ...restExtra } = extraSandbox
  const winObj = extraWindow ? { ...extraWindow } : {
    setTimeout, clearTimeout, addEventListener: (type, fn, capture) => windowListeners.push({ type, fn, capture }),
    removeEventListener: (type, fn) => {
      const i = windowListeners.findIndex(w => w.type === type && w.fn === fn)
      if (i >= 0) windowListeners.splice(i, 1)
    },
  }
  const sandbox = {
    console: { log: noop, warn: noop, error: noop },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop,
    Date, JSON, Math, Number, String, Boolean, Object, Array, Map, Set, Promise, Error, RegExp, Intl, WeakMap,
    localStorage,
    CSS: { escape: s => String(s) },
    window: winObj,
    document: { addEventListener: noop, removeEventListener: noop, querySelector: () => null },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ settings: { takeoverWorkspace: true }, sessions: {} }) }),
    ...restExtra,
  }
  winObj.__ModuleLoader__ = { load(spec) { sandbox.__factory = spec.factory } }
  sandbox.globalThis = sandbox
  vm.runInNewContext(transformed, sandbox)
  const factoryRequire = (name) => {
    if (name === 'react') return fakeReact
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return { writeClipboard: noop }
    return {}
  }
  const out = sandbox.__factory(factoryRequire)
  return { api: sandbox.__swTest, apply: out.apply, localStorage, windowListeners }
}

// ---------------------------------------------------------------------------
// Host config: takeoverWorkspace schema, validation, persistence & public state.
// ---------------------------------------------------------------------------

function makeHostCtx(initialConfig = {}) {
  const routes = new Map()
  const configState = { value: { ...initialConfig } }
  const effects = []
  const listeners = new Map()
  const ctx = {
    fiber: { entry: { id: 'session-board', options: { name: '@caojianfei/dsh-session-board' } } },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'webServer') return { register: (spec) => { routes.set(spec.path, spec.handler); return () => {} } }
      if (name === 'configEditor') return ctx.configEditor
      return undefined
    },
    inject(_names, fn) { fn({ effect: f => effects.push(f()), webServer: ctx.get('webServer') }) },
    effect(fn) { effects.push(fn()) },
    on(name, fn) {
      const arr = listeners.get(name) ?? []
      arr.push(fn)
      listeners.set(name, arr)
      return () => {}
    },
    emitLocal(name, ...args) { for (const fn of listeners.get(name) ?? []) fn(...args) },
  }
  ctx.configEditor = {
    async edit(entry, change) { configState.value = change(configState.value) },
  }
  return { ctx, configState, routes, effects, ownerPeer: { principal: { kind: 'owner' } } }
}

test('takeoverWorkspace defaults to true, is volatile, validates booleans, and persists through settings route', async () => {
  const parsed = Config({})
  const initialVal = typeof parsed.takeoverWorkspace === 'object' && parsed.takeoverWorkspace !== null && typeof parsed.takeoverWorkspace.get === 'function'
    ? parsed.takeoverWorkspace.get() : parsed.takeoverWorkspace
  assert.equal(initialVal, true)

  const { ctx, routes, ownerPeer } = makeHostCtx({ desktopPet: false, takeoverWorkspace: true })
  hostApply(ctx, Config({ desktopPet: false, takeoverWorkspace: true }), { platform: 'linux' })

  const stateRoute = routes.get('/session-board/state')
  const settingsRoute = routes.get('/session-board/settings')

  const fakeReq = (method, body) => {
    const req = new EventEmitter()
    req.method = method
    req.url = '/session-board/settings'
    if (body !== undefined) queueMicrotask(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end') })
    else queueMicrotask(() => req.emit('end'))
    return req
  }
  const fakeRes = () => {
    const res = { headersSent: false, writableEnded: false, status: 0, body: '' }
    res.writeHead = (status) => { res.status = status }
    res.end = (chunk) => { res.body = chunk ? String(chunk) : ''; res.writableEnded = true }
    return res
  }

  let res = fakeRes()
  await stateRoute(fakeReq('GET'), res, ownerPeer)
  const initial = JSON.parse(res.body)
  assert.equal(initial.settings.takeoverWorkspace, true)

  // Invalid non-boolean is rejected.
  res = fakeRes()
  await settingsRoute(fakeReq('POST', { takeoverWorkspace: 'yes' }), res, ownerPeer)
  assert.equal(res.status, 400)

  // Valid toggle off persists and reflects in settings immediately.
  res = fakeRes()
  await settingsRoute(fakeReq('POST', { takeoverWorkspace: false }), res, ownerPeer)
  assert.equal(res.status, 200)
  assert.equal(JSON.parse(res.body).settings.takeoverWorkspace, false)

  res = fakeRes()
  await stateRoute(fakeReq('GET'), res, ownerPeer)
  assert.equal(JSON.parse(res.body).settings.takeoverWorkspace, false)

  // Volatile `{ get() }` wrapper (as Schemastery produces inside apply) is honored.
  let flag = false
  const ref = { get: () => flag }
  const { ctx: ctx2, routes: routes2 } = makeHostCtx({})
  hostApply(ctx2, { ...Config({ desktopPet: false, takeoverWorkspace: false }), desktopPet: false, takeoverWorkspace: ref }, { platform: 'linux' })
  const r2 = fakeRes()
  await routes2.get('/session-board/state')(fakeReq('GET'), r2, { principal: { kind: 'owner' } })
  assert.equal(JSON.parse(r2.body).settings.takeoverWorkspace, false)
  flag = true
  const r3 = fakeRes()
  await routes2.get('/session-board/state')(fakeReq('GET'), r3, { principal: { kind: 'owner' } })
  assert.equal(JSON.parse(r3.body).settings.takeoverWorkspace, true)
})

// ---------------------------------------------------------------------------
// Pure sidebar group derivation.
// ---------------------------------------------------------------------------

function makeSummary(id, overrides = {}) {
  return { id, title: `Title ${id}`, displayTitle: `Title ${id}`, cwd: '/home/u/proj', updatedAt: 1000, origin: 'user', blank: false, ...overrides }
}

test('deriveSwGroups hides subagents, side conversations, non-current blanks, and respects archivedFilter', () => {
  const { api } = loadClientInternals()
  const byId = {
    a: makeSummary('a', { updatedAt: 300 }),
    b: makeSummary('b', { updatedAt: 200, origin: 'subagent' }),
    c: makeSummary('c', { updatedAt: 150, origin: 'side' }),
    blankCurrent: makeSummary('blankCurrent', { blank: true, retainedBy: { mainView: 1 } }),
    blankOther: makeSummary('blankOther', { blank: true }),
    arch: makeSummary('arch', { updatedAt: 250 }),
  }
  const list = { ids: Object.keys(byId), byId, phase: 'ready', projectionsBySession: {} }
  const workspaces = [{ workspaceId: 'w1', path: '/home/u/proj', title: 'Proj', sessionIds: Object.keys(byId), createdAt: '2024-01-01T00:00:00Z' }]
  const prefs = { ...api.sanitizeSwPrefs({ groupBy: 'workspace' }), archivedFilter: 'default' }

  const g1 = api.deriveSwGroups({ list, workspaces, archivedSessionIds: ['arch'], pinnedSessionIds: [], prefs })
  assert.equal(g1.groups.length, 1)
  // blankCurrent + a only (arch hidden; b, c, blankOther hidden).
  assert.equal(JSON.stringify(g1.groups[0].rows.map(r => r.id)), JSON.stringify(['blankCurrent', 'a']))
  assert.equal(g1.groups[0].rows[0].title, 'New session') // blank uses label

  const g2 = api.deriveSwGroups({ list, workspaces, archivedSessionIds: ['arch'], pinnedSessionIds: [], prefs: { ...prefs, archivedFilter: 'show' } })
  assert.ok(g2.groups[0].rows.some(r => r.id === 'arch'))

  const g3 = api.deriveSwGroups({ list, workspaces, archivedSessionIds: ['arch'], pinnedSessionIds: [], prefs: { ...prefs, archivedFilter: 'only' } })
  assert.equal(g3.groups[0].rows.length, 1)
  assert.equal(g3.groups[0].rows[0].id, 'arch')
})

test('deriveSwGroups applies manual order, pins, recency order and watermarks (base 5 + attention reveal + filter projection)', () => {
  const { api } = loadClientInternals()
  const byId = {}
  const ids = []
  for (let i = 1; i <= 10; i += 1) {
    const id = `s${i}`
    ids.push(id)
    byId[id] = makeSummary(id, { updatedAt: 1000 - i * 10 })
  }
  // s9 has a running state so watermark must auto-raise beyond 5 to cover s9 (position 9 in updated order).
  const statuses = new Map([['s9', { running: true }]])
  const list = { ids, byId, phase: 'ready', projectionsBySession: {} }
  const workspaces = [{ workspaceId: 'w1', path: '/p', title: 'P', sessionIds: ids, createdAt: '2024-01-01T00:00:00Z' }]
  const basePrefs = api.sanitizeSwPrefs({ groupBy: 'workspace', orderBy: 'updated' })

  const g = api.deriveSwGroups({ list, workspaces, archivedSessionIds: [], pinnedSessionIds: ['s5'], statuses, prefs: basePrefs })
  assert.deepEqual(g.groups[0].rows[0].id, 's5', 'pinned s5 leads')
  assert.ok(g.groups[0].rows.some(r => r.id === 's9'), 'running s9 revealed past base watermark 5')

  // Filter projection: running only -> group keeps running row and hiddenCount ignores others.
  const runningOnly = api.deriveSwGroups({ list, workspaces, archivedSessionIds: [], pinnedSessionIds: [], statuses, prefs: basePrefs, filter: 'running' })
  assert.equal(runningOnly.groups[0].rows.length, 1)
  assert.equal(runningOnly.groups[0].rows[0].id, 's9')
  assert.equal(runningOnly.groups[0].hiddenCount, 0)

  // Manual order + sessionOrderByAccount respected.
  const manual = ['s10', 's3', 's2']
  const manualGroups = api.deriveSwGroups({
    list, workspaces, archivedSessionIds: [], pinnedSessionIds: [],
    prefs: api.sanitizeSwPrefs({ groupBy: 'workspace', orderBy: 'manual', sessionOrderByAccount: { w1: manual } }),
    watermarks: { w1: 5 },
  })
  assert.deepEqual([...manualGroups.groups[0].rows.slice(0, 3).map(r => r.id)], ['s10', 's3', 's2'])
  assert.equal(manualGroups.groups[0].hiddenCount, 5)
})

test('manual order: current blank session is persisted at front so first prompt and native switch keep it first', () => {
  const { api } = loadClientInternals()
  const now = 1_000_000
  // Saved manual order already recorded before the new session is created.
  const prefs = api.sanitizeSwPrefs({
    groupBy: 'workspace', orderBy: 'manual',
    sessionOrderByAccount: { w1: ['s1', 's2'] },
  })
  const list = {
    ids: ['s1', 's2', 'blank1'],
    byId: {
      s1: makeSummary('s1', { title: 'older 1', updatedAt: now - 20_000 }),
      s2: makeSummary('s2', { title: 'older 2', updatedAt: now - 10_000 }),
      blank1: makeSummary('blank1', { blank: true, updatedAt: now, cwd: '/work/a', retainedBy: { mainView: 1 } }),
    },
  }
  const workspaces = [{ workspaceId: 'w1', path: '/work/a', title: 'A', sessionIds: ['s1', 's2', 'blank1'] }]

  // 1. While blank: shown first, and swBlankOrderUpdates proposes persisting it into saved order.
  const blankGroups = api.deriveSwGroups({
    list, workspaces, archivedSessionIds: [], pinnedSessionIds: [], prefs, watermarks: { w1: 5 },
  })
  assert.equal(blankGroups.groups[0].rows[0].id, 'blank1')
  const changed = api.swBlankOrderUpdates(prefs, blankGroups.groups, blankGroups.currentRowId)
  assert.deepEqual(JSON.parse(JSON.stringify(changed)), { w1: ['blank1', 's1', 's2'] })

  // Without persisting (previous buggy behavior), turning blank into a titled session drops it to the end.
  const titledList = {
    ...list,
    byId: { ...list.byId, blank1: { ...list.byId.blank1, blank: false, title: '修复工作区会话排序倒置问题' } },
  }
  const unpersisted = api.deriveSwGroups({
    list: titledList, workspaces, archivedSessionIds: [], pinnedSessionIds: [], prefs, watermarks: { w1: 5 },
  })
  assert.equal(unpersisted.groups[0].rows.at(-1).id, 'blank1', 'unpersisted blank drops to end after first prompt')

  // With syncSessionOrders applied (and native reconcileManualOrder semantics), it stays first.
  const syncedPrefs = api.sanitizeSwPrefs({ ...prefs, sessionOrderByAccount: { ...prefs.sessionOrderByAccount, ...changed } })
  const synced = api.deriveSwGroups({
    list: titledList, workspaces, archivedSessionIds: [], pinnedSessionIds: [], prefs: syncedPrefs, watermarks: { w1: 5 },
  })
  assert.deepEqual(Array.from(synced.groups[0].rows, r => r.id), ['blank1', 's1', 's2'])

  // updated mode and non-current blank produce no updates.
  assert.deepEqual(JSON.parse(JSON.stringify(api.swBlankOrderUpdates({ ...prefs, orderBy: 'updated' }, blankGroups.groups, 'blank1'))), {})
  assert.deepEqual(JSON.parse(JSON.stringify(api.swBlankOrderUpdates(prefs, blankGroups.groups, undefined))), {})
})

test('deriveSwGroups builds workspace tree nesting (child workspace before parent own sessions)', () => {
  const { api } = loadClientInternals()
  const byId = {
    p1: makeSummary('p1', { cwd: '/work/root' }),
    c1: makeSummary('c1', { cwd: '/work/root/sub' }),
  }
  const list = { ids: ['p1', 'c1'], byId, phase: 'ready', projectionsBySession: {} }
  const workspaces = [
    { workspaceId: 'parent', path: '/work/root', title: 'Root', sessionIds: ['p1'], createdAt: '2024-01-01T00:00:00Z' },
    { workspaceId: 'child', path: '/work/root/sub', title: 'Sub', sessionIds: ['c1'], createdAt: '2024-01-01T00:00:00Z' },
  ]
  const out = api.deriveSwGroups({
    list, workspaces, archivedSessionIds: [], pinnedSessionIds: [],
    prefs: api.sanitizeSwPrefs({ groupBy: 'workspace-tree' }),
  })
  assert.equal(out.groups.length, 1)
  assert.equal(out.groups[0].key, 'parent')
  assert.equal(out.groups[0].nestedChildren.length, 1)
  assert.equal(out.groups[0].nestedChildren[0].key, 'child')
  assert.equal(out.groups[0].subtreeContainsCurrent || out.groups[0].rows[0].id === 'p1', true)
})

// ---------------------------------------------------------------------------
// View prefs persistence & search.
// ---------------------------------------------------------------------------

test('view prefs round-trip flat JSON in dsh.workspace.view.v5 and tolerate corrupt localStorage', () => {
  const { api, localStorage } = loadClientInternals()
  api.writeSwViewPrefs({ groupBy: 'flat', orderBy: 'manual', archivedFilter: 'only', groupExpansion: { w1: false }, sessionOrderByAccount: { w1: ['a', 'b'] } })
  const raw = localStorage.getItem('dsh.workspace.view.v5')
  const parsed = JSON.parse(raw)
  assert.equal(parsed.groupBy, 'flat', 'stored as flat top-level object (zustand vanilla subscribe JSON shape)')
  const back = api.readSwViewPrefs()
  assert.equal(back.groupBy, 'flat')
  assert.equal(back.orderBy, 'manual')
  assert.equal(back.archivedFilter, 'only')
  assert.deepEqual([...back.sessionOrderByAccount.w1], ['a', 'b'])

  localStorage.setItem('dsh.workspace.view.v5', '{bad json')
  assert.equal(api.readSwViewPrefs().groupBy, 'workspace')
})

test('deriveSwSearch ranks title prefix > substring > workspace and merges remote snippets', () => {
  const { api } = loadClientInternals()
  const byId = {
    a: makeSummary('a', { title: 'Deploy fix', cwd: '/proj/infra', updatedAt: 100 }),
    b: makeSummary('b', { title: 'Fix deployment pipeline', cwd: '/proj/deploy-docs', updatedAt: 200 }),
    c: makeSummary('c', { title: 'UI polish', cwd: '/proj/front', updatedAt: 300 }),
    arch: makeSummary('arch', { title: 'Deploy old', updatedAt: 400 }),
  }
  const list = { ids: Object.keys(byId), byId }
  const workspaces = [{ workspaceId: 'w', path: '/proj', title: 'Proj', sessionIds: Object.keys(byId) }]
  const out = api.deriveSwSearch({
    list, workspaces, archivedSessionIds: ['arch'], prefs: { archivedFilter: 'default' }, query: 'deploy',
    remoteItems: [{ sessionId: 'c', snippet: 'we discussed deployment' }],
  })
  assert.equal(out.items[0].id, 'a', 'title prefix ranks first')
  assert.equal(out.items[1].id, 'b', 'title substring ranks second')
  assert.ok(!out.items.some(i => i.id === 'arch'), 'archived hidden under default filter')
  assert.equal(out.items.find(i => i.id === 'c')?.snippet, 'we discussed deployment')
})

// ---------------------------------------------------------------------------
// Shortcut binding bridge.
// ---------------------------------------------------------------------------

// Takeover controller lifecycle: register at priority -10, dispose on toggle off, shortcut capture.
// ---------------------------------------------------------------------------

test('createTakeoverController registers sidebar.workspaces at priority -10, toggles live and cleans up shortcuts on unload', () => {
  const { api } = loadClientInternals()
  const registered = []
  let activeSlot = null
  let bridgeListener = null
  const bridgeState = { state: { settings: { takeoverWorkspace: true } } }
  const bridge = {
    getSnapshot: () => bridgeState,
    subscribe(fn) { bridgeListener = fn; return () => { bridgeListener = null } },
  }
  const effects = []
  let shortcutSnap = { searchRequest: 0, addRequested: false }
  const shortcutSubscribers = []
  const { api: api2 } = loadClientInternals()

  const ctx = {
    effect(fn, label) {
      const cleanup = fn()
      effects.push(cleanup)
      return cleanup
    },
    slots: {
      entries(name) {
        if (name === 'sidebar.workspaces') {
          // Simulated native WorkspaceBrowser entry exposing workspaceShortcuts hook source.
          return [{
            options: { priority: 0 },
            inject: () => ({ hooks: { workspaceShortcuts: {
              getSnapshot: () => shortcutSnap,
              subscribe: (fn) => { shortcutSubscribers.push(fn); return () => { const i = shortcutSubscribers.indexOf(fn); if (i >= 0) shortcutSubscribers.splice(i, 1) } },
            } } }),
          }]
        }
        return []
      },
      inject(key, callback) {
        assert.equal(key, 'sidebar.workspaces')
        activeSlot = callback()
        return () => { activeSlot = null }
      },
      register(opts, Comp) {
        const entry = { opts, Comp }
        registered.push(entry)
        return () => {}
      },
    },
    get() { return undefined },
  }

  const ctl = api2.createTakeoverController(ctx, bridge, k => k)
  const reconcile = ctl.start()
  assert.equal(ctl.getActive(), true)
  assert.ok(activeSlot !== null, 'sidebar.workspaces occupant registered')
  assert.equal(registered[0].opts.priority, -10, 'shadows native priority 0 with priority -10')

  // Toggle off through bridge settings update.
  bridgeState.state = { settings: { takeoverWorkspace: false } }
  bridgeListener()
  assert.equal(ctl.getActive(), false)
  assert.equal(activeSlot, null, 'slot disposer called on switch to native')

  // Toggle back on.
  bridgeState.state = { settings: { takeoverWorkspace: true } }
  bridgeListener()
  assert.equal(ctl.getActive(), true)
  assert.ok(activeSlot !== null)
  assert.equal(registered.length, 2)
  assert.equal(registered[1].opts.priority, -10)

  // Shortcut bridge: native workspaceShortcuts searchRequest increment drives our browser's openSearch
  // (covers DOM keys, Electron menu accelerators, and custom keybindings uniformly).
  assert.equal(shortcutSubscribers.length > 0, true, 'subscribed to native workspaceShortcuts source')
  let searchOpened = 0
  let addOpened = 0
  ctl.controls.current = { openSearch: () => { searchOpened += 1 }, requestAdd: () => { addOpened += 1 } }
  shortcutSnap = { ...shortcutSnap, searchRequest: 1 }
  for (const fn of [...shortcutSubscribers]) fn()
  assert.equal(searchOpened, 1)
  shortcutSnap = { ...shortcutSnap, addRequested: true }
  for (const fn of [...shortcutSubscribers]) fn()
  assert.equal(addOpened, 1)

  // While native mode (takeover off), bridge must stay silent.
  bridgeState.state = { settings: { takeoverWorkspace: false } }
  bridgeListener()
  shortcutSnap = { ...shortcutSnap, searchRequest: 2, addRequested: false }
  for (const fn of [...shortcutSubscribers]) fn()
  assert.equal(searchOpened, 1)
  bridgeState.state = { settings: { takeoverWorkspace: true } }
  bridgeListener()

  // Unload disposes the effect: slot registration removed and key listener detached.
  for (const cleanup of effects.reverse()) cleanup()
  assert.equal(ctl.getActive(), false)
  assert.equal(activeSlot, null)
})

test('Expanded SwWorkspaceGroup renders every row type (running, pending, blank, archived) without ReferenceError', () => {
  const code = CLIENT_CODE.replace(
    PURE_EXPORT_ANCHOR,
    '    globalThis.__comps = { SwWorkspaceGroup, SwRowContent, deriveSwGroups, sanitizeSwPrefs };\n' + PURE_EXPORT_ANCHOR,
  )
  const noop = () => {}
  let currentInst = null
  function getHook(inst, prop) {
    const h = inst.hooks
    if (prop === 'useState') return (init) => { const i = inst.idx++; if (!(i in h)) h[i] = { v: typeof init === 'function' ? init() : init }; return [h[i].v, (nv) => { h[i].v = typeof nv === 'function' ? nv(h[i].v) : nv }] }
    if (prop === 'useRef') return (init) => { const i = inst.idx++; if (!(i in h)) h[i] = { current: init }; return h[i] }
    if (prop === 'useMemo') return (fn) => { const i = inst.idx++; if (!(i in h)) h[i] = { v: fn() }; return h[i].v }
    if (prop === 'useCallback') return (fn) => { inst.idx++; return fn }
    if (prop === 'useId') return () => { inst.idx++; return 'id' + inst.idx }
    if (prop === 'useSyncExternalStore') return (s, g) => { inst.idx++; return g() }
    return noop
  }
  const ReactProxy = {
    createElement: (type, props, ...children) => {
      const flat = children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false)
      return { type, props: { ...(props || {}), ...(flat.length > 0 ? { children: flat } : {}) } }
    },
    Component: class {},
    Fragment: 'Fragment',
    useState: (...a) => currentInst ? getHook(currentInst, 'useState')(...a) : [typeof a[0] === 'function' ? a[0]() : a[0], noop],
    useRef: (...a) => currentInst ? getHook(currentInst, 'useRef')(...a) : { current: a[0] },
    useMemo: (...a) => currentInst ? getHook(currentInst, 'useMemo')(...a) : a[0](),
    useCallback: (fn) => fn,
    useEffect: noop,
    useId: () => 'id-' + Math.random().toString(36).slice(2, 8),
    useSyncExternalStore: (s, g) => currentInst ? getHook(currentInst, 'useSyncExternalStore')(s, g) : g(),
  }
  const primitives = new Proxy({}, {
    get(_, name) {
      if (name === 'Tooltip' || name === 'HoverCard') return ({ children, anchor }) => children ?? anchor
      if (name === 'HoverCardGroup') return ({ children }) => ({ type: 'div', props: { children } })
      if (name === 'Modal' || name === 'Menu' || name === 'Toast') return () => null
      if (name === 'MarqueeText') return ({ children }) => ({ type: 'span', props: { children: [children] } })
      if (name === 'useHoverMarquee') return () => ({ onPointerEnter: noop, onPointerLeave: noop })
      return String(name)
    },
  })
  const sb = {
    console: { log: noop, warn: noop, error: noop },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop,
    Date, JSON, Math, Number, String, Boolean, Object, Array, Map, Set, Promise, Error, RegExp, Intl, WeakMap,
    CSS: { escape: s => String(s) },
    window: { __ModuleLoader__: { load(s) { sb.__f = s.factory } }, addEventListener: noop, removeEventListener: noop, setTimeout },
    document: { addEventListener: noop, removeEventListener: noop, querySelector: () => null },
    localStorage: { getItem: () => null, setItem: noop },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  }
  sb.globalThis = sb
  vm.runInNewContext(code, sb)
  sb.__f(n => n === 'react' ? ReactProxy : primitives)
  const { SwWorkspaceGroup, deriveSwGroups, sanitizeSwPrefs } = sb.__comps

  const renderTree = (node) => {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(renderTree).filter(Boolean)
    if (typeof node.type === 'function') {
      const inst = { hooks: [], idx: 0 }
      currentInst = inst
      let out
      try { out = node.type(node.props) } finally { currentInst = null }
      return renderTree(out)
    }
    return { type: node.type, sessionId: node.props?.['data-session-id'], children: renderTree(node.props?.children) }
  }

  const now = Date.now()
  const byId = {
    s1: makeSummary('s1', { title: 'Running session' }),
    s2: makeSummary('s2', { title: 'Approval session' }),
    blank: makeSummary('blank', { blank: true, retainedBy: { mainView: 1 } }),
    arch: makeSummary('arch', { title: 'Archived one' }),
  }
  const prefs = sanitizeSwPrefs({ groupBy: 'workspace', groupExpansion: { w1: true }, archivedFilter: 'show' })
  const groups = deriveSwGroups({
    list: { ids: Object.keys(byId), byId, phase: 'ready', projectionsBySession: {} },
    workspaces: [{ workspaceId: 'w1', path: '/work/a', title: 'A', sessionIds: ['s1', 's2', 'blank', 'arch'] }],
    archivedSessionIds: ['arch'], pinnedSessionIds: [], prefs,
    statuses: new Map([['s2', { pendingInteraction: { kind: 'approval' } }]]),
    tracked: { s1: { status: 'running', startedAt: now - 5000 } },
  })
  const fakeCtx = {
    locale: { bind: () => k => k, getLocale: () => ({ id: 'zh-CN' }), subscribe: () => noop, getSnapshot: () => ({ revision: 1 }) },
    get: () => undefined,
    slots: { entriesOfSlot: () => [], specDynamic: () => ({ kind: 'list', scope: 'root' }), subscribe: () => noop, getVersion: () => 1 },
  }
  const tree = renderTree({
    type: SwWorkspaceGroup,
    props: {
      group: groups.groups[0], depth: 0, prefs, t: k => k, ctx: fakeCtx, now,
      hostProps: { renderFactorySlot: () => null, useContextMenu: () => ({ getTriggerProps: () => ({}) }) },
      actions: { open: noop, startSession: noop, setDropIndicator: noop, clearDropIndicator: noop, setDragSession: noop, setDragWorkspace: noop, notify: noop, unarchive: noop, archivedOpenNotice: noop },
      useSessionAccess: () => true, useWorkspaceAccess: () => true,
      dropIndicator: null, dragSession: null, onToggleExpand: noop, onShowMore: noop, onShowLess: noop,
    },
  })
  const serialized = JSON.stringify(tree)
  for (const id of ['s1', 's2', 'blank', 'arch']) {
    assert.ok(serialized.includes(`"sessionId":"${id}"`), `rendered row for ${id}; `)
  }
})

test('filter !== all hides groups without matching Sessions and hides blank rows (board parity)', () => {
  const { api } = loadClientInternals()
  const now = 1_000_000
  const byId = {
    runA: makeSummary('runA', { updatedAt: now - 1000 }),
    idleA: makeSummary('idleA', { updatedAt: now - 1000 }),
    idleB: makeSummary('idleB', { updatedAt: now - 1000 }),
    recentB: makeSummary('recentB', { updatedAt: now - 60_000 }),
    blank1: makeSummary('blank1', { blank: true, retainedBy: { mainView: 1 } }),
  }
  const list = { ids: Object.keys(byId), byId, phase: 'ready', projectionsBySession: {} }
  const workspaces = [
    { workspaceId: 'wA', path: '/p/a', title: 'ProjA', sessionIds: ['runA', 'idleA'], createdAt: '2024-01-01T00:00:00Z' },
    { workspaceId: 'wB', path: '/p/b', title: 'ProjB', sessionIds: ['idleB', 'recentB'], createdAt: '2024-01-01T00:00:00Z' },
    { workspaceId: 'wC', path: '/p/c', title: 'ProjC', sessionIds: [], createdAt: '2024-01-01T00:00:00Z' },
    { workspaceId: 'wD', path: '/p/d', title: 'ProjD', sessionIds: ['blank1'], createdAt: '2024-01-01T00:00:00Z' },
  ]
  const prefs = api.sanitizeSwPrefs({ groupBy: 'workspace' })
  const statuses = new Map([['runA', { running: true }]])

  // 1. filter = 'all' lists all registered workspace groups, including empty ones and the current blank.
  const allRes = api.deriveSwGroups({ list, workspaces, archivedSessionIds: [], pinnedSessionIds: [], statuses, prefs, filter: 'all', now })
  assert.equal(allRes.groups.length, 4)
  assert.ok(allRes.groups.find(g => g.key === 'wD').rows.some(r => r.id === 'blank1'))

  // 2. filter = 'running' lists ONLY ProjA with runA (no ProjB/C/D headers, no blank rows).
  const runningRes = api.deriveSwGroups({ list, workspaces, archivedSessionIds: [], pinnedSessionIds: [], statuses, prefs, filter: 'running', now })
  assert.equal(JSON.stringify(runningRes.groups.map(g => g.key)), JSON.stringify(['wA']))
  assert.equal(JSON.stringify(runningRes.groups[0].rows.map(r => r.id)), JSON.stringify(['runA']))
  assert.equal(runningRes.groups[0].expanded, true, 'filtered groups open expanded')

  // 3. filter = 'recent' (horizon 6h) shows ProjA and ProjB (recentB within window), hides ProjC and ProjD (only blank).
  const recentRes = api.deriveSwGroups({
    list: { ...list, byId: { ...byId, recentB: makeSummary('recentB', { updatedAt: now - 120_000 }) } },
    workspaces, archivedSessionIds: [], pinnedSessionIds: [], statuses, prefs, filter: 'recent', now, recentHours: 6,
  })
  assert.equal(JSON.stringify(recentRes.groups.map(g => g.key)), JSON.stringify(['wA', 'wB']))
  assert.ok(recentRes.groups[1].rows.every(r => !r.blank))

  // 4. Workspace-tree pruning: parent workspace P with no own match, child C with match -> P kept expanded, sibling S pruned.
  const treeById = {
    cRun: makeSummary('cRun', { updatedAt: now }),
    sIdle: makeSummary('sIdle', { updatedAt: now }),
  }
  const treeWs = [
    { workspaceId: 'p', path: '/root', title: 'Root', sessionIds: [], createdAt: '2024-01-01T00:00:00Z' },
    { workspaceId: 'c', path: '/root/child', title: 'Child', sessionIds: ['cRun'], createdAt: '2024-01-01T00:00:00Z' },
    { workspaceId: 's', path: '/sibling', title: 'Sibling', sessionIds: ['sIdle'], createdAt: '2024-01-01T00:00:00Z' },
  ]
  const treeRes = api.deriveSwGroups({
    list: { ids: ['cRun', 'sIdle'], byId: treeById },
    workspaces: treeWs, archivedSessionIds: [], pinnedSessionIds: [],
    statuses: new Map([['cRun', { running: true }]]),
    prefs: api.sanitizeSwPrefs({ groupBy: 'workspace-tree' }), filter: 'running', now,
  })
  assert.equal(treeRes.groups.length, 1)
  assert.equal(treeRes.groups[0].key, 'p')
  assert.equal(treeRes.groups[0].expanded, true)
  assert.equal(treeRes.groups[0].nestedChildren.length, 1)
  assert.equal(treeRes.groups[0].nestedChildren[0].key, 'c')
  assert.equal(treeRes.groups[0].nestedChildren[0].rows[0].id, 'cRun')
})

test('persisted failed Sessions restore after Host restart and verify durable last turn', async (t) => {
  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const pathMod = await import('node:path')
  const dir = await fs.mkdtemp(pathMod.join(os.tmpdir(), 'sb-failed-test-'))
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  const cacheFile = pathMod.join(dir, 'failed-sessions.json')

  const baseTime = Date.now() - 60_000
  const events = [
    { type: 'turn/start', seq: 1, time: baseTime, data: { turn: 1 } },
    { type: 'turn/end', seq: 2, time: baseTime + 1000, data: { turn: 1, reason: { kind: 'error', error: { message: '账号已被禁用', code: 'UNKNOWN' } } } },
  ]
  const sessionObj = { id: 'sess-failed-1', header: { id: 'sess-failed-1', cwd: '/proj', createdAt: baseTime - 1000, version: 4 }, snapshotEvents: () => events, ownEvents: () => events }
  const effects1 = []
  const routes1 = new Map()
  const listeners1 = new Map()
  const ctx1 = {
    fiber: { entry: { id: 'session-board' } },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'webServer') return { register: s => { routes1.set(s.path, s.handler); return () => {} } }
      if (name === 'sessions') return { list: () => [sessionObj] }
      if (name === 'sessionQuery') {
        return { observeSession: async (id) => ({ header: sessionObj.header, events, dispose: () => {} }) }
      }
      return undefined
    },
    inject(_n, fn) { fn({ effect: f => effects1.push(f()), webServer: ctx1.get('webServer') }) },
    effect(fn) { const c = fn(); effects1.push(c); return c },
    on(name, fn) { const arr = listeners1.get(name) ?? []; arr.push(fn); listeners1.set(name, arr); return () => {} },
  }
  hostApply(ctx1, { ...Config({ desktopPet: false }), desktopPet: false }, { platform: 'linux', failedCacheFile: cacheFile })
  // Wait for initial seed -> schedulePersistFailedOutcomes debounce (300 ms) and initial restore.
  await new Promise(r => setTimeout(r, 700))
  const persisted = JSON.parse(await fs.readFile(cacheFile, 'utf8'))
  assert.equal(persisted.items.length, 1)
  assert.equal(persisted.items[0].id, 'sess-failed-1')
  for (const c of effects1.reverse()) { if (typeof c === 'function') await c() }

  // Simulate DSH restart: new Host instance, ZERO live sessions loaded in memory (`sessions.list()` returns []).
  const routes2 = new Map()
  const effects2 = []
  const ctx2 = {
    fiber: { entry: { id: 'session-board' } },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'webServer') return { register: s => { routes2.set(s.path, s.handler); return () => {} } }
      if (name === 'sessions') return { list: () => [] }
      if (name === 'sessionQuery') {
        return {
          observeSession: async (id) => {
            assert.equal(id, 'sess-failed-1')
            return { header: sessionObj.header, events, dispose: () => {} }
          },
        }
      }
      return undefined
    },
    inject(_n, fn) { fn({ effect: f => effects2.push(f()), webServer: ctx2.get('webServer') }) },
    effect(fn) { const c = fn(); effects2.push(c); return c },
    on() { return () => {} },
  }
  hostApply(ctx2, { ...Config({ desktopPet: false }), desktopPet: false }, { platform: 'linux', failedCacheFile: cacheFile })
  await new Promise(r => setTimeout(r, 150))
  const req = new EventEmitter(); req.method = 'GET'; req.url = '/session-board/state'
  const res = { writeHead() {}, end(c) { this.body = c } }
  await routes2.get('/session-board/state')(req, res, { principal: { kind: 'owner' } })
  const body = JSON.parse(res.body)
  assert.equal(body.sessions['sess-failed-1']?.status, 'failed', 'failed state restored on cold restart')
  assert.equal(body.sessions['sess-failed-1']?.detail, '账号已被禁用')
  for (const c of effects2.reverse()) { if (typeof c === 'function') await c() }

  // Third boot: durable log now ends with completed (user reran and succeeded) -> must NOT restore failed.
  const completedEvents = [
    ...events,
    { type: 'turn/start', seq: 3, time: baseTime + 2000, data: { turn: 2 } },
    { type: 'turn/end', seq: 4, time: baseTime + 3000, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
  const routes3 = new Map()
  const effects3 = []
  const ctx3 = {
    fiber: { entry: { id: 'session-board' } },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'webServer') return { register: s => { routes3.set(s.path, s.handler); return () => {} } }
      if (name === 'sessions') return { list: () => [] }
      if (name === 'sessionQuery') {
        return { observeSession: async () => ({ header: sessionObj.header, events: completedEvents, dispose: () => {} }) }
      }
      return undefined
    },
    inject(_n, fn) { fn({ effect: f => effects3.push(f()), webServer: ctx3.get('webServer') }) },
    effect(fn) { const c = fn(); effects3.push(c); return c },
    on() { return () => {} },
  }
  hostApply(ctx3, { ...Config({ desktopPet: false }), desktopPet: false }, { platform: 'linux', failedCacheFile: cacheFile })
  await new Promise(r => setTimeout(r, 150))
  const req3 = new EventEmitter(); req3.method = 'GET'; req3.url = '/session-board/state'
  const res3 = { writeHead() {}, end(c) { this.body = c } }
  await routes3.get('/session-board/state')(req3, res3, { principal: { kind: 'owner' } })
  const body3 = JSON.parse(res3.body)
  assert.equal(body3.sessions['sess-failed-1'], undefined, 'rerun-completed session is not restored as failed')
  for (const c of effects3.reverse()) { if (typeof c === 'function') await c() }
})
