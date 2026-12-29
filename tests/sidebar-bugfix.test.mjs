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
 * Minimal hook runtime + virtual DOM tree + document click bubbling simulator
 * for testing SidebarWorkspaceBrowser interactions without a browser.
 */
function createBrowserHarness() {
  const docListeners = new Map()
  const documentMock = {
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn)
    },
    querySelector: () => null,
  }

  const instances = new Map()
  const typeIds = new WeakMap()
  let nextTypeId = 1
  function getTypeId(fn) {
    if (!typeIds.has(fn)) typeIds.set(fn, nextTypeId++)
    return typeIds.get(fn)
  }
  const effectQueue = []
  let currentInst = null

  function scheduleEffect(fn, deps) {
    const inst = currentInst
    const i = inst.idx++
    const prev = inst.hooks[i]
    const changed = !prev || deps === undefined || !prev.deps || deps.length !== prev.deps.length
      || deps.some((d, k) => !Object.is(d, prev.deps[k]))
    if (changed) {
      effectQueue.push(() => {
        prev?.cleanup?.()
        const cleanup = fn()
        inst.hooks[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
      })
    }
  }

  const ReactMock = {
    createElement: (type, props, ...children) => ({
      __vnode: true, type,
      props: { ...(props || {}), children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) },
    }),
    Component: class {}, Fragment: 'Fragment',
    useState(init) {
      const inst = currentInst
      const i = inst.idx++
      if (!(i in inst.hooks)) inst.hooks[i] = { value: typeof init === 'function' ? init() : init }
      const setState = (next) => {
        const h = inst.hooks[i]
        const nextVal = typeof next === 'function' ? next(h.value) : next
        if (!Object.is(nextVal, h.value)) { h.value = nextVal; inst.dirty = true }
      }
      return [inst.hooks[i].value, setState]
    },
    useRef(init) {
      const inst = currentInst
      const i = inst.idx++
      if (!(i in inst.hooks)) inst.hooks[i] = { current: init }
      return inst.hooks[i]
    },
    useMemo(fn) { currentInst.idx++; return fn() },
    useCallback(fn) { currentInst.idx++; return fn },
    useEffect(fn, deps) { scheduleEffect(fn, deps) },
    useId() { currentInst.idx++; return 'id-test' },
    useSyncExternalStore(sub, get) { currentInst.idx++; return get() },
  }

  // Icon components render as marker nodes <svg data-icon-name="...">
  const primitivesTarget = {
    Tooltip: ({ children }) => children,
    HoverCard: ({ children }) => children,
    HoverCardGroup: ({ children }) => children,
    Modal: () => null, Button: 'button', Menu: () => null, Toast: () => null,
    StateDot: 'span', MarqueeText: ({ children }) => children,
    useHoverMarquee: () => ({ onPointerEnter() {}, onPointerLeave() {} }),
    relativeTime: () => 'now', writeClipboard: () => Promise.resolve(),
  }
  const primitives = new Proxy(primitivesTarget, {
    get(t, prop) {
      if (prop in t) return t[prop]
      if (typeof prop === 'string' && prop.startsWith('Icon')) {
        const fn = () => ({ __iconName: prop })
        t[prop] = fn
        return fn
      }
      return undefined
    },
  })

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    Date, JSON, Math, Number, String, Boolean, Object, Array, Map, Set, Promise, Error, RegExp, Intl, WeakMap, AbortController,
    CSS: { escape: s => String(s) },
    window: {
      __ModuleLoader__: { load(spec) { sandbox.__factory = spec.factory } },
      setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {},
    },
    document: documentMock,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: async () => ({ ok: true, json: async () => ({ settings: { takeoverWorkspace: true }, sessions: {} }) }),
  }
  sandbox.globalThis = sandbox
  const code = CLIENT_CODE.replace(ANCHOR, `    globalThis.__exports = { SidebarWorkspaceBrowser, SwWorkspaceGroup, deriveSwGroups };\n${ANCHOR}`)
  vm.runInNewContext(code, sandbox)
  sandbox.__factory((name) => {
    if (name === 'react') return ReactMock
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
    return {}
  })
  const exportsRef = sandbox.__exports

  function makeHostNode(tag, props, children) {
    const flatKids = children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false)
    const node = { tag, props, children: flatKids, parent: null }
    for (const c of flatKids) if (c && typeof c === 'object') c.parent = node
    return node
  }

  function renderVNode(vnode, pathKey) {
    if (vnode === null || vnode === undefined || typeof vnode === 'boolean') return null
    if (typeof vnode !== 'object') return vnode
    if (Array.isArray(vnode)) return vnode.map((v, i) => renderVNode(v, `${pathKey}.${i}`)).filter(v => v !== null)
    if (vnode.__iconName) return makeHostNode('svg', { 'data-icon-name': vnode.__iconName }, [])
    if (!vnode.__vnode) return null
    const { type, props } = vnode
    if (typeof type === 'function') {
      const key = `${pathKey}:t${getTypeId(type)}`
      let inst = instances.get(key)
      if (!inst) { inst = { hooks: [], idx: 0, dirty: false }; instances.set(key, inst) }
      inst.idx = 0
      currentInst = inst
      let out
      try { out = type(props) } finally { currentInst = null }
      return renderVNode(out, `${key}.out`)
    }
    const kids = (props.children || []).map((c, i) => renderVNode(c, `${pathKey}.${type}.${i}`)).filter(c => c !== null)
    return makeHostNode(type, props, kids)
  }

  function flush() {
    let guard = 0
    do {
      effectQueue.splice(0).forEach(fn => fn())
      for (const inst of instances.values()) inst.dirty = false
      renderTree()
    } while (guard++ < 20 && effectQueue.length > 0)
  }

  let currentTree = null
  let lastProps = null
  function renderTree(props) {
    if (props) lastProps = props
    instances.forEach(inst => { inst.dirty = false })
    currentTree = renderVNode({ __vnode: true, type: exportsRef.SidebarWorkspaceBrowser, props: lastProps }, 'root')
  }

  function mountBrowser(props) {
    renderTree(props)
    flush()
  }

  function findAll(node, pred, acc = []) {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    for (const c of node.children || []) findAll(c, pred, acc)
    return acc
  }

  // Simulate a real browser click: target's onClick bubbles to document listeners AFTER React re-renders.
  function clickNode(target) {
    target.props.onClick?.({ target, preventDefault() {}, stopPropagation() {} })
    // React flushes discrete click updates + passive effects synchronously at the root
    // container BEFORE the native click event continues bubbling up to `document`.
    renderTree()
    flush()
    for (const fn of [...(docListeners.get('click') || [])]) fn({ target })
    flush()
  }

  function findByAriaLabel(label) {
    return findAll(currentTree, n => n.tag === 'button' && n.props?.['aria-label'] === label)
  }
  function findInputs() {
    return findAll(currentTree, n => n.tag === 'input')
  }

  return {
    exportsRef, mountBrowser, renderTree, flush, clickNode, findByAriaLabel, findInputs,
    docClickListeners: () => [...(docListeners.get('click') || [])],
    get tree() { return currentTree },
  }
}

