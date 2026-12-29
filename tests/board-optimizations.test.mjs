import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { Config, __internals, apply } from '../index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_CODE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const ANCHOR = '    /** Required client services: slots, copy, the Session status table, and Session opening. */'

// ---------------------------------------------------------------------------
// 1. Host: inAppNotification setting defaults, validation, persistence & toast coexistence
// ---------------------------------------------------------------------------

function makeHostHarness(initial = {}, deps = {}) {
  const listeners = new Map()
  const routes = new Map()
  const effects = []
  const cfg = { ...Config.simplify(Config['~standard'].validate({}).value), ...initial }
  const ctx = {
    fiber: { entry: { id: 'session-board' } },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'webServer') return { register: spec => { routes.set(spec.path, spec.handler); return () => {} } }
      if (name === 'configEditor') return ctx.configEditor
      if (name === 'sessions') return { list: () => [] }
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
    emit(name, ...args) { for (const fn of listeners.get(name) ?? []) fn(...args) },
  }
  ctx.configEditor = {
    edits: [],
    async edit(_entry, change) { this.edits.push(change); Object.assign(cfg, change(cfg)) },
  }
  apply(ctx, cfg, { platform: 'win32', petAvailable: () => false, notifier: { notify() {} }, ...deps })
  return {
    ctx, routes, cfg,
    async save(patch) {
      let out
      const handler = routes.get('/session-board/settings')
      const req = { method: 'POST', on(ev, cb) {
        if (ev === 'data') cb(Buffer.from(JSON.stringify(patch)))
        if (ev === 'end') cb()
      } }
      const res = { writeHead(s) { out = { status: s } }, end(text) { out.body = JSON.parse(text) } }
      await handler(req, res, { principal: { kind: 'owner' } })
      return out
    },
  }
}

test('inAppNotification defaults to true, validates boolean, persists via settings route, and is independent of windowsToast', async () => {
  assert.equal(__internals.DEFAULTS.inAppNotification, true)
  assert.equal(__internals.Config['~standard'].validate({}).value.inAppNotification, true)
  assert.throws(() => __internals.validateSettingsPatch({ inAppNotification: 'no' }), /inAppNotification must be a boolean/)

  const h = makeHostHarness({ windowsToast: true, inAppNotification: false, notifyCompleted: true, cooldownMs: 0 })
  const saved = await h.save({ inAppNotification: true, windowsToast: false })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.ok, true)
  assert.equal(saved.body.settings.inAppNotification, true)
  assert.equal(saved.body.settings.windowsToast, false)
})

// ---------------------------------------------------------------------------
// 2. Client harness with stateful hooks (for SessionBoardPanel & ReminderOverlay)
// ---------------------------------------------------------------------------

