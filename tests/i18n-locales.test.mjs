import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Config, SUPPORTED_LOCALES, apply, __internals } from '../index.js'
const { DEFAULTS } = __internals

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_CODE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const ANCHOR = '    /** Required client services: slots, copy, the Session status table, and Session opening. */'

function loadClientExports(extraNames = []) {
  const captured = {}
  const noop = () => {}
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) { captured.factory = spec.factory },
      },
    },
    setInterval: () => 0, clearInterval: noop, setTimeout, clearTimeout,
    console: { warn: noop, error: noop },
    URL, URLSearchParams,
  }
  sandbox.globalThis = sandbox
  const names = ['ja', 'es', 'fr', 'de', 'ru', 'pt', 'draftOf', 'createHostBridge', 'activeLocaleId', 'SettingsForm', ...extraNames]
  const code = CLIENT_CODE.replace(ANCHOR, `    globalThis.__i18n = { zh, en, ${names.join(', ')}, UI_LOCALES, __apply: apply };\n${ANCHOR}`)
  vm.runInNewContext(code, sandbox)
  const primitives = new Proxy({ StateDot: 'span' }, {
    get(t, k) {
      if (k in t) return t[k]
      return typeof k === 'string' && k.startsWith('Icon') ? 'span' : undefined
    },
  })
  const noopReact = { createElement: () => ({}), Fragment: 'F', useState: (v) => [v, noop], useEffect: noop, useRef: () => ({ current: null }), useMemo: f => f(), useCallback: f => f }
  const req = (id) => (id === 'react' ? noopReact : id.includes('primitives') ? primitives : new Proxy({}, { get: () => noop }))
  captured.factory(req)
  return { ...sandbox.__i18n }
}

function placeholders(text) {
  return [...String(text).matchAll(/\{[a-zA-Z0-9_]+\}/g)].map(m => m[0]).sort()
}

