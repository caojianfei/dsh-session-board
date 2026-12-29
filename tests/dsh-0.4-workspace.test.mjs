import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { apply, Config } from '../index.js'

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

function bootHost(workspaceRegistry) {
  const listeners = new Map()
  const effects = []
  const routes = new Map()
  const ctx = {
    fiber: { entry: undefined },
    logger: { warn() {}, error() {} },
    get(name) {
      if (name === 'workspaceRegistry') return workspaceRegistry
      if (name === 'sessions') return { list: () => [] }
      if (name === 'webServer') return { register: (spec) => { routes.set(spec.path, spec.handler); return () => {} } }
      return undefined
    },
    inject(names, fn) {
      if (Array.isArray(names) && names.includes('webServer')) {
        fn({ effect: (f) => { effects.push(f()) }, webServer: ctx.get('webServer') })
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
  apply(ctx, Config['~standard'].validate({ desktopPet: false, windowsToast: false, notifyCompleted: true }).value, {
    platform: 'linux',
    petAvailable: () => false,
    notifier: { notify() {} },
  })
  const emit = (name, ...args) => {
    for (const fn of listeners.get(name) ?? []) fn(...args)
  }
  return {
    routes,
    listeners,
    emit,
    async dispose() { for (const fn of [...effects].reverse()) if (typeof fn === 'function') await fn() },
  }
}

function recordNoticeProject(h, session) {
  const next = () => Promise.resolve('ok')
  for (const fn of h.listeners.get('approval/request') ?? []) fn({ agent: { session }, toolName: 'test' }, next)
  const handler = h.routes.get('/session-board/state')
  return new Promise((resolve) => {
    const res = { writeHead() {}, end(text) { resolve(JSON.parse(text).notices.at(-1)?.project) } }
    void handler({ method: 'GET', url: '/session-board/state' }, res, { principal: { kind: 'owner' } })
  })
}

test('engines.dsh declares ^0.4.0-rc.1', () => {
  assert.equal(pkg.engines.dsh, '^0.4.0-rc.1')
})

test('Host project label resolves Workspace by id or default environment mainDirectory (no Workspace.path)', async (t) => {
  const wsById = { id: 'ws-1', defaultEnvironmentId: 'env-1', title: '账号工作区' }
  const wsByDir = { id: 'ws-2', defaultEnvironmentId: 'env-2', title: '主目录工作区' }
  const registry = {
    environments: {
      mainDirectory(id) {
        if (id === 'env-1') return 'C:\\proj\\main-dir'
        if (id === 'env-2') return 'C:\\other\\default-dir'
        throw new Error('unknown environment')
      },
    },
    list: () => [wsById, wsByDir],
    resolveBySession: (sessionId) => (sessionId === 's-member' ? wsById : undefined),
  }
  const h = bootHost(registry)
  t.after(() => h.dispose())

  // Membership resolves by Workspace id even when cwd differs from mainDirectory.
  const byMember = await recordNoticeProject(h, { id: 's-member', header: { id: 's-member', cwd: 'C:\\proj\\main-dir\\sub' } })
  assert.equal(byMember, '账号工作区')

  // Non-member falls back to matching default environment mainDirectory.
  const byDir = await recordNoticeProject(h, { id: 's-stray', header: { id: 's-stray', cwd: 'C:\\other\\default-dir' } })
  assert.equal(byDir, '主目录工作区')

  // Unknown directory falls back to basename without touching removed Workspace.path.
  const byFallback = await recordNoticeProject(h, { id: 's-none', header: { id: 's-none', cwd: 'C:\\unregistered\\folder' } })
  assert.equal(byFallback, 'folder')
  assert.ok(path.basename('C:\\unregistered\\folder'))
})