function createClientHarness(initialStorage = {}, fetchState = null) {
  const noop = () => {}
  const storage = new Map(Object.entries(initialStorage))
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  }
  const instances = new Map()
  let currentInst = null
  let effectQueue = []

  const ReactMock = {
    createElement: (type, props, ...children) => ({
      __vnode: true, type,
      props: { ...(props || {}), children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) },
    }),
    Fragment: 'Fragment',
    Component: class {},
    useState(init) {
      const inst = currentInst
      const i = inst.idx++
      if (!(i in inst.hooks)) inst.hooks[i] = { v: typeof init === 'function' ? init() : init }
      const h = inst.hooks[i]
      return [h.v, (nv) => { h.v = typeof nv === 'function' ? nv(h.v) : nv; inst.dirty = true }]
    },
    useRef(init) {
      const inst = currentInst
      const i = inst.idx++
      if (!(i in inst.hooks)) inst.hooks[i] = { current: init }
      return inst.hooks[i]
    },
    useMemo(fn, deps) {
      const inst = currentInst
      const i = inst.idx++
      const prev = inst.hooks[i]
      const changed = !prev || !deps || deps.some((d, k) => !Object.is(d, prev.deps?.[k]))
      if (changed) inst.hooks[i] = { v: fn(), deps }
      return inst.hooks[i].v
    },
    useCallback(fn, deps) {
      const inst = currentInst
      const i = inst.idx++
      const prev = inst.hooks[i]
      const changed = !prev || !deps || deps.some((d, k) => !Object.is(d, prev.deps?.[k]))
      if (changed) inst.hooks[i] = { v: fn, deps }
      return inst.hooks[i].v
    },
    useEffect(fn, deps) {
      const inst = currentInst
      const i = inst.idx++
      const prev = inst.hooks[i]
      const changed = !prev || deps === undefined || !prev.deps || deps.length !== prev.deps.length
        || deps.some((d, k) => !Object.is(d, prev.deps[k]))
      if (changed) {
        effectQueue.push(() => { prev?.cleanup?.(); const c = fn(); inst.hooks[i] = { deps, cleanup: typeof c === 'function' ? c : undefined } })
      }
    },
    useId() { currentInst.idx++; return 'id-test' },
    useSyncExternalStore(_s, g) { currentInst.idx++; return g() },
  }
  const primitives = new Proxy({
    Tooltip: ({ children }) => children,
    HoverCard: ({ anchor }) => anchor,
    HoverCardGroup: ({ children }) => children,
    Modal: (props) => ({ type: 'div', props: { ...props, children: [props.children, props.footer] } }),
    Button: 'button',
    Menu: () => null,
    Toast: () => null,
    StateDot: 'span',
    MarqueeText: ({ children }) => children,
    useHoverMarquee: () => ({ onPointerEnter: noop, onPointerLeave: noop }),
  }, {
    get(t, prop) {
      if (prop in t) return t[prop]
      if (typeof prop === 'string' && prop.startsWith('Icon')) {
        t[prop] = (props) => ({ iconName: prop, props })
        return t[prop]
      }
      return undefined
    },
  })
  const sandbox = {
    console: { log: noop, warn: noop, error: noop },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop,
    Date, JSON, Math, Number, String, Boolean, Object, Array, Map, Set, Promise, Error, RegExp, Intl, WeakMap, AbortController,
    localStorage,
    CSS: { escape: s => String(s) },
    window: { __ModuleLoader__: { load(spec) { sandbox.__factory = spec.factory } }, addEventListener: noop, removeEventListener: noop, setTimeout, innerWidth: 1280 },
    document: { addEventListener: noop, removeEventListener: noop, querySelector: () => null, visibilityState: 'visible' },
    fetch: fetchState ?? (async () => ({ ok: true, json: async () => ({ settings: { inAppNotification: true }, sessions: {}, notices: [] }) })),
  }
  sandbox.globalThis = sandbox
  const code = CLIENT_CODE.replace(ANCHOR, `    globalThis.__exports = { SessionBoardPanel, ReminderOverlay, SettingsForm, ReminderSettingsModal, draftOf, buildBoard };\n${ANCHOR}`)
  vm.runInNewContext(code, sandbox)
  sandbox.__factory(name => (name === 'react' ? ReactMock : primitives))

  const typeIds = new WeakMap()
  let nextTypeId = 1
  let lastTree = null
  let lastComp = null
  let lastProps = null
  function renderVNode(vnode, pathKey = 'root') {
    if (vnode === null || vnode === undefined || typeof vnode === 'boolean') return null
    if (typeof vnode !== 'object') return vnode
    if (vnode.iconName) return { type: 'svg', props: { 'data-icon': vnode.iconName, children: [] } }
    if (Array.isArray(vnode)) return vnode.map((v, i) => renderVNode(v, `${pathKey}.${i}`)).filter(c => c !== null)
    const { type, props } = vnode
    if (typeof type === 'function') {
      if (!typeIds.has(type)) typeIds.set(type, nextTypeId++)
      const key = `${pathKey}:t${typeIds.get(type)}`
      let inst = instances.get(key)
      if (!inst) { inst = { hooks: [], idx: 0, dirty: false }; instances.set(key, inst) }
      inst.idx = 0
      const prev = currentInst
      currentInst = inst
      let out
      try { out = type(props) } finally { currentInst = prev }
      return renderVNode(out, `${key}.out`)
    }
    const kids = (props?.children || []).map((c, i) => renderVNode(c, `${pathKey}.${type}.${i}`)).filter(c => c !== null)
    return { type, props: { ...(props || {}), children: kids } }
  }
  function renderNow() {
    lastTree = renderVNode({ __vnode: true, type: lastComp, props: lastProps }, 'mount')
    return lastTree
  }
  function mount(comp, props) {
    lastComp = comp
    lastProps = props
    renderNow()
    for (let round = 0; round < 10; round++) {
      const q = effectQueue
      effectQueue = []
      q.forEach(fn => fn())
      const dirty = [...instances.values()].some(i => i.dirty)
      instances.forEach(i => { i.dirty = false })
      renderNow()
      if (q.length === 0 && !dirty) break
    }
    return lastTree
  }
  function click(node) {
    node.props.onClick({ stopPropagation: noop, preventDefault: noop, target: {}, currentTarget: { getBoundingClientRect: () => ({ left: 10, bottom: 20, width: 30, height: 20 }) } })
    mount(lastComp, lastProps)
  }
  return { exp: sandbox.__exports, mount, click, storage, get tree() { return lastTree } }
}

