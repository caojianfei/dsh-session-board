import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_CODE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const ANCHOR = '    /** Required client services: slots, copy, the Session status table, and Session opening. */'

/**
 * Strict hook runtime: like React's dispatcher, it records the hook kind at every
 * hook slot and throws when a re-render changes the sequence or count of hooks.
 */
function createStrictHarness() {
  const instances = new Map()
  const typeIds = new WeakMap()
  let nextTypeId = 1
  let currentInst = null
  const noop = () => {}

  function nextHook(kind) {
    assert.ok(currentInst, `hook ${kind} called outside a component render`)
    const i = currentInst.idx++
    const seen = currentInst.hookKinds[i]
    if (seen !== undefined && seen !== kind) {
      throw new Error(`Hook order changed at index ${i}: expected ${seen}, got ${kind}`)
    }
    currentInst.hookKinds[i] = kind
    return i
  }

  const ReactMock = {
    createElement: (type, props, ...children) => ({
      __vnode: true, type,
      props: { ...(props || {}), children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) },
    }),
    Component: class {}, Fragment: 'Fragment',
    useState(init) {
      const i = nextHook('useState')
      if (!(i in currentInst.hooks)) currentInst.hooks[i] = { v: typeof init === 'function' ? init() : init }
      const h = currentInst.hooks[i]
      return [h.v, (nv) => { h.v = typeof nv === 'function' ? nv(h.v) : nv }]
    },
    useRef(init) {
      const i = nextHook('useRef')
      if (!(i in currentInst.hooks)) currentInst.hooks[i] = { current: init }
      return currentInst.hooks[i]
    },
    useMemo(fn) { nextHook('useMemo'); return fn() },
    useCallback(fn) { nextHook('useCallback'); return fn },
    useEffect() { nextHook('useEffect') },
    useId() { nextHook('useId'); return 'id-test' },
    useSyncExternalStore(_sub, get) { nextHook('useSyncExternalStore'); return get() },
  }

  const primitives = new Proxy({}, {
    get(_, name) {
      if (name === 'Tooltip' || name === 'HoverCard' || name === 'HoverCardGroup') {
        return ({ children, anchor }) => children ?? anchor ?? null
      }
      if (name === 'Modal' || name === 'Menu' || name === 'Toast') return () => null
      if (name === 'MarqueeText') return ({ children }) => children
      if (name === 'useHoverMarquee') return () => ({ onPointerEnter: noop, onPointerLeave: noop })
      if (typeof name === 'string' && name.startsWith('Icon')) return () => null
      return 'span'
    },
  })

  const sandbox = {
    console: { log: noop, warn: noop, error: noop },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop,
    Date, JSON, Math, Number, String, Boolean, Object, Array, Map, Set, Promise, Error, RegExp, Intl, WeakMap,
    CSS: { escape: s => String(s) },
    window: { __ModuleLoader__: { load(spec) { sandbox.__factory = spec.factory } }, addEventListener: noop, removeEventListener: noop, setTimeout },
    document: { addEventListener: noop, removeEventListener: noop, querySelector: () => null },
    localStorage: { getItem: () => null, setItem: noop },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  }
  sandbox.globalThis = sandbox
  const code = CLIENT_CODE.replace(ANCHOR, `    globalThis.__exports = { SwWorkspaceGroup, SwRowContent };\n${ANCHOR}`)
  vm.runInNewContext(code, sandbox)
  sandbox.__factory((name) => (name === 'react' ? ReactMock : primitives))

  function getTypeId(fn) {
    if (!typeIds.has(fn)) typeIds.set(fn, nextTypeId++)
    return typeIds.get(fn)
  }

  function renderVNode(vnode, pathKey) {
    if (vnode === null || vnode === undefined || typeof vnode !== 'object') return vnode ?? null
    if (Array.isArray(vnode)) return vnode.map((v, i) => renderVNode(v, `${pathKey}.${i}`))
    const { type, props } = vnode
    if (typeof type === 'function') {
      const key = `${pathKey}:t${getTypeId(type)}`
      let inst = instances.get(key)
      if (!inst) { inst = { hooks: [], hookKinds: [], idx: 0 }; instances.set(key, inst) }
      inst.idx = 0
      const prev = currentInst
      currentInst = inst
      let out
      try { out = type(props) } finally { currentInst = prev }
      if (inst.idx !== inst.hookKinds.length) {
        throw new Error(`Rendered fewer hooks than expected: ${inst.idx} vs ${inst.hookKinds.length}`)
      }
      return renderVNode(out, `${key}.out`)
    }
    return { type, props }
  }

  return { exportsRef: sandbox.__exports, renderVNode }
}

