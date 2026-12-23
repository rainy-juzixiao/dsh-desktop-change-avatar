/**
 * Desktop Change Avatar — Host half.
 *
 * DSH Desktop renders the signed-in account picture from the `avatarUrl`
 * returned by the built-in account service. The service has no avatar-provider
 * extension point, so this bundle intercepts that one field on its way to the
 * renderer. Name, contact, sign-in state, balance and every cloud request stay
 * owned by the built-in account plugin.
 *
 * The local image is stored under DSH_HOME, exposed only through same-origin,
 * authenticated routes, and restored to memory before the account wrapper is
 * installed. Unloading the bundle removes both the routes and the wrapper.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const name = 'desktop-change-avatar'
export const inject = ['webServer']

export const ROUTE_PREFIX = '/__desktop_change_avatar__'
export const AVATAR_SIDE = 256
export const MAX_SOURCE_BYTES = 12 * 1024 * 1024
export const MAX_PNG_BYTES = 2 * 1024 * 1024
export const MAX_REQUEST_BYTES = 3 * 1024 * 1024

const STATE_VERSION = 1
const PNG_PREFIX = 'data:image/png;base64,'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const MAX_DATA_URL_LENGTH = PNG_PREFIX.length + Math.ceil(MAX_PNG_BYTES / 3) * 4

/** An error that can be returned to the Settings page without exposing internals. */
export class AvatarError extends Error {
  /**
   * @param {number} status HTTP status code.
   * @param {string} code Stable machine-readable code.
   * @param {string} message Short English diagnostic.
   * @param {Record<string, string>} [headers] Extra response headers.
   */
  constructor(status, code, message, headers = {}) {
    super(message)
    this.name = 'AvatarError'
    this.status = status
    this.code = code
    this.headers = headers
  }
}

/**
 * Validate and canonicalize the PNG data URL accepted by the save route.
 * The browser prepares a square 256 px PNG; the Host still enforces the shape
 * and size so a hand-written request cannot store arbitrary data.
 * @param {unknown} value Candidate `data:image/png;base64,...` URL.
 * @returns {{ dataUrl: string, width: number, height: number, bytes: number }} Validated image.
 */
export function parsePngDataUrl(value) {
  if (typeof value !== 'string' || !value.startsWith(PNG_PREFIX)) {
    throw new AvatarError(422, 'invalid-image', 'The avatar must be a PNG data URL')
  }
  if (value.length > MAX_DATA_URL_LENGTH) {
    throw new AvatarError(413, 'file-too-large', 'The prepared avatar is too large')
  }
  const payload = value.slice(PNG_PREFIX.length)
  if (payload.length === 0 || !BASE64.test(payload)) {
    throw new AvatarError(422, 'invalid-image', 'The avatar is not valid base64 PNG')
  }
  const bytes = Buffer.from(payload, 'base64')
  if (bytes.length === 0 || bytes.length > MAX_PNG_BYTES) {
    throw new AvatarError(413, 'file-too-large', 'The prepared avatar is too large')
  }
  if (payload.length !== bytes.toString('base64').length || bytes.toString('base64') !== payload) {
    throw new AvatarError(422, 'invalid-image', 'The avatar is not canonical base64 PNG')
  }
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new AvatarError(422, 'invalid-image', 'The avatar is not a PNG image')
  }

  let offset = 8
  let width = 0
  let height = 0
  let sawHeader = false
  let sawEnd = false
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    const next = offset + 12 + length
    if (next > bytes.length) {
      throw new AvatarError(422, 'invalid-image', 'The PNG chunk data is truncated')
    }
    if (!sawHeader) {
      if (type !== 'IHDR' || length !== 13) {
        throw new AvatarError(422, 'invalid-image', 'The PNG header is missing')
      }
      width = bytes.readUInt32BE(offset + 8)
      height = bytes.readUInt32BE(offset + 12)
      sawHeader = true
    }
    if (type === 'IEND') {
      if (length !== 0 || next !== bytes.length) {
        throw new AvatarError(422, 'invalid-image', 'The PNG ending is invalid')
      }
      sawEnd = true
      break
    }
    offset = next
  }
  if (!sawHeader || !sawEnd) {
    throw new AvatarError(422, 'invalid-image', 'The PNG is incomplete')
  }
  if (width < 1 || height < 1 || width !== height || width > 512) {
    throw new AvatarError(422, 'invalid-image', 'The avatar must be a square PNG no larger than 512 px')
  }
  return {
    dataUrl: PNG_PREFIX + bytes.toString('base64'),
    width,
    height,
    bytes: bytes.length,
  }
}

