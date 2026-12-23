import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import {
  AvatarError,
  AvatarStore,
  MAX_PNG_BYTES,
  MAX_REQUEST_BYTES,
  applyLocalAvatarToProfile,
  createAvatarApi,
  createNodeRouteHandler,
  installAccountAvatarOverride,
  normalizeFileName,
  normalizeStoredState,
  parsePngDataUrl,
  resolveStatePath,
} from '../index.js'
import { makePng, pngDataUrl, silentLogger } from './fixtures.mjs'

async function withTempDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dca-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('parsePngDataUrl accepts a square PNG and canonicalizes its data URL', () => {
  const image = parsePngDataUrl(pngDataUrl(256, 256))
  assert.equal(image.width, 256)
  assert.equal(image.height, 256)
  assert.ok(image.bytes > 0)
  assert.equal(image.dataUrl, pngDataUrl(256, 256))
  assert.ok(image.bytes <= MAX_PNG_BYTES)
})

test('parsePngDataUrl rejects wrong media types, broken base64 and wrong geometry', () => {
  assert.throws(() => parsePngDataUrl('https://example.test/avatar.png'), (error) => error.code === 'invalid-image')
  assert.throws(() => parsePngDataUrl('data:image/jpeg;base64,AAAA'), (error) => error.code === 'invalid-image')
  assert.throws(() => parsePngDataUrl('data:image/png;base64,!!!!'), (error) => error.code === 'invalid-image')
  assert.throws(() => parsePngDataUrl(pngDataUrl(64, 32)), (error) => error.code === 'invalid-image')
  assert.throws(() => parsePngDataUrl(pngDataUrl(513, 513)), (error) => error.code === 'invalid-image')
  const valid = makePng(32, 32)
  assert.throws(() => parsePngDataUrl(`data:image/png;base64,${valid.subarray(0, valid.length - 8).toString('base64')}`), (error) => error.code === 'invalid-image')
  assert.throws(() => parsePngDataUrl(`data:image/png;base64,${Buffer.concat([valid, Buffer.from([0])]).toString('base64')}`), (error) => error.code === 'invalid-image')
  assert.throws(() => parsePngDataUrl(`data:image/png;base64,${'A'.repeat(Math.ceil(MAX_PNG_BYTES / 3) * 4 + 8)}`), (error) => error.code === 'file-too-large')
  assert.ok(new AvatarError(422, 'invalid-image', 'bad').status === 422)
})

test('normalizeFileName strips directories and control characters', () => {
  assert.equal(normalizeFileName('C:\\fakepath\\my portrait.png'), 'my portrait.png')
  assert.equal(normalizeFileName('/home/me/photo.jpg'), 'photo.jpg')
  assert.equal(normalizeFileName('a\u0000b\nc.png'), 'abc.png')
  assert.equal(normalizeFileName(''), 'avatar.png')
  assert.equal(normalizeFileName(123), 'avatar.png')
  assert.ok(normalizeFileName('x'.repeat(500)).length === 120)
})

test('normalizeStoredState validates version and corrupt image data', () => {
  const valid = { version: 1, revision: 2, avatar: { dataUrl: pngDataUrl(), fileName: 'me.png', updatedAt: new Date(0).toISOString() } }
  const normalized = normalizeStoredState(valid)
  assert.equal(normalized.revision, 2)
  assert.equal(normalized.avatar.width, 256)
  assert.equal(normalized.avatar.fileName, 'me.png')
  assert.deepEqual(normalizeStoredState({ version: 1, revision: -3, avatar: null }), { version: 1, revision: 0, avatar: null })
  assert.throws(() => normalizeStoredState({ version: 2, revision: 0, avatar: null }))
  assert.throws(() => normalizeStoredState({ version: 1, revision: 0, avatar: { dataUrl: 'bad' } }))
})