test('client.js registers all 8 dictionaries on ctx.locale and dictionaries are complete', () => {
  const c = loadClientExports()
  const dicts = { zh: c.zh, en: c.en, ja: c.ja, es: c.es, fr: c.fr, de: c.de, ru: c.ru, pt: c.pt }
  const enKeys = Object.keys(c.en).sort()
  assert.ok(enKeys.length > 200, 'substantial dictionary key set')
  for (const locale of SUPPORTED_LOCALES) {
    const dict = dicts[locale]
    assert.ok(dict, `dictionary ${locale} exists`)
    assert.deepEqual(Object.keys(dict).sort(), enKeys, `${locale} key set matches en`)
    for (const key of enKeys) {
      assert.equal(typeof dict[key], 'string', `${locale}.${key} is string`)
      assert.ok(dict[key].length > 0, `${locale}.${key} non-empty`)
      assert.deepEqual(placeholders(dict[key]), placeholders(c.en[key]), `${locale}.${key} placeholders match`)
    }
  }
  // Check the apply() registration literal includes all 8 locales.
  assert.ok(CLIENT_CODE.includes('ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt })'))

  // Run the real client apply(ctx) with a minimal locale runtime and mock slots,
  // and verify t() resolves each active locale through ctx.locale.
  let active = 'ja'
  let registeredDicts = null
  const noop = () => {}
  const realSandbox = {
    window: { addEventListener: noop, removeEventListener: noop, __ModuleLoader__: { load(spec) { realSandbox.__factory = spec.factory } } },
    document: undefined,
    setInterval: () => 0, clearInterval: noop, setTimeout: () => 0, clearTimeout: noop,
    fetch: async () => ({ ok: true, json: async () => ({ sessions: {}, settings: {}, notices: [] }) }),
    console: { warn: noop, error: noop },
  }
  realSandbox.globalThis = realSandbox
  const realCode = CLIENT_CODE.replace(ANCHOR, `    globalThis.__realApply = apply;\n${ANCHOR}`)
  vm.runInNewContext(realCode, realSandbox)
  const realReact = {
    createElement: () => ({}), Fragment: 'F',
    useState: (v) => [v, noop], useEffect: noop, useRef: () => ({ current: null }),
    useMemo: f => f(), useCallback: f => f, useId: () => 'id', useSyncExternalStore: () => undefined,
    Component: class {},
  }
  const primitives = new Proxy({ StateDot: 'span' }, {
    get(t, k) {
      if (k in t) return t[k]
      return typeof k === 'string' && k.startsWith('Icon') ? 'span' : undefined
    },
  })
  realSandbox.__factory((id) => (id === 'react' ? realReact : id.includes('primitives') ? primitives : new Proxy({}, { get: () => noop })))
  const boundFns = []
  const realCtx = {
    locale: {
      register: (ns, d) => { registeredDicts = d; return noop },
      bind: () => {
        const fn = (key, params) => {
          const dict = registeredDicts[active] ?? registeredDicts.en
          let text = dict[key] ?? registeredDicts.en[key] ?? key
          if (params) for (const [pk, pv] of Object.entries(params)) text = text.split(`{${pk}}`).join(String(pv))
          return text
        }
        boundFns.push(fn)
        return fn
      },
      getLocale: () => ({ active }),
      getSnapshot: () => ({ active, revision: 1 }),
      subscribe: () => noop,
    },
    effect: (fn) => { fn(); return noop },
    on: () => noop,
    get: () => undefined,
    slots: { inject: () => {}, register: () => ({ unmount: noop }) },
    uiWorkspace: { openSession: noop },
    uiSession: { sessionStatus: { mark: noop } },
    shortcuts: { register: () => noop, subscribe: () => noop },
  }
  realSandbox.__realApply(realCtx)
  assert.ok(registeredDicts, 'apply called ctx.locale.register')
  const panelLabels = {}
  for (const locale of SUPPORTED_LOCALES) {
    active = locale
    panelLabels[locale] = boundFns[0]('panel')
  }
  assert.equal(panelLabels.zh, '会话看板')
  assert.equal(panelLabels.en, 'Session board')
  assert.equal(panelLabels.ja, 'セッションボード')
  assert.equal(panelLabels.es, 'Panel de sesiones')
  assert.equal(panelLabels.fr, 'Tableau des sessions')
  assert.equal(panelLabels.de, 'Sitzungsübersicht')
  assert.equal(panelLabels.ru, 'Доска сессий')
  assert.equal(panelLabels.pt, 'Quadro de sessões')

  // Plugin detail metadata locale files exist for all 8 locales.
  for (const locale of SUPPORTED_LOCALES) {
    const file = path.join(ROOT, 'locale', `${locale}.json`)
    assert.ok(fs.existsSync(file), `locale/${locale}.json exists`)
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.ok(parsed.meta?.title?.length > 0, `${locale} meta.title present`)
    assert.ok(parsed.meta?.description?.length > 20, `${locale} meta.description present`)
  }
})

