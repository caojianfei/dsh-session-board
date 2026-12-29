import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_CODE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const ANCHOR = '    /** Required client services: slots, copy, the Session status table, and Session opening. */'

/** Hook-aware harness with a simple DOM tree and click simulation. */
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
      return [h.v, (nv) => {
        const next = typeof nv === 'function' ? nv(h.v) : nv
        if (!Object.is(next, h.v)) { h.v = next; inst.dirty = true }
      }]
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
        effectQueue.push(() => {
          prev?.cleanup?.()
          const c = fn()
          inst.hooks[i] = { deps, cleanup: typeof c === 'function' ? c : undefined }
        })
      }
    },
    useId() { currentInst.idx++; return 'id-test' },
    useSyncExternalStore(_s, g) { currentInst.idx++; return g() },
  }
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
        const fn = () => ({ iconName: prop })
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
  const code = CLIENT_CODE.replace(ANCHOR, `    globalThis.__exports = { SessionBoardPanel, SidebarWorkspaceBrowser, deriveSwGroups, buildBoard };\n${ANCHOR}`)
  vm.runInNewContext(code, sandbox)
  sandbox.__factory(name => (name === 'react' ? ReactMock : primitives))

  const typeIds = new WeakMap()
  let nextTypeId = 1
  function renderVNode(vnode, pathKey = 'root') {
    if (vnode === null || vnode === undefined || typeof vnode === 'boolean') return null
    if (typeof vnode !== 'object') return vnode
    if (vnode.iconName) return { type: 'svg', props: { 'data-icon': vnode.iconName, children: [] } }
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
    const kids = (props?.children || []).map((c, i) => renderVNode(c, `${pathKey}.${type}.${i}`)).filter(c => c !== null)
    return { type, props: { ...(props || {}), children: kids } }
  }
  let lastTree = null
  let lastComp = null
  let lastProps = null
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
    node.props.onClick({ stopPropagation: noop, preventDefault: noop })
    mount(lastComp, lastProps)
  }
  return { exp: sandbox.__exports, mount, click, storage, get tree() { return lastTree } }
}

function walk(node, fn, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (Array.isArray(node)) {
    for (const item of node) walk(item, fn, acc)
    return acc
  }
  if (fn(node)) acc.push(node)
  for (const c of node.props?.children ?? []) walk(c, fn, acc)
  return acc
}

function findByClass(tree, cls) {
  return walk(tree, n => String(n.props?.className || '').split(/\s+/).includes(cls))
}

test('Sidebar takeover: top-level directory collapses under 最近/进行中 and folders render before sessions', () => {
  const now = Date.now()
  const prefs = { groupBy: 'workspace-tree', orderBy: 'updated', groupExpansion: {}, sessionOrderByAccount: {}, archivedFilter: 'default' }
  const h = createHarness({ 'dsh.workspace.view.v5': JSON.stringify(prefs) })
  const props = {
    wide: true,
    t: k => k,
    bridge: { getSnapshot: () => ({ online: true, settings: null, sessions: {} }), subscribe: () => () => {} },
    ctx: {
      locale: { getLocale: () => ({ id: 'zh-CN' }), bind: () => k => k, subscribe: () => () => {}, getSnapshot: () => ({ revision: 1 }) },
      get: () => undefined,
      slots: { subscribe: () => () => {}, getVersion: () => 1, specDynamic: () => null, entriesOfSlot: () => [], entries: () => [] },
      uiWorkspace: { openSession: noop => noop, startSession() {}, archiveAllSessions: async () => [] },
    },
    useSessions: () => ({
      ids: ['root-s', 'sub-s'],
      byId: {
        'root-s': { id: 'root-s', title: '根目录会话', updatedAt: now, cwd: '/demo' },
        'sub-s': { id: 'sub-s', title: '子目录会话', updatedAt: now, cwd: '/demo/plugins' },
      },
      phase: 'ready',
    }),
    useSessionStatus: () => new Map(),
    useWorkspaces: () => ({
      items: [
        { workspaceId: 'demo', path: '/demo', title: 'demo', sessionIds: ['root-s'] },
        { workspaceId: 'plugins', path: '/demo/plugins', title: 'plugins', sessionIds: ['sub-s'] },
      ],
      archivedSessionIds: [], pinnedSessionIds: [],
    }),
    useSessionAccess: () => true,
    useWorkspaceAccess: () => true,
  }
  h.mount(h.exp.SidebarWorkspaceBrowser, props)

  // Switch to 最近 chip.
  const chips = []
  walk(h.tree, n => { if (n.type === 'button' && String(n.props.className || '').includes('sbws-chip-recent')) chips.push(n) })
  assert.equal(chips.length, 1)
  h.click(chips[0])

  // Parent demo and child plugins are both expanded initially in 最近.
  let toggles = walk(h.tree, n => n.type === 'button' && n.props.className === 'sbws-gtoggle')
  assert.equal(toggles.length, 2)
  assert.equal(toggles[0].props['aria-expanded'], true)

  // Order check on demo section: nested child groups come before own session rows.
  const sections = walk(h.tree, n => n.type === 'section' && n.props.className === 'sbws-group')
  const demoChildren = sections[0].props.children.flat(Infinity)
  const childIdx = demoChildren.findIndex(c => String(c?.props?.className || '').includes('sbws-childgroups'))
  const bodyIdx = demoChildren.findIndex(c => String(c?.props?.className || '').includes('sbws-gbody'))
  assert.ok(childIdx !== -1 && bodyIdx !== -1 && childIdx < bodyIdx, `child groups (${childIdx}) must precede session rows (${bodyIdx})`)

  // Click top-level demo toggle to collapse: it must stay collapsed under 最近.
  h.click(toggles[0])
  toggles = walk(h.tree, n => n.type === 'button' && n.props.className === 'sbws-gtoggle')
  assert.equal(toggles.length, 1, 'collapsed top-level directory hides its children')
  assert.equal(toggles[0].props['aria-expanded'], false)
  assert.equal(findByClass(h.tree, 'sbws-gbody').length, 0, 'no session rows visible when top-level directory is collapsed')
})