function makeSummary(id, overrides = {}) {
  return { id, title: `Title ${id}`, cwd: '/work/a', updatedAt: Date.now(), ...overrides }
}

test('SwRowContent keeps hook order stable when row.canReorder, blank, and archived change', () => {
  const { exportsRef, renderVNode } = createStrictHarness()
  const noop = () => {}
  const ctx = {
    locale: { subscribe: () => noop, getSnapshot: () => ({ revision: 1 }) },
    slots: { subscribe: noop, getVersion: () => 1, specDynamic: () => null, entriesOfSlot: () => [] },
  }
  const baseProps = {
    t: k => k, now: Date.now(), home: undefined, ctx,
    hostProps: { renderFactorySlot: () => null, useContextMenu: () => ({ getTriggerProps: () => ({}) }) },
    useContextMenu: () => ({ getTriggerProps: () => ({}) }),
    actions: { open: noop, unarchive: noop, archivedOpenNotice: noop, requestRename: noop, setDragSession: noop, clearDropIndicator: noop, setDropIndicator: noop, dropSessionOnRow: noop },
  }

  const variants = [
    { blank: false, archived: false, canReorder: true },
    { blank: false, archived: false, canReorder: false },
    { blank: true, archived: false, canReorder: false },
    { blank: false, archived: true, canReorder: false },
    { blank: false, archived: false, canReorder: true },
  ]
  for (let round = 0; round < 2; round++) {
    for (const v of variants) {
      const row = { id: 's1', title: 'Session 1', state: 'idle', updatedAt: Date.now(), groupKey: 'w1', pinned: false, ...v }
      renderVNode({ __vnode: true, type: exportsRef.SwRowContent, props: { ...baseProps, row, useSessionAccess: () => true } }, 'root')
      // Also exercise fallback mode where host does not inject useSessionAccess.
      renderVNode({ __vnode: true, type: exportsRef.SwRowContent, props: { ...baseProps, row } }, 'fallback')
    }
  }
})

test('SwWorkspaceGroup keeps hook order stable across groupBy toggles and workspaceId presence', () => {
  const { exportsRef, renderVNode } = createStrictHarness()
  const noop = () => {}
  const ctx = {
    locale: { bind: () => k => k, getLocale: () => ({ id: 'zh-CN' }), subscribe: () => noop, getSnapshot: () => ({ revision: 1 }) },
    get: () => undefined,
    slots: { subscribe: noop, getVersion: () => 1, specDynamic: () => null, entriesOfSlot: () => [] },
  }
  const propsBase = {
    depth: 0, t: k => k, ctx, now: Date.now(), home: undefined,
    hostProps: { renderFactorySlot: () => null, useContextMenu: () => ({ getTriggerProps: () => ({}) }) },
    actions: { open: noop, startSession: noop, setDropIndicator: noop, clearDropIndicator: noop, setDragSession: noop, setDragWorkspace: noop, notify: noop, unarchive: noop, archivedOpenNotice: noop },
    useSessionAccess: () => true, useWorkspaceAccess: () => true,
    dropIndicator: null, dragSession: null,
    onToggleExpand: noop, onShowMore: noop, onShowLess: noop,
  }
  const groupFor = (workspaceId, key) => ({
    key, label: key, workspaceId, path: '/work/a', expanded: false,
    containsCurrent: false, subtreeContainsCurrent: false, nestedChildren: [],
    rows: [], hiddenCount: 0, filteredCount: 0,
  })

  const states = [
    { group: groupFor(undefined, 'ungrouped'), groupBy: 'workspace' },
    { group: groupFor('w1', 'w1'), groupBy: 'workspace' },
    { group: groupFor('w1', 'w1'), groupBy: 'flat' },
    { group: groupFor(undefined, 'flat'), groupBy: 'flat' },
    { group: groupFor('w2', 'w2'), groupBy: 'date' },
    { group: groupFor('w1', 'w1'), groupBy: 'workspace' },
  ]
  for (let round = 0; round < 2; round++) {
    for (const s of states) {
      renderVNode({
        __vnode: true, type: exportsRef.SwWorkspaceGroup,
        props: { ...propsBase, group: s.group, prefs: { groupBy: s.groupBy } },
      }, 'root')
    }
  }
})