/** Keep display-only filenames short, path-free, and safe for any renderer. */
export function normalizeFileName(value) {
  if (typeof value !== 'string') return 'avatar.png'
  const leaf = value.split(/[\\/]/).pop() ?? ''
  const cleaned = leaf.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
  return cleaned || 'avatar.png'
}

/**
 * Normalize a persisted record. Used both for reading the file and for tests.
 * Throws when a stored avatar is corrupt so loading never silently uses it.
 */
export function normalizeStoredState(raw) {
  if (raw === null || typeof raw !== 'object' || raw.version !== STATE_VERSION) {
    throw new Error('Unsupported desktop-change-avatar state')
  }
  const revision = Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0
  if (raw.avatar === null || raw.avatar === undefined) {
    return { version: STATE_VERSION, revision, avatar: null }
  }
  if (typeof raw.avatar !== 'object') throw new Error('Stored avatar is not an object')
  const image = parsePngDataUrl(raw.avatar.dataUrl)
  const updatedAt = typeof raw.avatar.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.avatar.updatedAt))
    ? new Date(raw.avatar.updatedAt).toISOString()
    : new Date(0).toISOString()
  return {
    version: STATE_VERSION,
    revision,
    avatar: {
      ...image,
      fileName: normalizeFileName(raw.avatar.fileName),
      updatedAt,
    },
  }
}

/**
 * Small durable JSON store. Reads are synchronous from memory; every mutation
 * is serialized and flushed before it becomes visible.
 */
export class AvatarStore {
  /** @param {string} filePath Absolute path to the state document. */
  constructor(filePath, { logger = console, now = () => new Date() } = {}) {
    this.filePath = filePath
    this.logger = logger
    this.now = now
    this.state = { version: STATE_VERSION, revision: 0, avatar: null }
    this.queue = Promise.resolve()
  }

  get avatar() {
    return this.state.avatar
  }

  get revision() {
    return this.state.revision
  }

  /** Read the state document, falling back to an empty state only when absent or unreadable. */
  async load() {
    let text
    try {
      text = await fs.readFile(this.filePath, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        this.state = { version: STATE_VERSION, revision: 0, avatar: null }
        return
      }
      this.logger.warn?.(`desktop-change-avatar: could not read local state: ${error?.message ?? error}`)
      this.state = { version: STATE_VERSION, revision: 0, avatar: null }
      return
    }
    try {
      this.state = normalizeStoredState(JSON.parse(text))
    } catch (error) {
      this.logger.warn?.(`desktop-change-avatar: ignoring invalid local state: ${error?.message ?? error}`)
      this.state = { version: STATE_VERSION, revision: 0, avatar: null }
    }
  }

  /**
   * Validate and persist a prepared avatar.
   * @param {{ dataUrl: unknown, fileName?: unknown }} input Request values.
   */
  async setAvatar(input) {
    if (input === null || typeof input !== 'object') {
      throw new AvatarError(400, 'invalid-request', 'A JSON avatar object is required')
    }
    const image = parsePngDataUrl(input.dataUrl)
    const fileName = normalizeFileName(input.fileName)
    return this.enqueue(async () => {
      const candidate = {
        version: STATE_VERSION,
        revision: this.state.revision + 1,
        avatar: { ...image, fileName, updatedAt: this.now().toISOString() },
      }
      await this.write(candidate)
      this.state = candidate
      return this.state
    })
  }