test('AvatarStore persists, reloads, overwrites and clears the local avatar', async (t) => {
  const directory = await withTempDir(t)
  const file = path.join(directory, 'nested', 'state.json')
  const store = new AvatarStore(file, { logger: silentLogger(), now: () => new Date('2026-12-22T12:00:00.000Z') })
  await store.load()
  assert.equal(store.avatar, null)
  assert.equal(store.revision, 0)

  const first = await store.setAvatar({ dataUrl: pngDataUrl(256, 256, [10, 20, 30, 255]), fileName: 'C:\\fakepath\\first.png' })
  assert.equal(first.revision, 1)
  assert.equal(first.avatar.fileName, 'first.png')
  assert.equal(first.avatar.updatedAt, '2026-12-22T12:00:00.000Z')
  assert.equal(first.avatar.width, 256)
  const persisted = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(persisted.avatar.fileName, 'first.png')

  const reloaded = new AvatarStore(file, { logger: silentLogger() })
  await reloaded.load()
  assert.deepEqual(reloaded.avatar, store.avatar)
  assert.equal(reloaded.revision, 1)

  const second = await reloaded.setAvatar({ dataUrl: pngDataUrl(256, 256, [200, 20, 30, 255]), fileName: 'second.png' })
  assert.equal(second.revision, 2)
  assert.equal(second.avatar.fileName, 'second.png')
  assert.notEqual(second.avatar.dataUrl, first.avatar.dataUrl)

  const cleared = await reloaded.clearAvatar()
  assert.equal(cleared.avatar, null)
  assert.equal(cleared.revision, 3)
  assert.equal((await reloaded.clearAvatar()).revision, 3)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).avatar, null)
})

test('AvatarStore serializes concurrent writes and leaves state intact on validation or write failure', async (t) => {
  const directory = await withTempDir(t)
  const store = new AvatarStore(path.join(directory, 'state.json'), { logger: silentLogger() })
  await store.load()
  const [a, b] = await Promise.all([
    store.setAvatar({ dataUrl: pngDataUrl(256, 256, [1, 2, 3, 255]), fileName: 'a.png' }),
    store.setAvatar({ dataUrl: pngDataUrl(256, 256, [4, 5, 6, 255]), fileName: 'b.png' }),
  ])
  assert.equal(a.revision, 1)
  assert.equal(b.revision, 2)
  assert.equal(store.revision, 2)
  assert.equal(store.avatar.fileName, 'b.png')

  await assert.rejects(() => store.setAvatar({ dataUrl: 'data:image/png;base64,AAAA', fileName: 'bad.png' }), (error) => error.code === 'invalid-image')
  assert.equal(store.revision, 2)
  assert.equal(store.avatar.fileName, 'b.png')

  const blocker = path.join(directory, 'not-a-directory')
  await writeFile(blocker, 'occupied')
  const failing = new AvatarStore(path.join(blocker, 'state.json'), { logger: silentLogger() })
  await failing.load()
  await assert.rejects(() => failing.setAvatar({ dataUrl: pngDataUrl(256, 256, [7, 8, 9, 255]), fileName: 'c.png' }))
  assert.equal(failing.avatar, null)
  assert.equal(failing.revision, 0)
})

test('AvatarStore recovers from missing and corrupt documents without crashing activation', async (t) => {
  const directory = await withTempDir(t)
  const missing = new AvatarStore(path.join(directory, 'missing', 'state.json'), { logger: silentLogger() })
  await missing.load()
  assert.equal(missing.avatar, null)

  const file = path.join(directory, 'state.json')
  await writeFile(file, '{not json')
  const warnings = []
  const corrupt = new AvatarStore(file, { logger: { warn: (message) => warnings.push(message) } })
  await corrupt.load()
  assert.equal(corrupt.avatar, null)
  assert.equal(corrupt.revision, 0)
  assert.ok(warnings.some((message) => message.includes('ignoring invalid local state')))
})

