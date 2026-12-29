// The page's files as the server's policy needs them: no HTML made from strings (Trusted Types
// refuses it), nothing inline, every file the page names there, and the phone's every colour icon.

import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'
import { test } from 'node:test'
import { FLUENT } from '../lib/fluent.js'
import { ROOT } from './support.mjs'

const WEB = join(ROOT, 'web')
// Every script of the page, in its folders too (views/, lib/edits/), but not its tests.
function scriptsIn(dir, prefix = '') {
  return readdirSync(join(WEB, dir)).flatMap(f => {
    const rel = prefix + f
    if (['test', 'e2e', 'fonts', 'logos', 'css'].includes(rel)) return []
    if (statSync(join(WEB, dir, f)).isDirectory()) return scriptsIn(join(dir, f), `${rel}/`)
    return f.endsWith('.js') ? [rel] : []
  })
}
const scripts = scriptsIn('.')

test('no script makes HTML from a string or runs one', () => {
  for (const file of scripts) {
    const text = readFileSync(join(WEB, file), 'utf8')
    for (const bad of [/\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /\beval\(/, /new Function\(/, /setTimeout\(\s*['"`]/]) {
      assert.doesNotMatch(text, bad, `${file}: ${bad}`)
    }
  }
})

test('the page names only its own files, none inline, and each is there', () => {
  const html = readFileSync(join(WEB, 'index.html'), 'utf8')
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline script')
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, 'no inline style or handler')
  const named = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1])
  assert.ok(named.length >= 4)
  for (const path of named) {
    assert.match(path, /^\/xrnwal\//, path)
    assert.ok(existsSync(join(WEB, path.slice('/xrnwal/'.length))), path)
  }
  const css = readFileSync(join(WEB, 'style.css'), 'utf8')
  for (const [, path] of css.matchAll(/url\("([^"]+)"\)/g)) assert.ok(existsSync(join(WEB, path)), path)
  assert.match(readFileSync(join(WEB, 'fonts', 'README.md'), 'utf8'), /MiSans by Xiaomi/, "the font's licence goes with it")
})

test("every colour icon the phone draws, the page draws", () => {
  const kotlin = readFileSync(join(ROOT, 'app/src/main/java/com/xern/xrnwal/ui/FluentArt.kt'), 'utf8')
  const keys = [...kotlin.matchAll(/"([^"]+)" to R\.drawable\.fe_([0-9a-f_]+)/g)]
  assert.ok(keys.length > 100)
  for (const [, emoji, name] of keys) {
    const key = [...emoji].map(c => c.codePointAt(0).toString(16)).join('_')
    assert.equal(key, name, emoji)
    assert.ok(FLUENT[key]?.length > 0, `${emoji} (${name})`)
  }
  assert.equal(Object.keys(FLUENT).length, keys.length)
})

test('the imports between the page files resolve', async () => {
  for (const file of scripts.filter(f => f.startsWith('lib/'))) await import(join(WEB, file))
  for (const file of scripts) {
    const text = readFileSync(join(WEB, file), 'utf8')
    for (const [, path] of text.matchAll(/from '(\.[^']+)'/g)) {
      const dir = file.includes('/') ? join(WEB, file.slice(0, file.lastIndexOf('/'))) : WEB
      assert.ok(existsSync(join(dir, path)), `${file}: ${path}`)
    }
  }
})

test('index.html asks for every script app.js imports, and for no other', () => {
  const wanted = new Set(['app.js'])
  for (const file of wanted) {
    const text = readFileSync(join(WEB, file), 'utf8')
    for (const [, path] of text.matchAll(/\b(?:from|import) '(\.[^']+)'/g)) wanted.add(posix.join(posix.dirname(file), path))
  }
  wanted.delete('app.js')
  const html = readFileSync(join(WEB, 'index.html'), 'utf8')
  const asked = [...html.matchAll(/<link rel="modulepreload" href="\/xrnwal\/([^"]+)">/g)].map(m => m[1])
  assert.deepEqual(asked, [...wanted].sort(), 'a line for each in index.html, by name')
})