test('Host notice language defaults to auto and follows reported DSH locale, explicit override wins', async () => {
  assert.equal(DEFAULTS.language, 'auto')
  assert.equal(Config['~standard'].validate({}).value.language, 'auto')
  for (const id of ['auto', ...SUPPORTED_LOCALES]) {
    assert.equal(__internals.validateSettingsPatch({ language: id }).language, id)
  }
  assert.throws(() => __internals.validateSettingsPatch({ language: 'it' }), /language must be/)
  assert.equal(__internals.normalizeLocaleId('zh-CN'), 'zh')
  assert.equal(__internals.normalizeLocaleId('pt-BR'), 'pt')
  assert.equal(__internals.normalizeLocaleId('xx-YY'), undefined)

  // Spin up a minimal Host instance that observes an approval request and inspects notice detail.
  const listeners = new Map()
  const routes = new Map()
  const cfg = { ...Config.simplify(Config['~standard'].validate({}).value), language: 'auto', windowsToast: false, notifyNeedsHuman: true }
  const ctx = {
    fiber: { entry: { id: 'session-board' } },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'webServer') return { register: spec => { routes.set(spec.path, spec.handler); return () => {} } }
      if (name === 'agents') return { get: () => ({ status: 'running' }) }
      return undefined
    },
    inject(_names, fn) { fn({ effect: f => f(), webServer: ctx.get('webServer') }) },
    effect(fn) { fn() },
    on(name, fn) {
      const arr = listeners.get(name) ?? []
      arr.push(fn)
      listeners.set(name, arr)
      return () => {}
    },
  }
  apply(ctx, cfg, { platform: 'win32', petAvailable: () => false, notifier: { notify() {} } })

  const stateHandler = routes.get('/session-board/state')
  const getState = async (url = '/session-board/state') => new Promise((resolve) => {
    const res = { writeHead(s, h) { this.status = s; this.headers = h }, end(t) { resolve({ status: this.status, body: JSON.parse(t) }) } }
    stateHandler({ method: 'GET', url }, res, { principal: { kind: 'owner' } })
  })

  // Simulate a session approval event
  const fakeSession = { id: 'sess-i18n-1', header: { cwd: '/tmp/demo-project' }, snapshotEvents: () => [] }
  const fakeAgent = { session: fakeSession, status: 'running' }

  // 1. Before any locale hint: falls back to en.
  let st = await getState('/session-board/state')
  assert.equal(st.body.settings.language, 'auto')
  assert.equal(st.body.settings.uiLocale, 'en')

  // 2. Browser reports ja (or regional zh-CN): notice labels and pet language follow it.
  await getState('/session-board/state?locale=ja')
  st = await getState('/session-board/state')
  assert.equal(st.body.settings.uiLocale, 'ja')

  await getState('/session-board/state?locale=fr')
  st = await getState('/session-board/state')
  assert.equal(st.body.settings.uiLocale, 'fr')

  // Trigger an approval pending notice and confirm French labels.
  const approvalFns = listeners.get('approval/request') ?? []
  let settled = null
  for (const fn of approvalFns) {
    const out = fn({ agent: fakeAgent, toolName: 'bash', reason: 'run tests' }, () => Promise.resolve('ok'))
    await Promise.resolve(out).then(v => { settled = v })
  }
  st = await getState('/session-board/state')
  const notice = st.body.notices.at(-1)
  assert.equal(notice.kind, 'needsHuman')
  assert.ok(notice.detail.startsWith('En attente d’approbation'), `expected French approval label, got: ${notice.detail}`)

  // 3. Pet always follows DSH UI locale (uiLocale), not a fixed notice override.
  await getState('/session-board/state?locale=pt-BR')
  st = await getState('/session-board/state')
  assert.equal(st.body.settings.uiLocale, 'pt')
  assert.equal(st.body.settings.language, 'auto')
  void settled
})