  /** Remove the local override and return the new state. Idempotent. */
  async clearAvatar() {
    if (this.state.avatar === null) return this.state
    return this.enqueue(async () => {
      if (this.state.avatar === null) return this.state
      const candidate = { version: STATE_VERSION, revision: this.state.revision + 1, avatar: null }
      await this.write(candidate)
      this.state = candidate
      return this.state
    })
  }

  enqueue(work) {
    const result = this.queue.then(work)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }

  async write(candidate) {
    const directory = path.dirname(this.filePath)
    const temporary = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    await fs.mkdir(directory, { recursive: true })
    try {
      await fs.writeFile(temporary, JSON.stringify(candidate), { encoding: 'utf8', mode: 0o600 })
      await fs.rename(temporary, this.filePath)
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => undefined)
    }
  }
}

/** The default location keeps the avatar local to this DSH installation. */
export function resolveStatePath(config = {}, env = process.env, homedir = os.homedir()) {
  if (config && typeof config.storageDir === 'string' && config.storageDir.trim() !== '') {
    return path.join(path.resolve(config.storageDir.trim()), 'state.json')
  }
  const home = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() !== ''
    ? env.DSH_HOME.trim()
    : path.join(homedir, '.dsh')
  return path.join(home, 'storages', 'desktop-change-avatar', 'state.json')
}

/**
 * Insert the local PNG into a profile result. The cloud service still supplies
 * every non-avatar field. If the cloud profile read fails while the local
 * override is active, keep the displayable avatar and neutral identity fields so
 * the built-in renderer can still show it; signed-out `null` is never faked.
 */
export function applyLocalAvatarToProfile(result, dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl === '') return result
  if (result?.status === 'ready' && result.value !== null && typeof result.value === 'object') {
    if (result.value.avatarUrl === dataUrl) return result
    return { ...result, value: { ...result.value, avatarUrl: dataUrl } }
  }
  if (result?.status === 'failed') {
    return { status: 'ready', value: { id: null, name: null, contact: null, avatarUrl: dataUrl } }
  }
  return result
}

/**
 * Wrap the account service's `getProfile` in place and restore it on unload.
 * DSH has no avatar provider extension point; this is the narrow data-level seam
 * used instead of restyling another plugin's rendered DOM.
 */
export function installAccountAvatarOverride(ctx, getDataUrl, logger = console, stats = undefined) {
  const account = ctx.get('deepseekAccount')
  if (account === undefined || account === null || typeof account.getProfile !== 'function') {
    logger.warn?.('desktop-change-avatar: deepseekAccount.getProfile is unavailable; the local API stays active')
    return () => {}
  }
  const original = account.getProfile
  let active = true
  async function getProfile(client) {
    const result = await original.call(this, client)
    if (stats !== undefined) stats.calls += 1
    if (!active) return result
    const dataUrl = getDataUrl()
    const replaced = applyLocalAvatarToProfile(result, dataUrl)
    if (stats !== undefined && typeof dataUrl === 'string' && dataUrl !== '' && replaced !== result) stats.applied += 1
    return replaced
  }
  try {
    account.getProfile = getProfile
    if (stats !== undefined) stats.installed = true
  } catch (error) {
    logger.warn?.(`desktop-change-avatar: could not install the account override: ${error?.message ?? error}`)
    return () => {}
  }
  return () => {
    active = false
    if (stats !== undefined) stats.installed = false
    if (account.getProfile === getProfile) {
      try {
        account.getProfile = original
      } catch {
        // The account service can be gone while its context is being torn down.
      }
    }
  }
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  })
}

function errorResponse(error) {
  if (error instanceof AvatarError) {
    return json(error.status, { error: { code: error.code, message: error.message } }, error.headers)
  }
  return json(500, { error: { code: 'storage-failed', message: 'The local avatar could not be changed' } })
}