test('resolveStatePath honours DSH_HOME and an explicit storage directory', () => {
  // Build every fixture with the host platform's path rules. Windows drive
  // letters are not portable inputs: on Linux a string like "C:\\data" is a
  // relative filename, not an absolute path.
  const fakeHome = path.resolve('dsh-home-fixture')
  const explicitDir = path.resolve('avatar-data-fixture')
  const fallbackHome = path.resolve('fallback-home-fixture')

  assert.equal(resolveStatePath({}, { DSH_HOME: fakeHome }, fallbackHome), path.join(fakeHome, 'storages', 'desktop-change-avatar', 'state.json'))
  assert.equal(resolveStatePath({}, { DSH_HOME: `  ${fakeHome}  ` }, fallbackHome), path.join(fakeHome, 'storages', 'desktop-change-avatar', 'state.json'))
  assert.equal(resolveStatePath({ storageDir: explicitDir }, {}, fallbackHome), path.join(explicitDir, 'state.json'))
  assert.equal(resolveStatePath({ storageDir: `  ${explicitDir}  ` }, {}, fallbackHome), path.join(explicitDir, 'state.json'))
  assert.equal(resolveStatePath({ storageDir: 'avatar-data-relative' }, {}, fallbackHome), path.join(path.resolve('avatar-data-relative'), 'state.json'))
  assert.equal(resolveStatePath({}, {}, fallbackHome), path.join(fallbackHome, '.dsh', 'storages', 'desktop-change-avatar', 'state.json'))

  if (process.platform === 'win32') {
    assert.equal(resolveStatePath({ storageDir: 'C:\\avatar-data' }, {}, fallbackHome), path.join('C:\\avatar-data', 'state.json'))
    assert.equal(resolveStatePath({}, { DSH_HOME: 'C:\\dsh-home' }, fallbackHome), path.join('C:\\dsh-home', 'storages', 'desktop-change-avatar', 'state.json'))
  }
})

test('applyLocalAvatarToProfile replaces only avatarUrl and survives cloud changes or a failed read', () => {
  const local = pngDataUrl()
  const cloud = { id: 'u1', name: 'Rainy', contact: 'r***@example.test', avatarUrl: 'https://cloud.test/one.png' }
  const ready = { status: 'ready', value: cloud }
  const replaced = applyLocalAvatarToProfile(ready, local)
  assert.notEqual(replaced, ready)
  assert.equal(replaced.value.avatarUrl, local)
  assert.equal(replaced.value.name, 'Rainy')
  assert.equal(replaced.value.id, 'u1')
  assert.equal(cloud.avatarUrl, 'https://cloud.test/one.png')
  assert.equal(applyLocalAvatarToProfile({ status: 'ready', value: { ...cloud, avatarUrl: 'https://cloud.test/two.png' } }, local).value.avatarUrl, local)
  assert.equal(applyLocalAvatarToProfile(ready, null), ready)
  assert.equal(applyLocalAvatarToProfile(null, local), null)
  const recovered = applyLocalAvatarToProfile({ status: 'failed' }, local)
  assert.deepEqual(recovered, { status: 'ready', value: { id: null, name: null, contact: null, avatarUrl: local } })
})

test('installAccountAvatarOverride wraps getProfile and restores the original method', async () => {
  class Account {
    async getProfile() {
      return { status: 'ready', value: { id: 'u1', name: 'Rainy', contact: null, avatarUrl: 'https://cloud.test/a.png' } }
    }
  }
  const account = new Account()
  const original = account.getProfile
  const ctx = { get: (name) => name === 'deepseekAccount' ? account : undefined }
  const local = pngDataUrl()
  const stats = { installed: false, calls: 0, applied: 0 }
  const restore = installAccountAvatarOverride(ctx, () => local, silentLogger(), stats)
  assert.notEqual(account.getProfile, original)
  assert.equal(stats.installed, true)
  const result = await account.getProfile({})
  assert.equal(result.value.avatarUrl, local)
  assert.equal(result.value.name, 'Rainy')
  assert.equal(stats.calls, 1)
  assert.equal(stats.applied, 1)
  restore()
  assert.equal(stats.installed, false)
  assert.equal(account.getProfile, original)
  assert.equal((await account.getProfile({})).value.avatarUrl, 'https://cloud.test/a.png')
  assert.equal(stats.calls, 1)
})