test('Board 最近 tab: top-level project group collapses and expands on click like 全部', () => {
  const now = Date.now()
  const h = createHarness({ 'dsh.session-board.filter.v1': 'recent' })
  const props = {
    useSessions: () => ({
      ids: ['s1'],
      byId: { s1: { id: 's1', title: '最近会话', updatedAt: now, cwd: '/demo/plugins' } },
      phase: 'ready',
    }),
    useSessionStatus: () => new Map(),
    useWorkspaces: () => ({
      items: [{ workspaceId: 'demo', path: '/demo', title: 'demo', sessionIds: ['s1'] }],
      archivedSessionIds: [], pinnedSessionIds: [],
    }),
    openSession: () => {}, markRead: () => {}, actions: {},
    bridge: { getSnapshot: () => ({ online: true, settings: { takeoverWorkspace: true }, sessions: {} }), subscribe: () => () => {} },
    t: k => k,
  }
  h.mount(h.exp.SessionBoardPanel, props)
  const findGroupToggle = () => walk(h.tree, n => n.type === 'button' && String(n.props.className || '').split(/\s+/).includes('sb-grouptoggle'))
  let groupToggles = findGroupToggle().filter(n => !String(n.props.className).includes('sb-folder-toggle'))
  assert.equal(groupToggles.length, 1)
  assert.equal(groupToggles[0].props['aria-expanded'], true, 'recent group starts expanded')
  assert.equal(findByClass(h.tree, 'sb-groupbody').length, 1)

  h.click(groupToggles[0])
  groupToggles = findGroupToggle().filter(n => !String(n.props.className).includes('sb-folder-toggle'))
  assert.equal(groupToggles[0].props['aria-expanded'], false, 'recent group collapses after click')
  assert.equal(findByClass(h.tree, 'sb-groupbody').length, 0, 'recent group body unmounts when collapsed')
  assert.ok(findByClass(h.tree, 'sb-group').some(n => String(n.props.className).includes('sb-collapsed')))

  h.click(groupToggles[0])
  groupToggles = findGroupToggle().filter(n => !String(n.props.className).includes('sb-folder-toggle'))
  assert.equal(groupToggles[0].props['aria-expanded'], true, 'recent group expands again')
  assert.equal(findByClass(h.tree, 'sb-groupbody').length, 1)
})

