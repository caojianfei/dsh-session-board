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
    Symbol,
    localStorage,
    CSS: { escape: s => String(s) },
    window: { __ModuleLoader__: { load(spec) { sandbox.__factory = spec.factory } }, addEventListener: noop, removeEventListener: noop, setTimeout },
    document: { addEventListener: noop, removeEventListener: noop, querySelector: () => null },
    fetch: async () => ({ ok: true, json: async () => ({ settings: { takeoverWorkspace: true }, sessions: {} }) }),
  }
  sandbox.globalThis = sandbox
  const code = CLIENT_CODE.replace(ANCHOR, `    globalThis.__exports = { SessionBoardPanel, SidebarWorkspaceBrowser, deriveSwGroups, buildBoard, computeWorkspaceReorderAnchor, computeGroupParentMap };\n${ANCHOR}`)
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

function sampleWorkspaceTree() {
  const list = {
    ids: ['s-demo', 's-board', 's-qa'],
    byId: {
      's-demo': { id: 's-demo', title: 'demo会话', cwd: 'C:/demo', updatedAt: 100 },
      's-board': { id: 's-board', title: '看板会话', cwd: 'C:/demo/plugins/session-board', updatedAt: 200 },
      's-qa': { id: 's-qa', title: 'qa会话', cwd: 'C:/demo/qa', updatedAt: 150 },
    },
  }
  // Host workspace order: demo, qa, session-board (note: unregistered `plugins` between demo & session-board).
  const workspaces = {
    archivedSessionIds: [], pinnedSessionIds: [],
    items: [
      { workspaceId: 'ws-demo', path: 'C:/demo', title: 'demo', sessionIds: ['s-demo'] },
      { workspaceId: 'ws-qa', path: 'C:/demo/qa', title: 'qa', sessionIds: ['s-qa'] },
      { workspaceId: 'ws-board', path: 'C:/demo/plugins/session-board', title: 'session-board', sessionIds: ['s-board'] },
    ],
  }
  return { list, workspaces }
}

test('1. Board main panel matches native workspace tree: sessionIds ownership, skips unregistered intermediate folders, Host order', () => {
  const prefs = { groupBy: 'workspace-tree', orderBy: 'updated', groupExpansion: {}, sessionOrderByAccount: {}, archivedFilter: 'default' }
  const h = createHarness({ 'dsh.workspace.view.v5': JSON.stringify(prefs) })
  const { list, workspaces } = sampleWorkspaceTree()
  const board = h.exp.buildBoard(list, new Map(), workspaces, k => k, 'all', 1000, {}, 6, prefs)
  // demo contains ws-qa and ws-board as nested children (both nearest registered ancestor = demo),
  // NOT recency-sorted projects, and session-board's session is NOT inside demo's own rows.
  assert.equal(board.groups.length, 1)
  const root = board.groups[0]
  assert.equal(root.key, 'ws-demo')
  assert.deepEqual(Array.from(root.items, r => r.id), ['s-demo'])
  assert.deepEqual(Array.from(root.children, c => c.key), ['ws-qa', 'ws-board'])

  // deriveSwGroups with identical prefs produces the exact same tree topology.
  const sidebar = h.exp.deriveSwGroups({
    list, workspaces: workspaces.items, archivedSessionIds: [], pinnedSessionIds: [], statuses: new Map(), prefs,
  })
  assert.deepEqual(
    Array.from(sidebar.groups, g => [g.key, Array.from(g.nestedChildren, c => c.key)]),
    [['ws-demo', ['ws-qa', 'ws-board']]],
  )
})

test('2. Board main panel renders nested workspace groups with new-session button on EVERY level and calls startSession(wsId)', () => {
  const prefs = { groupBy: 'workspace-tree', orderBy: 'updated', groupExpansion: { 'ws-demo': true, 'ws-qa': true, 'ws-board': true }, sessionOrderByAccount: {}, archivedFilter: 'default' }
  const h = createHarness({ 'dsh.workspace.view.v5': JSON.stringify(prefs), 'dsh.session-board.filter.v1': 'all' })
  const { list, workspaces } = sampleWorkspaceTree()
  const started = []
  const props = {
    useSessions: () => ({ ...list, phase: 'ready' }),
    useSessionStatus: () => new Map(),
    useWorkspaces: () => workspaces,
    openSession: () => {}, markRead: () => {}, actions: {},
    bridge: { getSnapshot: () => ({ online: true, settings: { takeoverWorkspace: false }, sessions: {} }), subscribe: () => () => {} },
    ctx: {
      uiWorkspace: { startSession: (wsId) => started.push(wsId), openSession: () => {} },
      get: (key) => (key === 'workspaces' ? { create: async () => ({ workspaceId: 'x' }) } : undefined),
      locale: { getLocale: () => ({ id: 'zh-CN' }) },
    },
    t: k => k,
    useWorkspaceAccess: () => true,
  }
  h.mount(h.exp.SessionBoardPanel, props)
  const newBtns = walk(h.tree, n => n.props?.['data-board-ws-new'] !== undefined)
  const targets = Array.from(newBtns, b => b.props['data-board-ws-new']).sort()
  assert.deepEqual(targets, ['ws-board', 'ws-demo', 'ws-qa'], 'nested level-2 workspaces also get a new-session button')

  // Click the nested `session-board` (level 2 under demo) new-session button.
  const nestedBtn = newBtns.find(b => b.props['data-board-ws-new'] === 'ws-board')
  h.click(nestedBtn)
  assert.deepEqual(started, ['ws-board'])
})

