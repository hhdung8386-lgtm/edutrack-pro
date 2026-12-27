import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { assetUrlsToRefresh, claimChunkReload, isChunkLoadError } from '../src/lib/chunkReload.ts'
import { installDomMutationGuard } from '../src/lib/domMutationGuard.ts'

test('recognises missing-file errors of Chrome, Firefox and Safari, not ordinary errors', () => {
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js')), true)
  assert.equal(isChunkLoadError(new TypeError('error loading dynamically imported module: https://x/assets/a.js')), true)
  assert.equal(isChunkLoadError(new TypeError("'text/html' is not a valid JavaScript MIME type.")), true)
  assert.equal(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'name')")), false)
  assert.equal(isChunkLoadError(null), false)
})

test('reloads at most once a minute and never without a stored mark', () => {
  const data = new Map<string, string>()
  const store = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
  assert.equal(claimChunkReload(1_000_000, store), true)
  assert.equal(claimChunkReload(1_030_000, store), false)
  assert.equal(claimChunkReload(1_061_000, store), true)
  assert.equal(claimChunkReload(1, { getItem: () => null, setItem: () => { throw new Error('blocked') } }), false)
})

test('DOM guard ignores nodes moved by a translator and keeps normal operations', () => {
  const calls: unknown[][] = []
  const proto = {
    removeChild(child: unknown) { calls.push(['remove', child]); return child },
    insertBefore(node: unknown, ref: unknown) { calls.push(['insert', node, ref]); return node },
  }
  installDomMutationGuard(proto as unknown as Node)
  const parent = Object.create(proto)
  const font = { parentNode: parent, nodeName: 'FONT' }
  const moved = { parentNode: font }
  const own = { parentNode: parent }
  const warn = console.warn
  console.warn = () => {}
  try {
    assert.equal(parent.removeChild(moved), moved)
    assert.deepEqual(calls.splice(0), [['remove', font]])
    const elsewhere = { parentNode: { parentNode: parent, nodeName: 'DIV' } }
    assert.equal(parent.removeChild(elsewhere), elsewhere)
    assert.equal(calls.length, 0)
    parent.removeChild(own)
    parent.insertBefore('new', own)
    parent.insertBefore('new', moved)
    parent.insertBefore('new', { parentNode: null })
    parent.insertBefore('new', null)
  } finally { console.warn = warn }
  assert.deepEqual(calls, [['remove', own], ['insert', 'new', own], ['insert', 'new', font], ['insert', 'new', null], ['insert', 'new', null]])
})

test('messages are actually mounted, and missing assets are not answered with the HTML page', () => {
  assert.match(readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8'), /<ToastContainer \/>/)
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
  const source = new RegExp(`^${vercel.rewrites[0].source}$`)
  assert.equal(source.test('/assets/old.js'), false)
  assert.equal(source.test('/admin/students/fixed'), true)
  assert.equal(source.test('/'), true)
})

test('a broken file kept by the browser is fetched again, and only files of this site', () => {
  const origin = 'https://lms.test'
  assert.deepEqual(
    assetUrlsToRefresh(
      `Failed to fetch dynamically imported module: ${origin}/assets/b1/LoginPage-x.js`,
      [`${origin}/assets/b1/eye-x.js`, `${origin}/assets/b1/LoginPage-x.js`, `${origin}/manifest.json`, 'https://other.test/assets/a.js'],
      origin,
    ),
    [`${origin}/assets/b1/LoginPage-x.js`, `${origin}/assets/b1/eye-x.js`],
  )
  assert.deepEqual(assetUrlsToRefresh('Importing a module script failed.', [], origin), [])
})

test('every build keeps its files in its own folder so an old file name never comes back', () => {
  const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
  for (const key of ['entryFileNames', 'chunkFileNames', 'assetFileNames']) {
    assert.ok(config.includes(`${key}: \`assets/\${APP_BUILD_ID}/`), key)
  }
})