test('Sidebar header one-click button collapses all workspaces and expands them again', () => {
  const now = Date.now()
  const initialPrefs = {
    groupBy: 'workspace-tree', orderBy: 'updated',
    groupExpansion: { demo: true, plugins: true },
    sessionOrderByAccount: {}, archivedFilter: 'default',
  }
  const h = createHarness({ 'dsh.workspace.view.v5': JSON.stringify(initialPrefs) })
  const props = {
    wide: true,
    t: k => k,
    bridge: { getSnapshot: () => ({ online: true, settings: null, sessions: {} }), subscribe: () => () => {} },
    ctx: {
      locale: { getLocale: () => ({ id: 'zh-CN' }), bind: () => k => k, subscribe: () => () => {}, getSnapshot: () => ({ revision: 1 }) },
      get: () => undefined,
      slots: { subscribe: () => () => {}, getVersion: () => 1, specDynamic: () => null, entriesOfSlot: () => [], entries: () => [] },
      uiWorkspace: { openSession() {}, startSession() {} },
    },
    useSessions: () => ({
      ids: ['root-s', 'sub-s'],
      byId: {
        'root-s': { id: 'root-s', title: '根目录会话', updatedAt: now, cwd: '/demo' },
        'sub-s': { id: 'sub-s', title: '子目录会话', updatedAt: now, cwd: '/demo/plugins' },
      },
      phase: 'ready',
    }),
    useSessionStatus: () => new Map(),
    useWorkspaces: () => ({
      items: [
        { workspaceId: 'demo', path: '/demo', title: 'demo', sessionIds: ['root-s'] },
        { workspaceId: 'plugins', path: '/demo/plugins', title: 'plugins', sessionIds: ['sub-s'] },
      ],
      archivedSessionIds: [], pinnedSessionIds: [],
    }),
    useSessionAccess: () => true,
    useWorkspaceAccess: () => true,
  }
  h.mount(h.exp.SidebarWorkspaceBrowser, props)
  const findAction = () => findByClass(h.tree, 'sbws-expandallbtn')[0]
  const toggles = () => walk(h.tree, n => n.type === 'button' && n.props.className === 'sbws-gtoggle')

  let action = findAction()
  assert.ok(action, 'header exposes a one-click expand/collapse button')
  assert.equal(action.props['aria-label'], 'sw.collapseAll')
  assert.equal(action.props.disabled, false)
  assert.equal(toggles().length, 2)

  // Partially expanded state still offers "collapse all" first.
  h.click(toggles()[1])
  assert.equal(findAction().props['aria-label'], 'sw.collapseAll')
  h.click(findAction())

  assert.equal(toggles().length, 1, 'collapse-all folds nested workspaces out of view')
  assert.equal(toggles()[0].props['aria-expanded'], false)
  assert.equal(findByClass(h.tree, 'sbws-gbody').length, 0)
  action = findAction()
  assert.equal(action.props['aria-label'], 'sw.expandAll')

  const savedCollapsed = JSON.parse(h.storage.get('dsh.workspace.view.v5'))
  assert.equal(savedCollapsed.groupExpansion.demo, false)
  assert.equal(savedCollapsed.groupExpansion.plugins, false)

  h.click(action)
  assert.equal(toggles().length, 2)
  assert.ok(toggles().every(n => n.props['aria-expanded'] === true))
  assert.equal(findAction().props['aria-label'], 'sw.collapseAll')
  const savedExpanded = JSON.parse(h.storage.get('dsh.workspace.view.v5'))
  assert.equal(savedExpanded.groupExpansion.demo, true)
  assert.equal(savedExpanded.groupExpansion.plugins, true)
})

test('buildBoard groups by registered Workspace sessionIds, skips unregistered intermediate folders, and keeps Host workspace order', () => {
  const now = Date.now()
  const prefs = { groupBy: 'workspace-tree', orderBy: 'updated', groupExpansion: { a: true, b: true }, sessionOrderByAccount: {}, archivedFilter: 'default' }
  const h = createHarness({ 'dsh.workspace.view.v5': JSON.stringify(prefs) })
  const t = k => k
  const list = {
    ids: ['needs-old', 'idle-new', 'idle-sub', 'proj-b-old'],
    byId: {
      'needs-old': { id: 'needs-old', title: '待审批但较早', cwd: '/p/a', updatedAt: now - 30_000 },
      'idle-new': { id: 'idle-new', title: '刚活跃的空闲会话', cwd: '/p/a', updatedAt: now - 5_000 },
      'idle-sub': { id: 'idle-sub', title: '子目录较新会话', cwd: '/p/a/sub', updatedAt: now - 10_000 },
      'proj-b-old': { id: 'proj-b-old', title: '另一项目', cwd: '/q/b', updatedAt: now - 20_000 },
    },
  }
  const statuses = new Map([['needs-old', { pendingInteraction: { kind: 'approval' } }]])
  const workspaces = {
    archivedSessionIds: [],
    pinnedSessionIds: [],
    items: [
      { workspaceId: 'b', path: '/q/b', title: 'b', sessionIds: ['proj-b-old'] },
      { workspaceId: 'a', path: '/p/a', title: 'a', sessionIds: ['needs-old', 'idle-new'] },
      // Registered child workspace under an unregistered intermediate folder `plugins`:
      { workspaceId: 'child', path: '/p/a/plugins/child', title: 'child', sessionIds: ['idle-sub'] },
    ],
  }
  const board = h.exp.buildBoard(list, statuses, workspaces, t, 'all', now, {}, 6, prefs)
  const idsOf = arr => Array.from(arr, x => x)
  assert.deepEqual(idsOf(board.rows.map(r => r.id)), ['idle-new', 'idle-sub', 'proj-b-old', 'needs-old'])
  // Project order follows Host workspace order (b before a), not recency.
  assert.deepEqual(idsOf(board.groups.map(g => g.key)), ['b', 'a'])
  const rootA = board.groups.find(g => g.key === 'a')
  assert.deepEqual(idsOf(rootA.items.map(r => r.id)), ['idle-new', 'needs-old'])
  assert.deepEqual(idsOf(rootA.children.map(g => g.key)), ['child'])
  assert.deepEqual(idsOf(rootA.children[0].items.map(r => r.id)), ['idle-sub'])
  // When the sidebar is in `workspace` mode, the board follows flat workspace groups too.
  const flatPrefs = { ...prefs, groupBy: 'workspace' }
  const flatBoard = h.exp.buildBoard(list, statuses, workspaces, t, 'all', now, {}, 6, flatPrefs)
  assert.equal(flatBoard.groups.length, 3)
  assert.ok(flatBoard.groups.every(g => (g.children ?? []).length === 0))
})