function assertSameOrigin(request) {
  const origin = request.headers.get('origin')
  if (origin !== null) {
    let parsed
    try {
      parsed = new URL(origin)
    } catch {
      throw new AvatarError(403, 'forbidden-origin', 'The request origin is not allowed')
    }
    if (parsed.origin !== new URL(request.url).origin) {
      throw new AvatarError(403, 'forbidden-origin', 'The request origin is not allowed')
    }
  }
  const site = request.headers.get('sec-fetch-site')
  if (site !== null && site !== 'same-origin' && site !== 'none') {
    throw new AvatarError(403, 'forbidden-origin', 'Cross-site writes are not allowed')
  }
}

async function readJson(request) {
  const type = (request.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase()
  if (type !== 'application/json') {
    throw new AvatarError(415, 'unsupported-media-type', 'Use application/json for avatar changes')
  }
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) > MAX_REQUEST_BYTES) {
    throw new AvatarError(413, 'file-too-large', 'The request is too large')
  }
  if (request.body === null) throw new AvatarError(400, 'invalid-request', 'A JSON body is required')
  const reader = request.body.getReader()
  const chunks = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_REQUEST_BYTES) {
      await reader.cancel().catch(() => undefined)
      throw new AvatarError(413, 'file-too-large', 'The request is too large')
    }
    chunks.push(value)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
    return value
  } catch {
    throw new AvatarError(400, 'invalid-request', 'The request body is not valid JSON')
  }
}

/**
 * Build the two authenticated same-origin resources used by the Settings page.
 * @param {{ store: AvatarStore, notify: () => boolean, logger?: Console }} options
 */
export function createAvatarApi({ store, notify = () => false, logger = console, diagnostics = undefined }) {
  const diagnosticSnapshot = () => {
    if (typeof diagnostics !== 'function') return null
    try {
      const value = diagnostics()
      if (value === null || typeof value !== 'object') return null
      return {
        installed: value.installed === true,
        calls: Number.isFinite(value.calls) ? value.calls : 0,
        applied: Number.isFinite(value.applied) ? value.applied : 0,
      }
    } catch {
      return null
    }
  }
  const state = {
    async resource(request) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return json(405, { error: { code: 'method-not-allowed', message: 'Use GET for avatar state' } }, { allow: 'GET, HEAD' })
      }
      return json(200, { avatar: store.avatar, diagnostics: diagnosticSnapshot() })
    },
  }
  const avatar = {
    async resource(request) {
      try {
        if (request.method === 'POST') {
          assertSameOrigin(request)
          const body = await readJson(request)
          const next = await store.setAvatar(body)
          const baseline = diagnosticSnapshot()
          let liveUpdate = false
          try {
            liveUpdate = notify() === true
          } catch (error) {
            logger.warn?.(`desktop-change-avatar: account refresh notification failed: ${error?.message ?? error}`)
          }
          return json(200, { avatar: next.avatar, liveUpdate, baseline })
        }
        if (request.method === 'DELETE') {
          assertSameOrigin(request)
          const hadAvatar = store.avatar !== null
          const next = await store.clearAvatar()
          const baseline = diagnosticSnapshot()
          let liveUpdate = false
          if (hadAvatar) {
            try {
              liveUpdate = notify() === true
            } catch (error) {
              logger.warn?.(`desktop-change-avatar: account refresh notification failed: ${error?.message ?? error}`)
            }
          }
          return json(200, { avatar: next.avatar, liveUpdate, baseline })
        }
        return json(405, { error: { code: 'method-not-allowed', message: 'Use POST or DELETE for the local avatar' } }, { allow: 'POST, DELETE' })
      } catch (error) {
        if (!(error instanceof AvatarError) || error.status >= 500) {
          logger.warn?.(`desktop-change-avatar: request failed: ${error?.message ?? error}`)
        }
        return errorResponse(error)
      }
    },
  }
  return { state, avatar }
}