function makeBrowserProps(overrides = {}) {
  const sessionsList = {
    ids: ['s1', 's2'], byId: {
      s1: { id: 's1', title: 'golang learn channel', displayTitle: 'golang learn channel', cwd: '/home/golang-learn', updatedAt: 2000, origin: 'user', blank: false },
      s2: { id: 's2', title: 'orphan session', displayTitle: 'orphan session', cwd: '/tmp/orphan', updatedAt: 1000, origin: 'user', blank: false },
    }, phase: 'ready',
  }
  const workspaces = [{ workspaceId: 'w1', path: '/home/golang-learn', title: 'golang-learn', sessionIds: ['s1'] }]
  const bridgeState = { settings: { takeoverWorkspace: true }, sessions: {} }
  const bridge = { getSnapshot: () => bridgeState, subscribe: () => () => {}, saveSettings: async () => ({ ok: true }) }
  const ctx = {
    get: (name) => (name === 'sessions' ? {
      searchStream: async function* () { yield { type: 'done', hasMore: false, available: true, complete: true } },
    } : undefined),
    locale: { getLocale: () => ({ id: 'zh-CN' }) },
    slots: { entriesOfSlot: () => [], subscribe: () => () => {}, entries: () => [], specDynamic: () => null },
    uiWorkspace: { openSession() {}, startSession() {}, archiveAllSessions: async () => [] },
  }
  return {
    wide: true, expandSidebar() {}, bridge, ctx, t: k => k,
    useSectionScroller: () => ({ bindScrollerRef() {} }),
    useSessions: sel => sel(sessionsList),
    useSessionStatus: sel => sel(new Map()),
    useWorkspaces: sel => sel({ items: workspaces, archivedSessionIds: [], pinnedSessionIds: [] }),
    usePanelInfo: sel => sel({ activePanelId: null }),
    useSessionAccess: () => true, useWorkspaceAccess: () => true,
    ...overrides,
  }
}