function jsonRequest(method, body, headers = {}) {
  return new Request('http://127.0.0.1:1234/__desktop_change_avatar__/avatar', {
    method,
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

test('avatar API reads, saves, removes and asks the account view to refresh', async (t) => {
  const directory = await withTempDir(t)
  const store = new AvatarStore(path.join(directory, 'state.json'), { logger: silentLogger() })
  await store.load()
  let notified = 0
  const api = createAvatarApi({ store, notify: () => { notified += 1; return true }, logger: silentLogger() })
  const stateRequest = new Request('http://127.0.0.1:1234/__desktop_change_avatar__/state')
  let response = await api.state.resource(stateRequest)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { avatar: null, diagnostics: null })

  const dataUrl = pngDataUrl()
  response = await api.avatar.resource(jsonRequest('POST', { dataUrl, fileName: 'my avatar.png' }))
  assert.equal(response.status, 200)
  let payload = await response.json()
  assert.equal(payload.avatar.fileName, 'my avatar.png')
  assert.equal(payload.avatar.width, 256)
  assert.equal(payload.liveUpdate, true)
  assert.equal(payload.baseline, null)
  assert.equal(notified, 1)

  response = await api.state.resource(stateRequest)
  payload = await response.json()
  assert.equal(payload.avatar.dataUrl, dataUrl)

  response = await api.avatar.resource(jsonRequest('DELETE'))
  assert.equal(response.status, 200)
  payload = await response.json()
  assert.equal(payload.avatar, null)
  assert.equal(payload.liveUpdate, true)
  assert.equal(notified, 2)
  response = await api.avatar.resource(jsonRequest('DELETE'))
  assert.equal(response.status, 200)
  assert.equal(notified, 2)
})

test('avatar API rejects cross-origin, wrong media type, invalid JSON, invalid images and wrong methods', async (t) => {
  const directory = await withTempDir(t)
  const store = new AvatarStore(path.join(directory, 'state.json'), { logger: silentLogger() })
  await store.load()
  const api = createAvatarApi({ store, notify: () => true, logger: silentLogger() })
  let response = await api.avatar.resource(jsonRequest('POST', { dataUrl: pngDataUrl() }, { origin: 'https://evil.test' }))
  assert.equal(response.status, 403)
  assert.equal((await response.json()).error.code, 'forbidden-origin')
  response = await api.avatar.resource(jsonRequest('POST', { dataUrl: pngDataUrl() }, { 'sec-fetch-site': 'cross-site' }))
  assert.equal(response.status, 403)
  response = await api.avatar.resource(new Request('http://127.0.0.1:1234/__desktop_change_avatar__/avatar', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' }))
  assert.equal(response.status, 415)
  response = await api.avatar.resource(jsonRequest('POST', '{broken'))
  assert.equal(response.status, 400)
  response = await api.avatar.resource(jsonRequest('POST', { dataUrl: 'data:image/png;base64,AAAA' }))
  assert.equal(response.status, 422)
  assert.equal((await response.json()).error.code, 'invalid-image')
  response = await api.avatar.resource(jsonRequest('POST', { dataUrl: 'x'.repeat(MAX_REQUEST_BYTES + 10) }))
  assert.equal(response.status, 413)
  response = await api.avatar.resource(jsonRequest('GET'))
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'POST, DELETE')
  response = await api.state.resource(jsonRequest('POST', {}))
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'GET, HEAD')
  assert.equal(store.avatar, null)
  assert.equal(store.revision, 0)
})

test('avatar API preserves state and reports storage-failed when persistence throws', async (t) => {
  const directory = await withTempDir(t)
  const blocker = path.join(directory, 'blocker')
  await writeFile(blocker, 'occupied')
  const store = new AvatarStore(path.join(blocker, 'state.json'), { logger: silentLogger() })
  await store.load()
  const api = createAvatarApi({ store, logger: silentLogger() })
  const response = await api.avatar.resource(jsonRequest('POST', { dataUrl: pngDataUrl(), fileName: 'x.png' }))
  assert.equal(response.status, 500)
  assert.equal((await response.json()).error.code, 'storage-failed')
  assert.equal(store.avatar, null)
})

class NodeResponse {
  constructor() {
    this.statusCode = 200
    this.headers = {}
    this.chunks = []
    this.headersSent = false
  }

  setHeader(name, value) {
    this.headers[name.toLowerCase()] = value
  }

  writeHead(status, headers = {}) {
    this.statusCode = status
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value)
    this.headersSent = true
    return this
  }

  end(chunk) {
    if (chunk !== undefined) this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    this.headersSent = true
    return this
  }

  get text() {
    return Buffer.concat(this.chunks).toString('utf8')
  }
}

function nodeRequest({ method = 'POST', url = '/__desktop_change_avatar__/avatar', headers = {}, body = [] } = {}) {
  const chunks = Array.isArray(body) ? body : body === undefined ? [] : [body]
  const req = Readable.from(chunks.map((chunk) => Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:1234', ...headers }
  return req
}

test('Node handler adapter carries a JSON POST body into the same validated avatar API', async (t) => {
  const directory = await withTempDir(t)
  const store = new AvatarStore(path.join(directory, 'state.json'), { logger: silentLogger() })
  await store.load()
  let notified = 0
  const api = createAvatarApi({ store, notify: () => { notified += 1; return true }, logger: silentLogger() })
  const handler = createNodeRouteHandler(api.avatar.resource, silentLogger())
  const dataUrl = pngDataUrl()
  const body = JSON.stringify({ dataUrl, fileName: 'adapter.png' })
  const req = nodeRequest({
    headers: {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(body)),
      origin: 'http://127.0.0.1:1234',
      'sec-fetch-site': 'same-origin',
    },
    body,
  })
  const res = new NodeResponse()
  await handler(req, res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
  const payload = JSON.parse(res.text)
  assert.equal(payload.avatar.fileName, 'adapter.png')
  assert.equal(payload.avatar.dataUrl, dataUrl)
  assert.equal(payload.liveUpdate, true)
  assert.equal(store.avatar.fileName, 'adapter.png')
  assert.equal(notified, 1)

  const delReq = nodeRequest({
    method: 'DELETE',
    headers: { origin: 'http://127.0.0.1:1234', 'sec-fetch-site': 'same-origin' },
  })
  const delRes = new NodeResponse()
  await handler(delReq, delRes)
  assert.equal(delRes.statusCode, 200)
  assert.equal(JSON.parse(delRes.text).avatar, null)
  assert.equal(store.avatar, null)
})

test('avatar API reports bounded override diagnostics and returns a pre-notify baseline', async (t) => {
  const directory = await withTempDir(t)
  const store = new AvatarStore(path.join(directory, 'state.json'), { logger: silentLogger() })
  await store.load()
  const stats = { installed: true, calls: 4, applied: 2, privateValue: 'must not leak' }
  const api = createAvatarApi({
    store,
    notify: () => { stats.calls += 1; stats.applied += 1; return true },
    logger: silentLogger(),
    diagnostics: () => stats,
  })
  let response = await api.state.resource(new Request('http://127.0.0.1:1234/__desktop_change_avatar__/state'))
  assert.deepEqual((await response.json()).diagnostics, { installed: true, calls: 4, applied: 2 })
  response = await api.avatar.resource(jsonRequest('POST', { dataUrl: pngDataUrl(), fileName: 'stats.png' }))
  const payload = await response.json()
  assert.deepEqual(payload.baseline, { installed: true, calls: 4, applied: 2 })
  assert.equal(payload.liveUpdate, true)
  assert.equal(JSON.stringify(payload).includes('privateValue'), false)
})

test('Node handler adapter rejects oversized bodies before constructing a Request', async (t) => {
  const directory = await withTempDir(t)
  const store = new AvatarStore(path.join(directory, 'state.json'), { logger: silentLogger() })
  await store.load()
  const api = createAvatarApi({ store, logger: silentLogger() })
  const handler = createNodeRouteHandler(api.avatar.resource, silentLogger())
  let res = new NodeResponse()
  await handler(nodeRequest({
    headers: { 'content-type': 'application/json', 'content-length': String(MAX_REQUEST_BYTES + 100) },
  }), res)
  assert.equal(res.statusCode, 413)
  assert.equal(JSON.parse(res.text).error.code, 'file-too-large')
  assert.equal(store.avatar, null)

  res = new NodeResponse()
  await handler(nodeRequest({
    headers: { 'content-type': 'application/json' },
    body: ['x'.repeat(2 * 1024 * 1024 + 1), 'y'.repeat(2 * 1024 * 1024 + 1)],
  }), res)
  assert.equal(res.statusCode, 413)
  assert.equal(JSON.parse(res.text).error.code, 'file-too-large')
  assert.equal(store.avatar, null)
})

test('Node handler adapter turns an unexpected resource throw into a JSON 500 without leaking details', async () => {
  const handler = createNodeRouteHandler(async () => { throw new Error('sensitive local path') }, silentLogger())
  const res = new NodeResponse()
  await handler(nodeRequest({ method: 'POST', headers: { 'content-type': 'text/plain' } }), res)
  assert.equal(res.statusCode, 500)
  assert.equal(JSON.parse(res.text).error.code, 'storage-failed')
  assert.equal(res.text.includes('sensitive'), false)
})