/**
 * Adapt one Fetch-style resource to DSH's Node request handler shape.
 *
 * DSH's `resource` routes accept only GET and HEAD and construct a bodyless
 * Request (see dsh-host-webserver `serveResource`). Avatar changes need POST
 * and DELETE with a JSON body, so those routes use `handler` instead. This
 * adapter reads the Node body within the same limit as the Web handler and
 * hands a real Request to the validated `createAvatarApi` resource.
 */
export function createNodeRouteHandler(resource, logger = console) {
  return async function handleNodeRequest(req, res) {
    try {
      const method = typeof req.method === 'string' ? req.method : 'GET'
      const host = typeof req.headers?.host === 'string' && req.headers.host !== ''
        ? req.headers.host
        : '127.0.0.1'
      let url
      try {
        url = new URL(req.url ?? '/', `http://${host}`)
      } catch {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: { code: 'invalid-request', message: 'The request URL is invalid' } }))
        return
      }
      const headers = new Headers()
      for (const [name, raw] of Object.entries(req.headers ?? {})) {
        if (raw === undefined) continue
        for (const value of Array.isArray(raw) ? raw : [raw]) headers.append(name, String(value))
      }
      let body
      if (method !== 'GET' && method !== 'HEAD') {
        const declared = Number(headers.get('content-length'))
        if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
          req.resume?.()
          res.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ error: { code: 'file-too-large', message: 'The request is too large' } }))
          return
        }
        const chunks = []
        let total = 0
        for await (const chunk of req) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          total += bytes.length
          if (total > MAX_REQUEST_BYTES) {
            req.resume?.()
            res.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
            res.end(JSON.stringify({ error: { code: 'file-too-large', message: 'The request is too large' } }))
            return
          }
          chunks.push(bytes)
        }
        if (total > 0) body = Buffer.concat(chunks)
      }
      const request = new Request(url, { method, headers, body })
      const response = await resource(request)
      res.statusCode = response.status
      response.headers.forEach((value, name) => res.setHeader(name, value))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      logger.warn?.(`desktop-change-avatar: route adapter failed: ${error?.message ?? error}`)
      if (!res.headersSent) {
        res.statusCode = 500
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(JSON.stringify({ error: { code: 'storage-failed', message: 'The local avatar could not be changed' } }))
      } else {
        res.end()
      }
    }
  }
}

function notifyAccountPresentation(ctx, logger) {
  const account = ctx.get('deepseekAccount')
  if (account === undefined || account === null || typeof account.changed !== 'function') return false
  try {
    // The built-in account client listens to its watcher stream. A snapshot
    // notification makes it reread the profile through our wrapped getProfile.
    account.changed('snapshot')
    return true
  } catch (error) {
    logger.warn?.(`desktop-change-avatar: could not ask the account view to refresh: ${error?.message ?? error}`)
    return false
  }
}

/** Cordis Host entry point. */
export async function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  const store = new AvatarStore(resolveStatePath(config), { logger })
  await store.load()
  const notify = () => notifyAccountPresentation(ctx, logger)
  const overrideStats = { installed: false, calls: 0, applied: 0 }
  const api = createAvatarApi({ store, notify, logger, diagnostics: () => overrideStats })

  ctx.effect(() => {
    const disposers = []
    try {
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/state`,
        auth: 'required',
        resource: api.state.resource,
      }))
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/avatar`,
        auth: 'required',
        // Resource routes accept GET/HEAD only; body-bearing changes need a Node handler.
        handler: createNodeRouteHandler(api.avatar.resource, logger),
      }))
    } catch (error) {
      for (const dispose of disposers.reverse()) dispose()
      throw error
    }
    return () => {
      for (const dispose of disposers.reverse()) {
        try { dispose() } catch (error) { logger.warn?.(`desktop-change-avatar: route cleanup failed: ${error?.message ?? error}`) }
      }
    }
  }, 'desktop-change-avatar: local API')

  const restore = installAccountAvatarOverride(ctx, () => store.avatar?.dataUrl ?? null, logger, overrideStats)
  ctx.effect(() => restore, 'desktop-change-avatar: account profile override')
}