test('Clicking the header search button expands and keeps search open (same-click bubble must not close it)', () => {
  const h = createBrowserHarness()
  h.mountBrowser(makeBrowserProps())
  const searchBtns = h.findByAriaLabel('sw.search.sessions')
  assert.equal(searchBtns.length, 1, 'header search button is rendered')
  assert.equal(h.findInputs().length, 0, 'search input closed initially')

  h.clickNode(searchBtns[0])
  assert.equal(h.findInputs().length, 1, 'search input stays open after clicking the search icon button')
})

test('Outside click closes empty expanded search after search was opened', async () => {
  const h = createBrowserHarness()
  h.mountBrowser(makeBrowserProps())
  await new Promise(r => setTimeout(r, 10))
  const searchBtn = h.findByAriaLabel('sw.search.sessions')[0]
  h.clickNode(searchBtn)
  await new Promise(r => setTimeout(r, 10))
  assert.equal(h.findInputs().length, 1, 'search stays open after click event cycle finishes')

  // Click an external node not inside searchRootRef
  const outsideNode = { tag: 'button', props: {}, children: [], parent: null, isConnected: true }
  for (const fn of h.docClickListeners()) fn({ target: outsideNode })
  h.flush()
  assert.equal(h.findInputs().length, 0, 'subsequent outside click still dismisses empty search')
})

test('Ungrouped group and flat view render without IconQueueOutlineRegular ReferenceError', () => {
  const h = createBrowserHarness()
  const props = makeBrowserProps({
    // Simulate post-deletion: w1 no longer exists, s2 is stray (ungrouped), s1 also ungrouped if workspace list empty
    useWorkspaces: sel => sel({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }),
  })
  assert.doesNotThrow(() => h.mountBrowser(props), 'ungrouped groups must render without throwing')

  // Switch to flat mode: prefs from localStorage / native store
  const h2 = createBrowserHarness()
  const props2 = makeBrowserProps()
  // Simulate flat groupBy through nativeView slot store
  const flatStore = { getSnapshot: () => ({ groupBy: 'flat', orderBy: 'updated', archivedFilter: 'default', groupExpansion: {} }), subscribe: () => () => {}, actions: {} }
  props2.ctx.slots.entries = () => [{ options: { priority: 0 }, store: { create: () => flatStore } }]
  assert.doesNotThrow(() => h2.mountBrowser(props2), 'flat groupBy renders without throwing')
})

test('Client inject keys use DSH 0.4 colon syntax and content search consumes searchStream frames', async () => {
  const injectMatch = CLIENT_CODE.match(/const inject = \[([^\]]+)\]/)
  assert.ok(injectMatch)
  assert.ok(injectMatch[1].includes("'uiSession:sessionStatus'"), 'uiSession:sessionStatus uses colon key')
  assert.ok(!injectMatch[1].includes("'uiSession.sessionStatus'"), 'legacy dotted key removed')

  const h = createBrowserHarness()
  let receivedRequest = null
  const props = makeBrowserProps()
  props.ctx.get = (name) => (name === 'sessions' ? {
    searchStream(request, signal) {
      receivedRequest = request
      assert.ok(signal)
      return (async function* () {
        yield { type: 'matches', items: [{ sessionId: 's2', snippet: 'needle hit' }] }
        yield { type: 'done', hasMore: false, available: true, complete: true }
      })()
    },
  } : undefined)
  h.mountBrowser(props)
  h.clickNode(h.findByAriaLabel('sw.search.sessions')[0])
  const input = h.findInputs()[0]
  assert.ok(input, 'search input mounted')
  const onChange = input.props.onChange || input.props.onInput
  assert.ok(onChange, 'search input has change handler')
  onChange({ target: { value: 'needle' } })
  h.renderTree()
  h.flush()
  await new Promise(r => setTimeout(r, 350))
  h.renderTree()
  h.flush()
  assert.equal(receivedRequest?.query, 'needle')
  assert.equal(receivedRequest?.archived, 'include')
})
