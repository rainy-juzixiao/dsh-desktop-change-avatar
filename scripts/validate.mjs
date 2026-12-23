import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const read = (relative) => readFileSync(path.join(root, relative), 'utf8')
const fail = (message) => { throw new Error(message) }
const assert = (condition, message) => { if (!condition) fail(message) }

const pkg = JSON.parse(read('package.json'))
assert(pkg.name === '@local/desktop-change-avatar', 'unexpected package name')
assert(/^1\.\d+\.\d+$/.test(pkg.version), 'unexpected package version')
assert(pkg.license === 'MIT', 'missing MIT license declaration')
assert(pkg.type === 'module', 'package must be ESM')
assert(pkg.engines?.dsh === '^0.3.0-rc.4', 'engines.dsh must match the tested release line')
assert(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'missing bundle patch declaration')
assert(pkg.dsh?.client?.platform === 'web', 'client platform must be web')
assert(Array.isArray(pkg.dsh?.client?.inject) && pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings-general'), 'client must order after the settings shell')
for (const key of ['.', './client', './icon', './locale/*.json']) {
  assert(typeof pkg.exports?.[key] === 'string', `missing export ${key}`)
}
for (const relative of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'README.zh.md', 'VERIFICATION.md', 'LICENSE', 'locale/en.json', 'locale/zh.json', 'tests/host.test.mjs', 'tests/fixtures.mjs']) {
  assert(existsSync(path.join(root, relative)) && statSync(path.join(root, relative)).isFile(), `missing required file ${relative}`)
}
for (const entry of pkg.files) {
  if (entry.includes('*')) {
    const directory = path.join(root, path.dirname(entry))
    assert(existsSync(directory), `files pattern has no directory: ${entry}`)
  } else {
    assert(existsSync(path.join(root, entry)), `files entry does not exist: ${entry}`)
  }
}

const patch = read('cordis.patch.yml')
assert(patch.includes('- id: desktop-change-avatar'), 'patch must insert the desktop-change-avatar row')
assert(patch.includes("name: '@local/desktop-change-avatar'"), 'patch must reference the package name')

const icon = read('icon.svg')
assert(/<svg[^>]*\bwidth="36"[^>]*\bheight="36"[^>]*\bviewBox="0 0 36 36"/.test(icon), 'icon must use the 36px artwork canvas')
assert(!/<(?:script|style|image|foreignObject|text)\b|\son\w+=|href=["']https?:/i.test(icon), 'icon contains disallowed active, text, or remote markup')
assert(!/currentColor/i.test(icon), 'icon should stay readable as a standalone image')
assert(Buffer.byteLength(icon) <= 256 * 1024, 'icon exceeds the 256 KiB limit')
assert((icon.match(/id="desktop-change-avatar-portrait"/g) || []).length === 1 && icon.includes('url(#desktop-change-avatar-portrait)'), 'icon gradient reference must be local and used')

for (const locale of ['en', 'zh']) {
  const data = JSON.parse(read(`locale/${locale}.json`))
  assert(typeof data.meta?.title === 'string' && data.meta.title.length > 0, `locale ${locale} lacks title`)
  assert(typeof data.meta?.description === 'string' && data.meta.description.length > 40, `locale ${locale} lacks a useful description`)
  assert(!('detail' in data.meta), `locale ${locale} declares a detail document that is not shipped`)
}

const client = read('client.js')
assert(client.includes("id: '@local/desktop-change-avatar'"), 'client module id must equal the package name')
assert(!/require\(['"]@deepseek-ai\//.test(client), 'client must not import Harness Client packages')
assert(client.includes("ctx.slots.inject('settings.section'"), 'client must register its Settings section')
assert(client.includes("id: SECTION_ID"), 'client section id must stay shared with its icon')
assert(client.includes("if (!('dshDesktop' in globalThis)) return"), 'client UI must be desktop-only')
assert(!/document\.body|document\.querySelector|innerHTML|outerHTML|appendChild\(/.test(client), 'client must not mutate DOM outside its component')
assert(client.includes("window.addEventListener('keydown', onKeyDown, true)"), 'restore confirmation must handle Escape in the capture phase')
assert(/autoFocus:\s*true[^\n]*onClick:\s*cancelRemove/.test(client), 'restore confirmation must initially focus Cancel')
assert(!/autoFocus:\s*true[^\n]*onClick:\s*remove/.test(client), 'restore confirmation must not initially focus the destructive action')
assert(client.includes("'aria-describedby': REMOVE_WARNING_ID") && client.includes("'aria-labelledby': REMOVE_TITLE_ID"), 'restore confirmation must associate its title and warning')
assert(client.includes('ref: feedbackRef') && client.includes('tabIndex: -1'), 'feedback must be focusable for status announcements')
new vm.Script(client, { filename: 'client.js' })

function readDictionary(name, nextName) {
  const start = client.indexOf(`    const ${name} = {`)
  const next = client.indexOf(`    const ${nextName} =`, start + 1)
  assert(start >= 0 && next > start, `could not locate dictionary ${name}`)
  const literal = client.slice(client.indexOf('{', start), next).trim()
  return vm.runInNewContext(`(${literal})`, Object.create(null), { timeout: 500 })
}
const en = readDictionary('en', 'zh')
const zh = readDictionary('zh', 'CSS')
const enKeys = Object.keys(en).sort()
const zhKeys = Object.keys(zh).sort()
assert(JSON.stringify(enKeys) === JSON.stringify(zhKeys), 'English and Chinese UI dictionaries have different keys')
const placeholders = (text) => [...text.matchAll(/\{([A-Za-z]+)\}/g)].map((match) => match[1]).sort()
for (const key of enKeys) {
  assert(typeof en[key] === 'string' && en[key].length > 0, `empty English UI string: ${key}`)
  assert(typeof zh[key] === 'string' && zh[key].length > 0, `empty Chinese UI string: ${key}`)
  assert(JSON.stringify(placeholders(en[key])) === JSON.stringify(placeholders(zh[key])), `placeholder mismatch: ${key}`)
}

const cssStart = client.indexOf('    const CSS = `')
const cssEnd = client.indexOf('`\n\n    const ERROR_KEYS', cssStart)
assert(cssStart >= 0 && cssEnd > cssStart, 'could not locate client CSS')
const css = client.slice(cssStart + '    const CSS = `'.length, cssEnd)
assert(!/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(css), 'component chrome must inherit theme tokens instead of literal colors')
assert(!/--dsw-(?!alias-|radius-)/.test(css), 'client CSS uses an unexpected design-token family')
assert(/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(css), 'client CSS should respect reduced motion')

const host = read('index.js')
assert(!/console\.log\(/.test(host), 'host must not log requests or avatar data')
assert(!/eval\(|new Function\(/.test(host), 'host must not evaluate input')
assert(!/password|authorization:/i.test(host), 'host must not handle account credentials')

console.log(`validation OK: ${enKeys.length} UI strings in each locale, icon ${Buffer.byteLength(icon)} bytes, ${pkg.files.length} package file patterns`)
