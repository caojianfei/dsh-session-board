import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_CODE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const ANCHOR = '    /** Required client services: slots, copy, the Session status table, and Session opening. */'

function createHarness(initialStorage = {}) {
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
    Component: class {}, Fragment: 'Fragment',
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
    useMemo(fn) { currentInst.idx++; return fn() },
    useCallback(fn) { currentInst.idx++; return fn },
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
  const iconCalls = []
  const primitives = new Proxy({
    Tooltip: ({ children }) => children,
    HoverCard: ({ anchor }) => anchor,
    HoverCardGroup: ({ children }) => children,
    Modal: () => null, Button: 'button', Menu: () => null, Toast: () => null, StateDot: 'span',
    MarqueeText: ({ children }) => children,
    useHoverMarquee: () => ({ onPointerEnter: noop, onPointerLeave: noop }),
  }, {
    get(t, prop) {
      if (prop in t) return t[prop]
      if (typeof prop === 'string' && prop.startsWith('Icon')) {
        const fn = (props) => { iconCalls.push(prop); return { iconName: prop, props } }
        t[prop] = fn
        return fn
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
    window: { __ModuleLoader__: { load(spec) { sandbox.__factory = spec.factory } }, addEventListener: noop, removeEventListener: noop, setTimeout },
    document: { addEventListener: noop, removeEventListener: noop, querySelector: () => null },
    fetch: async () => ({ ok: true, json: async () => ({ settings: { takeoverWorkspace: true }, sessions: {} }) }),
  }
  sandbox.globalThis = sandbox
  const code = CLIENT_CODE.replace(ANCHOR, `    globalThis.__exports = { SessionBoardPanel, SidebarWorkspaceBrowser, SwWorkspaceGroup, FILTERS, deriveSwGroups, readStoredBoardFilter };\n${ANCHOR}`)
  vm.runInNewContext(code, sandbox)
  sandbox.__factory(name => (name === 'react' ? ReactMock : primitives))

  const typeIds = new WeakMap()
  let nextTypeId = 1
  function renderVNode(vnode, pathKey = 'root') {
    if (vnode === null || vnode === undefined || typeof vnode !== 'object') return vnode ?? null
    if (Array.isArray(vnode)) return vnode.map((v, i) => renderVNode(v, `${pathKey}.${i}`)).filter(Boolean)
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
    const kids = (props?.children || []).map((c, i) => renderVNode(c, `${pathKey}.${type}.${i}`))
    return { type, props: { ...(props || {}), children: kids.flat().filter(Boolean) } }
  }
  function mount(comp, props) {
    let last = renderVNode({ __vnode: true, type: comp, props }, 'mount')
    for (let round = 0; round < 8; round++) {
      const q = effectQueue
      effectQueue = []
      q.forEach(fn => fn())
      const dirty = [...instances.values()].some(i => i.dirty)
      instances.forEach(i => { i.dirty = false })
      last = renderVNode({ __vnode: true, type: comp, props }, 'mount')
      if (q.length === 0 && !dirty) break
    }
    return last
  }
  return { exp: sandbox.__exports, mount, storage, iconCalls }
}

function walk(node, fn, acc = []) {
  if (!node || typeof node !== 'object') return acc
  fn(node)
  for (const c of node.props?.children ?? []) walk(c, fn, acc)
  return acc
}

test('FILTERS order is 全部, 最近, 进行中, 待审批, 失败', () => {
  const { exp } = createHarness()
  assert.deepEqual([...exp.FILTERS], ['all', 'recent', 'running', 'needs', 'failed'])
})

test('Board remembers last clicked tab in localStorage and defaults to first tab on first visit', () => {
  const h1 = createHarness()
  assert.equal(h1.exp.readStoredBoardFilter(), 'all')
  // Mount once with empty storage -> default first tab active.
  const makePanelProps = () => ({
    useSessions: () => ({ ids: [], byId: {}, phase: 'ready' }),
    useSessionStatus: () => new Map(),
    useWorkspaces: () => ({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }),
    openSession: () => {}, markRead: () => {}, actions: {}, bridge: { getSnapshot: () => ({ online: true, settings: null }), subscribe: () => () => {} },
    t: k => k,
  })
  const tree1 = h1.mount(h1.exp.SessionBoardPanel, makePanelProps())
  const chips1 = []
  walk(tree1, n => { if (typeof n.type === 'string' && n.type === 'button' && String(n.props.className || '').startsWith('sb-chip')) chips1.push(n) })
  assert.equal(chips1.length, 5)
  assert.equal(chips1[0].props['aria-pressed'], true)

  // Click 进行中 (index 2).
  chips1[2].props.onClick()
  assert.equal(h1.storage.get('dsh.session-board.filter.v1'), 'running')

  // Fresh harness (simulates leaving and re-entering the panel): should restore 'running'.
  const h2 = createHarness({ 'dsh.session-board.filter.v1': 'running' })
  const tree2 = h2.mount(h2.exp.SessionBoardPanel, makePanelProps())
  const chips2 = []
  walk(tree2, n => { if (n.type === 'button' && String(n.props.className || '').startsWith('sb-chip')) chips2.push(n) })
  assert.equal(chips2[2].props['aria-pressed'], true)
})

test('Workspace tree indents headers and leaf collapse sticks under filter', () => {
  const { exp } = createHarness()
  const now = Date.now()
  const workspaces = [
    { workspaceId: 'demo', path: 'C:/Users/Jeffr/Workspace/Design/demo', title: 'demo', sessionIds: [] },
    { workspaceId: 'sb', path: 'C:/Users/Jeffr/Workspace/Design/demo/plugins/session-board', title: 'session-board', sessionIds: ['s1'] },
  ]
  const byId = { s1: { id: 's1', title: 'Session 1', updatedAt: now, cwd: workspaces[1].path } }
  const prefs = exp.deriveSwGroups ? { groupBy: 'workspace-tree', orderBy: 'updated', groupExpansion: { demo: true, sb: true }, sessionOrderByAccount: {}, archivedFilter: 'default' } : null
  const baseInput = {
    list: { ids: ['s1'], byId }, workspaces, archivedSessionIds: [], pinnedSessionIds: [], statuses: new Map(),
  }
  const g1 = exp.deriveSwGroups({ ...baseInput, prefs, filter: 'recent', now })
  // demo has no own rows (only child), child sb has 1 row.
  assert.equal(g1.groups.length, 1)
  assert.equal(g1.groups[0].key, 'demo')
  assert.equal(g1.groups[0].expanded, true)
  assert.equal(g1.groups[0].nestedChildren[0].key, 'sb')
  assert.equal(g1.groups[0].nestedChildren[0].rows.length, 1)

  // Collapse leaf sb explicitly: under non-all filter it must stay collapsed (no longer force-expanded).
  const g2 = exp.deriveSwGroups({ ...baseInput, prefs: { ...prefs, groupExpansion: { demo: true, sb: false } }, filter: 'recent', now })
  assert.equal(g2.groups[0].expanded, true) // parent with nested results stays open
  assert.equal(g2.groups[0].nestedChildren[0].expanded, false) // leaf obeys user's collapse
})

test('Sidebar renders icon-only chips in 全部/最近/进行中/待审批/失败 order and indents group headers', () => {
  const { exp, mount, iconCalls } = createHarness({
    'dsh.workspace.view.v5': JSON.stringify({ groupBy: 'workspace-tree' }),
  })
  const now = Date.now()
  const props = {
    wide: true,
    t: k => k,
    bridge: { getSnapshot: () => ({ online: true, settings: null }), subscribe: () => () => {} },
    ctx: {
      locale: { getLocale: () => ({ id: 'zh-CN' }), bind: () => k => k, subscribe: () => () => {}, getSnapshot: () => ({ revision: 1 }) },
      get: () => undefined,
      slots: { subscribe: () => () => {}, getVersion: () => 1, specDynamic: () => null, entriesOfSlot: () => [], entries: () => [] },
    },
    useSessions: () => ({
      ids: ['s1'], byId: { s1: { id: 's1', title: 'S1', updatedAt: now, cwd: 'C:/a/b' } }, phase: 'ready',
    }),
    useSessionStatus: () => new Map(),
    useWorkspaces: () => ({
      items: [
        { workspaceId: 'wroot', path: 'C:/a', title: 'Root', sessionIds: [] },
        { workspaceId: 'wchild', path: 'C:/a/b', title: 'Child', sessionIds: ['s1'] },
      ], archivedSessionIds: [], pinnedSessionIds: [],
    }),
    useSessionAccess: () => true,
    useWorkspaceAccess: () => true,
  }
  iconCalls.length = 0
  const tree = mount(exp.SidebarWorkspaceBrowser, props)
  const chips = []
  walk(tree, (n) => {
    if (n.type === 'button' && String(n.props.className || '').includes('sbws-chip-')) chips.push(n)
  })
  assert.equal(chips.length, 5)
  const expectedClasses = ['sbws-chip-all', 'sbws-chip-recent', 'sbws-chip-running', 'sbws-chip-needs', 'sbws-chip-failed']
  chips.forEach((chip, i) => {
    assert.ok(String(chip.props.className).includes(expectedClasses[i]), `chip ${i} is ${expectedClasses[i]}`)
  })
  // Icons rendered inside chips include Layers, Clock, Play (static running icon, no spinner), Warning, CloseCircle in order.
  const chipIcons = iconCalls.filter(n => /IconLayersOutlineRegular|IconClockOutlineRegular|IconPlayOutlineRegular|IconWarningOutlineRegular|IconCloseCircleFillRegular/.test(n))
  assert.deepEqual(chipIcons.slice(0, 5), [
    'IconLayersOutlineRegular', 'IconClockOutlineRegular', 'IconPlayOutlineRegular', 'IconWarningOutlineRegular', 'IconCloseCircleFillRegular',
  ])
  walk(tree, (n) => {
    assert.ok(!String(n.props?.className || '').includes('sbws-chip-spin'), 'running chip must not use a spinning wrapper')
  })

  // Header indent: nested workspace header has deeper left padding than root header.
  const headers = []
  walk(tree, (n) => { if (String(n.props?.className || '').includes('sbws-grouphead')) headers.push(n) })
  assert.equal(headers.length, 2)
  const leftPad = (n) => parseInt(String(n.props.style?.paddingLeft || '0px'), 10)
  assert.ok(leftPad(headers[1]) > leftPad(headers[0]), `child header (${leftPad(headers[1])}) indents further than root (${leftPad(headers[0])})`)
})