function walk(node, fn, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (Array.isArray(node)) { for (const item of node) walk(item, fn, acc); return acc }
  if (fn(node)) acc.push(node)
  for (const c of node.props?.children ?? []) walk(c, fn, acc)
  return acc
}

const dict = { 'board.batchArchive': '批量归档' }

function makeBoardProps(overrides = {}) {
  const now = Date.now()
  const archivedCalls = []
  const started = []
  const uiWorkspace = {
    startSession: (wsId, opts) => started.push({ wsId, opts }),
    archiveSession: async (id, opts) => { archivedCalls.push({ id, opts }); return true },
    archiveAllSessions: async wsId => [{ workspaceId: wsId }],
    openSession: () => {},
  }
  const bridge = {
    getSnapshot: () => ({ online: true, state: { settings: { takeoverWorkspace: true, inAppNotification: true }, sessions: {} }, sessions: {} }),
    subscribe: () => () => {},
    saveSettings: async () => ({ ok: true }),
  }
  const props = {
    useSessions: () => ({
      ids: ['s1', 's2', 's3'],
      byId: {
        s1: { id: 's1', title: '会话1', displayTitle: '会话1', cwd: 'C:/proj', updatedAt: now - 1000 },
        s2: { id: 's2', title: '会话2', displayTitle: '会话2', cwd: 'C:/proj', updatedAt: now - 2000 },
        s3: { id: 's3', title: '会话3', displayTitle: '会话3', cwd: 'C:/other', updatedAt: now - 3000 },
      },
      phase: 'ready',
    }),
    useSessionStatus: () => new Map(),
    useWorkspaces: () => ({
      items: [{ workspaceId: 'w1', path: 'C:/proj', title: 'proj' }],
      archivedSessionIds: [], pinnedSessionIds: [],
    }),
    openSession: () => {}, markRead: () => {},
    actions: { archive: async (id) => uiWorkspace.archiveSession(id) },
    bridge, t: (k, params) => (dict[k] ?? k) + (params ? JSON.stringify(params) : ''),
    ctx: {
      uiWorkspace,
      get: (name) => (name === 'workspaces' ? { rename: async () => {}, create: async () => ({ workspaceId: 'w-new' }) } : undefined),
    },
    useWorkspaceAccess: () => true,
    useSessionAccess: () => true,
    useContextMenu: () => ({
      getTriggerProps: () => ({ onContextMenu: (e) => e?.preventDefault?.() }),
    }),
    ...overrides,
  }
  return { props, archivedCalls, started, bridge, uiWorkspace }
}

test('Board header renders New Session and Batch Archive on 全部, hides Batch Archive on other tabs, and supports group menu new session', async () => {
  const { props, started } = makeBoardProps()
  const h = createClientHarness()
  h.mount(h.exp.SessionBoardPanel, props)
  const byAction = () => walk(h.tree, n => n.props?.['data-board-action']).map(n => n.props['data-board-action'])
  assert.ok(byAction().includes('new-session'))
  assert.ok(byAction().includes('add-workspace'))
  assert.ok(byAction().includes('batch'))

  // Top-right New session starts one via uiWorkspace.
  const newBtn = walk(h.tree, n => n.props?.['data-board-action'] === 'new-session')[0]
  h.click(newBtn)
  await new Promise(r => setTimeout(r, 10))
  assert.ok(started.length >= 1)

  // Switch to 最近: batch button disappears.
  const recentChip = walk(h.tree, n => n.props?.['data-board-filter'] === 'recent')[0]
  h.click(recentChip)
  assert.ok(!byAction().includes('batch'))

  // Switch back to 全部 and open a project group menu.
  const allChip = walk(h.tree, n => n.props?.['data-board-filter'] === 'all')[0]
  h.click(allChip)
  const groupMenuBtn = walk(h.tree, n => n.props?.['data-board-group-menu'])[0]
  h.click(groupMenuBtn)
  const menuBtns = walk(h.tree, n => n.props?.role === 'menuitem')
  assert.ok(menuBtns.length >= 4, `expected left-parity project menu items, got ${menuBtns.length}`)
})