test('3. computeWorkspaceReorderAnchor allows sibling reorder in tree mode, blocks cross-parent and self moves', () => {
  const h = createHarness()
  const { workspaces } = sampleWorkspaceTree()
  const parentMap = h.exp.computeGroupParentMap(workspaces.items, true)
  // ws-board's parent is ws-demo (skipping unregistered plugins); ws-qa's parent is also ws-demo.
  assert.equal(parentMap.get('ws-board'), 'ws-demo')
  assert.equal(parentMap.get('ws-qa'), 'ws-demo')
  // Move last sibling after itself -> NOOP symbol.
  assert.equal(typeof h.exp.computeWorkspaceReorderAnchor(workspaces.items, parentMap, 'ws-board', 'ws-board', true), 'symbol')
  // Move last sibling immediately after previous sibling (same position) -> NOOP symbol.
  assert.equal(typeof h.exp.computeWorkspaceReorderAnchor(workspaces.items, parentMap, 'ws-board', 'ws-qa', true), 'symbol')
  // Move first sibling (ws-qa) after last sibling (ws-board) -> anchor undefined (end of list).
  assert.equal(h.exp.computeWorkspaceReorderAnchor(workspaces.items, parentMap, 'ws-qa', 'ws-board', true), undefined)
  // Move last sibling before first sibling -> anchor 'ws-qa'.
  assert.equal(h.exp.computeWorkspaceReorderAnchor(workspaces.items, parentMap, 'ws-board', 'ws-qa', false), 'ws-qa')
  // Cross-parent move is a NOOP symbol (typeof !== string).
  const cross = h.exp.computeWorkspaceReorderAnchor(
    [{ workspaceId: 'top1' }, { workspaceId: 'child1', path: 'C:/demo' }], new Map([['top1', undefined], ['child1', 'top1']]), 'top1', 'child1', false)
  assert.equal(typeof cross, 'symbol')
})

function h_parentMap(items, nest) {
  // computeGroupParentMap not needed from closure; use exp function through buildBoard's exported helper
  const h = createHarness()
  return h.exp.computeGroupParentMap(items, nest)
}

test('4. Sidebar workspace reorder works in workspace-tree mode via workspaces.insertBefore among siblings only', () => {
  const prefs = { groupBy: 'workspace-tree', orderBy: 'updated', groupExpansion: { 'ws-demo': true }, sessionOrderByAccount: {}, archivedFilter: 'default' }
  const h = createHarness({ 'dsh.workspace.view.v5': JSON.stringify(prefs) })
  const { list, workspaces } = sampleWorkspaceTree()
  const calls = []
  let headers = null
  h.mount(h.exp.SidebarWorkspaceBrowser, {
    wide: true,
    t: k => k,
    bridge: { getSnapshot: () => ({ online: true, settings: null, sessions: {} }), subscribe: () => () => {} },
    ctx: {
      locale: { getLocale: () => ({ id: 'zh-CN' }), bind: () => k => k, subscribe: () => () => {}, getSnapshot: () => ({ revision: 1 }) },
      get: (key) => key === 'workspaces' ? {
        insertBefore: (id, before) => { calls.push([id, before]); return Promise.resolve({}) },
      } : undefined,
      slots: { subscribe: () => () => {}, getVersion: () => 1, specDynamic: () => null, entriesOfSlot: () => [], entries: () => [] },
      uiWorkspace: { openSession() {}, startSession() {} },
    },
    useSessions: () => ({ ...list, phase: 'ready' }),
    useSessionStatus: () => new Map(),
    useWorkspaces: () => workspaces,
    useSessionAccess: () => true,
    useWorkspaceAccess: () => true,
  })
  const toggles = walk(h.tree, n => n.type === 'button' && n.props.className === 'sbws-gtoggle')
  assert.ok(toggles.every(t => t.props.draggable === true), 'all real workspace headers draggable in workspace-tree mode')

  // Simulate drop of ws-qa onto ws-board (both children of ws-demo).
  const groups = walk(h.tree, n => n.type === 'section' && n.props.className === 'sbws-group')
  const boardGroup = groups.find(g => g.props['aria-label'] === 'session-board')
  const headerDiv = walk(boardGroup, n => n.type === 'div' && typeof n.props.onDrop === 'function')[0]
  const dt = {
    types: ['application/x-dsh-workspace'],
    getData: (m) => (m === 'application/x-dsh-workspace' ? 'ws-qa' : ''),
    setData: () => {},
  }
  const target = { currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 32 }), style: {} }, dataTransfer: dt, clientY: 28, preventDefault() {}, stopPropagation() {} }
  headerDiv.props.onDragOver(target)
  headerDiv.props.onDrop(target)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'ws-qa')
  assert.equal(calls[0][1], undefined, 'moving ws-qa after last sibling ws-board anchors before undefined (end)')
})