test('Client settings draft normalizes language and dropdown offers auto + 8 official locales', () => {
  const c = loadClientExports()
  assert.equal(c.draftOf({}).language, 'auto')
  assert.equal(c.draftOf({ language: 'fr' }).language, 'fr')
  assert.equal(c.draftOf({ language: 'invalid' }).language, 'auto')
  assert.equal(c.draftOf({ language: 'auto' }).language, 'auto')
  assert.equal(c.activeLocaleId({ getLocale: () => ({ active: 'ja' }) }), 'ja')
  assert.equal(c.activeLocaleId({ getLocale: () => ({ active: 'pt-BR' }) }), 'pt')
  assert.equal(c.activeLocaleId({ getLocale: () => ({ id: 'zh-CN' }) }), 'zh')

  // Render SettingsForm with a hook stub and inspect select options.
  let stateIdx = 0
  const hookStates = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false) } }),
    useState: (init) => {
      const i = stateIdx++
      if (!(i in hookStates)) hookStates[i] = typeof init === 'function' ? init() : init
      return [hookStates[i], (nv) => { hookStates[i] = typeof nv === 'function' ? nv(hookStates[i]) : nv }]
    },
    useEffect: () => {},
  }
  const captured = {}
  const sandbox = {
    window: { __ModuleLoader__: { load(spec) { captured.factory = spec.factory } } },
    setInterval: () => 0, clearInterval() {}, setTimeout, clearTimeout, console: { warn() {}, error() {} },
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(CLIENT_CODE, sandbox)
  const noop = () => {}
  const primitives = new Proxy({ StateDot: 'span' }, {
    get(t, k) {
      if (k in t) return t[k]
      return typeof k === 'string' && k.startsWith('Icon') ? 'span' : undefined
    },
  })
  // Use a small wrapper to grab SettingsForm directly with this react instance:
  const code2 = CLIENT_CODE.replace(ANCHOR, `    globalThis.__SF = SettingsForm;\n${ANCHOR}`)
  vm.runInNewContext(code2, sandbox)
  // Re-run factory body to populate globalThis.__SF with our react closure
  captured.factory((id) => (id === 'react' ? react : id.includes('primitives') ? primitives : new Proxy({}, { get: () => noop })))
  stateIdx = 0
  hookStates.length = 0
  const form = sandbox.__SF({ settings: { editable: true, osToastAvailable: true, language: 'auto' }, t: (k, p) => (p?.language ? `${k}:${p.language}` : k), onSave: async () => ({ ok: true }), localeService: { getLocale: () => ({ active: 'ja' }) } })
  const findSelects = (node, out = []) => {
    if (!node || typeof node !== 'object') return out
    if (node.type === 'select') out.push(node)
    for (const child of node.props?.children ?? []) findSelects(child, out)
    return out
  }
  const selects = findSelects(form)
  assert.equal(selects.length, 2, 'language and webhookKind selects')
  const langOptions = selects[0].props.children
  const values = langOptions.map(o => o.props.value)
  assert.deepEqual(values, ['auto', 'zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])
  assert.ok(String(langOptions[0].props.children[0]).includes('ja') || String(langOptions[0].props.children[0]).includes('日本語'))
})

test('Pet strings.json covers all 8 DSH locales with matching keys and PowerShell fallback', (t) => {
  const strings = JSON.parse(fs.readFileSync(path.join(ROOT, 'pet', 'strings.json'), 'utf8'))
  assert.deepEqual(Object.keys(strings).sort(), [...SUPPORTED_LOCALES].sort())
  const keys = Object.keys(strings.en).sort()
  for (const locale of SUPPORTED_LOCALES) {
    assert.deepEqual(Object.keys(strings[locale]).sort(), keys, `pet ${locale} keys match en`)
    assert.deepEqual(Object.keys(strings[locale].States).sort(), ['cheer', 'coding', 'sleeping', 'waiting'])
  }

  if (process.platform !== 'win32') {
    t.skip('PowerShell check runs on Windows')
    return
  }
  const ps = `
    $ErrorActionPreference = 'Stop'
    . (Join-Path '${ROOT.replace(/'/g, "''")}' 'pet\\strings.ps1')
    $checks = @(
      @('zh', '会话看板'),
      @('zh-CN', '会话看板'),
      @('en', 'Session board'),
      @('ja', 'セッションボード'),
      @('es', 'Panel de sesiones'),
      @('fr', 'Tableau des sessions'),
      @('de', 'Sitzungsübersicht'),
      @('ru', 'Доска сессий'),
      @('pt', 'Quadro de sessões'),
      @('unknown-lang', 'Session board')
    )
    foreach ($c in $checks) {
      $s = Get-PetStrings $c[0]
      if ($s.BoardName -ne $c[1]) { throw "Expected $($c[1]) for $($c[0]), got $($s.BoardName)" }
    }
    Write-Output 'OK'
  `
  const encoded = Buffer.from(ps, 'utf16le').toString('base64')
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { encoding: 'utf8' })
  assert.equal(r.status, 0, `PowerShell Get-PetStrings check failed: ${r.stderr}`)
  assert.ok(r.stdout.includes('OK'))
})