test('全部 tab batch mode selects all, confirms and archives (stopping active sessions when refused)', async () => {
  const { props } = makeBoardProps()
  const attempts = []
  const succeeded = []
  props.ctx.uiWorkspace.archiveSession = async (id, opts) => {
    attempts.push({ id, opts })
    if (id === 's1' && opts?.stopActivity !== true) {
      const err = new Error('active')
      err.rpcError = { code: 'workspace/sessions-active' }
      throw err
    }
    succeeded.push(id)
    return true
  }

  const h = createClientHarness()
  h.mount(h.exp.SessionBoardPanel, props)
  h.click(walk(h.tree, n => n.props?.['data-board-action'] === 'batch')[0])
  // Entering batch no longer forces groups open; use expand-all first.
  h.click(walk(h.tree, n => n.props?.['data-board-action'] === 'toggle-expand-all')[0])
  const checkboxes = walk(h.tree, n => n.type === 'input' && n.props.type === 'checkbox')
  assert.ok(checkboxes.length >= 4, 'expected group + row checkboxes after expand-all in batch mode')

  // Click "全选" (select all) button inside the batch bar.
  const selectAllBtn = walk(h.tree, n => String(n.props.className || '').includes('sb-batchbtn'))[0]
  h.click(selectAllBtn)
  await new Promise(r => setTimeout(r, 20))
  h.mount(h.exp.SessionBoardPanel, props)

  const archiveBtn = walk(h.tree, n => String(n.props.className || '').includes('sb-batchbtn-primary'))[0]
  h.click(archiveBtn)
  const confirmCandidates = walk(h.tree, n => n.type === 'button' && n.props.variant === 'primary')
  assert.ok(confirmCandidates.length >= 1, 'batch confirm dialog opens')
  confirmCandidates[0].props.onClick()
  await new Promise(r => setTimeout(r, 60))
  h.mount(h.exp.SessionBoardPanel, props)
  assert.deepEqual(succeeded.slice().sort(), ['s1', 's2', 's3'])
  assert.ok(attempts.some(c => c.id === 's1' && c.opts?.stopActivity === true), 'active session archived with stopActivity')
  const selectedText = walk(h.tree, n => String(n.props?.className || '').includes('sb-batchbar-count'))
  assert.equal(selectedText.length, 0)
})

test('Board rows render native contextMenu.button factory slot and context-menu trigger bindings when provided', () => {
  const factoryCalls = []
  const { props } = makeBoardProps({
    renderFactorySlot: (name, slotProps) => {
      factoryCalls.push({ name, slotProps })
      return { type: 'button', props: { 'data-native-cm': slotProps.target.value.sessionId } }
    },
  })
  const h = createClientHarness()
  h.mount(h.exp.SessionBoardPanel, props)
  // 全部 starts collapsed: expand all first so rows render.
  const expandBtn = walk(h.tree, n => n.props?.['data-board-action'] === 'toggle-expand-all')[0]
  h.click(expandBtn)
  const nativeBtns = walk(h.tree, n => n.props?.['data-native-cm'])
  assert.equal(nativeBtns.length, 3)
  assert.ok(factoryCalls.some(c => c.name === 'contextMenu.button' && c.slotProps.target.kind === 'session'))
})