test('5. Board 最近/状态筛选只保留有匹配会话的工作区，与左侧接管栏完全一致', () => {
  const now = Date.now()
  const prefs = { groupBy: 'workspace', orderBy: 'updated', groupExpansion: {}, sessionOrderByAccount: {}, archivedFilter: 'default' }
  const h = createHarness({ 'dsh.workspace.view.v5': JSON.stringify(prefs) })
  const names = ['qujiang-hrms', 'ltci', 'demo', 'github-rank', 'deploy-guide', 'documents', 'dsh-providers-hub', 'English', 'video-skills', 'golang-learn']
  const items = names.map((name, i) => ({ workspaceId: 'ws-' + name, path: 'C:/' + name, title: name, sessionIds: ['s-' + i] }))
  const byId = {}
  items.forEach((ws, i) => {
    // Only ltci (index 1) and demo (index 2) have Sessions active in the last 6h.
    byId[ws.sessionIds[0]] = { id: ws.sessionIds[0], title: names[i] + ' 会话', cwd: ws.path, updatedAt: i === 1 || i === 2 ? now - 10_000 : now - 48 * 3_600_000 }
  })
  const list = { ids: items.map(w => w.sessionIds[0]), byId }
  const workspaces = { archivedSessionIds: [], pinnedSessionIds: [], items }

  const boardRecent = h.exp.buildBoard(list, new Map(), workspaces, k => k, 'recent', now, {}, 6, prefs)
  const swRecent = h.exp.deriveSwGroups({ list, workspaces: items, archivedSessionIds: [], pinnedSessionIds: [], statuses: new Map(), prefs, filter: 'recent', now, recentHours: 6 })
  assert.deepEqual(Array.from(boardRecent.groups, g => g.label), ['ltci', 'demo'])
  assert.deepEqual(Array.from(boardRecent.groups, g => g.key), Array.from(swRecent.groups, g => g.key))
  assert.equal(boardRecent.groups.reduce((acc, g) => acc + g.rows.length, 0), 2)

  // Tree mode: parent with no direct matches stays iff a child matches; empty parents drop.
  const treePrefs = { ...prefs, groupBy: 'workspace-tree', groupExpansion: { 'ws-demo': false } }
  const treeItems = [
    { workspaceId: 'ws-demo', path: 'C:/demo', title: 'demo', sessionIds: ['s-old-demo'] },
    { workspaceId: 'ws-child', path: 'C:/demo/sub', title: 'sub', sessionIds: ['s-new-child'] },
    { workspaceId: 'ws-empty', path: 'C:/empty', title: 'empty', sessionIds: ['s-old-empty'] },
  ]
  const treeList = {
    ids: ['s-old-demo', 's-new-child', 's-old-empty'],
    byId: {
      's-old-demo': { id: 's-old-demo', title: 'old demo', cwd: 'C:/demo', updatedAt: now - 48 * 3_600_000 },
      's-new-child': { id: 's-new-child', title: 'new child', cwd: 'C:/demo/sub', updatedAt: now - 5_000 },
      's-old-empty': { id: 's-old-empty', title: 'old empty', cwd: 'C:/empty', updatedAt: now - 48 * 3_600_000 },
    },
  }
  const treeBoard = h.exp.buildBoard(treeList, new Map(), { archivedSessionIds: [], pinnedSessionIds: [], items: treeItems }, k => k, 'recent', now, {}, 6, treePrefs)
  assert.deepEqual(Array.from(treeBoard.groups, g => g.key), ['ws-demo'])
  assert.deepEqual(Array.from(treeBoard.groups[0].children, c => c.key), ['ws-child'])
  assert.equal(treeBoard.groups[0].rows.length, 0)
})