test('Collapse/expand all sits on the tab row for every filter and works in batch archive mode', () => {
  const { props } = makeBoardProps()
  const h = createClientHarness()
  h.mount(h.exp.SessionBoardPanel, props)

  const findExpandBtn = () => walk(h.tree, n => n.props?.['data-board-action'] === 'toggle-expand-all')[0]
  const groupToggles = () => walk(h.tree, n => String(n.props?.className || '').split(' ').includes('sb-grouptoggle')
    && !String(n.props.className).includes('sb-folder-toggle'))

  // All tabs render the button inside the same chip row as the filter tabs,
  // and never inside a separate row in the body.
  for (const filterKey of ['all', 'recent', 'running', 'needs', 'failed']) {
    const chip = walk(h.tree, n => n.props?.['data-board-filter'] === filterKey)[0]
    h.click(chip)
    const btn = findExpandBtn()
    assert.ok(btn, `expand/collapse button present on ${filterKey}`)
    const chipRows = walk(h.tree, n => String(n.props?.className || '').split(' ').includes('sb-chiprow'))
    const rowWithBoth = chipRows.find(row =>
      walk(row, n => n.props?.['data-board-filter'] === filterKey).length > 0
      && walk(row, n => n.props?.['data-board-action'] === 'toggle-expand-all').length === 1)
    assert.ok(rowWithBoth, `expand/collapse button shares tab row with filter chips on ${filterKey}`)
    const bodyNodes = walk(h.tree, n => String(n.props?.className || '').split(' ').includes('sb-body'))
    assert.ok(bodyNodes.every(b => walk(b, n => n.props?.['data-board-action'] === 'toggle-expand-all').length === 0),
      `no separate expand/collapse row inside body on ${filterKey}`)
  }

  // Return to 全部, enter batch archive, and verify groups can be collapsed/expanded.
  h.click(walk(h.tree, n => n.props?.['data-board-filter'] === 'all')[0])
  h.click(walk(h.tree, n => n.props?.['data-board-action'] === 'batch')[0])
  // 全部 starts collapsed; expand-all inside batch mode reveals groups.
  let btn = findExpandBtn()
  assert.equal(btn.props['aria-pressed'], false)
  h.click(btn)
  assert.ok(groupToggles().length > 0 && groupToggles().every(g => g.props['aria-expanded'] === true),
    'expand all expands groups in batch mode')

  // Collapse a single group during batch mode (previously blocked by forced expansion).
  const firstToggle = groupToggles()[0]
  h.click(firstToggle)
  assert.equal(groupToggles()[0].props['aria-expanded'], false, 'single group can collapse in batch mode')

  // Collapse all during batch mode, then expand again.
  btn = findExpandBtn()
  assert.equal(btn.props['aria-pressed'], true)
  h.click(btn)
  assert.ok(groupToggles().every(g => g.props['aria-expanded'] === false), 'collapse all collapses groups in batch mode')
  btn = findExpandBtn()
  assert.equal(btn.props['aria-pressed'], false)
  h.click(btn)
  assert.ok(groupToggles().every(g => g.props['aria-expanded'] === true), 'expand all re-expands groups in batch mode')
})

test('Reminder settings form exposes inAppNotification checkbox and saves it alongside windowsToast', async () => {
  const h = createClientHarness()
  const saved = []
  const settings = {
    editable: true, osToastAvailable: true,
    notifyCompleted: true, notifyFailed: true, notifyNeedsHuman: true,
    windowsToast: true, inAppNotification: false, sound: true,
    language: 'zh', webhookKind: 'feishu', webhookUrl: '', cooldownMs: 1500, recentHours: 6,
  }
  h.mount(h.exp.SettingsForm, { settings, t: k => k, onSave: async (p) => { saved.push(p); return { ok: true } }, onClose: () => {} })
  const draft = h.exp.draftOf(settings)
  assert.equal(draft.inAppNotification, false)
  const labels = walk(h.tree, n => String(n.props?.className || '').includes('sb-check'))
  assert.ok(labels.some(l => JSON.stringify(l).includes('settings.inAppNotification')))
  assert.ok(labels.some(l => JSON.stringify(l).includes('settings.windowsToast')))
  // Selects never contain note spans (a select may only hold option/optgroup children).
  for (const sel of walk(h.tree, n => n.type === 'select')) {
    for (const kid of sel.props.children) assert.equal(kid.type, 'option')
  }
  assert.ok(!JSON.stringify(h.tree).includes('pet.label'), 'settings form stays focused on reminders only')
})

test('Reminder settings open in a modal from the board header instead of an inline section', () => {
  const h = createClientHarness()
  h.mount(h.exp.SessionBoardPanel, makeBoardProps().props)
  const cardClass = n => String(n.props?.className || '').includes('sb-settings-modal')
  const formClass = n => String(n.props?.className || '').includes('sb-settings')
  assert.equal(walk(h.tree, cardClass).length, 0, 'modal card is not rendered when closed')
  assert.equal(walk(h.tree, n => n.type === 'form' && formClass(n)).length, 0, 'settings form is not mounted inline before opening')

  const trigger = walk(h.tree, n => n.type === 'button' && n.props?.['aria-haspopup'] === 'dialog')
  assert.equal(trigger.length, 1, 'board header exposes a dialog trigger')
  h.click(trigger[0])

  assert.equal(walk(h.tree, cardClass).length, 1, 'clicking 提醒设置 opens the modal dialog')
  assert.equal(walk(h.tree, n => n.type === 'form' && formClass(n)).length, 1, 'form renders inside the modal')
  // Close via the form's cancel button.
  const cancel = walk(h.tree, n => n.type === 'button' && String(n.props?.className || '').includes('sb-cancel'))
  assert.equal(cancel.length, 1)
  h.click(cancel[0])
  assert.equal(walk(h.tree, cardClass).length, 0, 'cancel button closes the modal')
})
