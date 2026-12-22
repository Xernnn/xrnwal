// The Guide's text and made-up wallet: one text with the phone, every page and picture it names there,
// and the search, as app/src/test's GuideTest has it for the phone.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { onLaptop, searchGuide } from '../lib/guide.js'
import { guideDoc, SAM, SHARED, SPLIT } from '../lib/guide-wallet.js'
import { hasUnsafeNumber, readOnlyReason } from '../lib/doc.js'
import { dayOf } from '../lib/periods.js'
import { Wallet, billDay } from '../lib/wallet.js'

const WEB = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const text = readFileSync(join(WEB, 'guide.json'), 'utf8')
const guide = onLaptop(JSON.parse(text))
const steps = guide.chapters.flatMap(c => c.steps)

test('the page and the phone share one text', () => {
  assert.equal(readFileSync(join(WEB, '../app/src/main/assets/guide.json'), 'utf8'), text)
})

test('every link opens a page', () => {
  const routes = new Set(readdirSync(join(WEB, 'views')).flatMap(f => {
    const code = readFileSync(join(WEB, 'views', f), 'utf8')
    const at = code.indexOf('export const routes')
    return at < 0 ? [] : [...code.slice(at).matchAll(/^ {2}'?([a-z-]*)'?: \{/gm)].map(m => m[1])
  }))
  assert.ok(routes.has('') && routes.has('tax-labels') && routes.has('guide'))
  const links = [...steps.map(s => s.link).filter(l => l !== null), ...guide.features.flatMap(g => g.items.map(i => i.link))]
  assert.ok(links.length > 80)
  const inside = new Set(['accounts/new', 'analysis/duplicates'])
  for (const link of links) assert.ok(link === 'add' || link === 'add:transfer' || inside.has(link) || routes.has(link), link)
})

test('every step has its words and a picture', () => {
  const code = readFileSync(join(WEB, 'views/guide.js'), 'utf8')
  const list = code.slice(code.indexOf('export const PICTURES'), code.indexOf('let sample'))
  const pictures = new Set([...list.matchAll(/^ {2}(\w+): /gm)].map(m => m[1]))
  for (const s of steps) {
    assert.ok(s.words?.length > 20, s.title)
    assert.ok(s.pic ? pictures.has(s.pic) : s.icon, `${s.title}: ${s.pic}`)
  }
  const used = new Set(steps.map(s => s.pic))
  assert.deepEqual([...pictures].filter(p => !used.has(p)), [], 'pictures no step shows')
})

test("the phone's own chapters are left out", () => {
  const ids = guide.chapters.map(c => c.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.includes('analysis') && !ids.includes('notices') && !ids.includes('lock'))
  assert.ok(guide.features.every(g => g.items.length && g.items.every(i => i.link !== undefined)))
})

test('search looks through chapters and features', () => {
  assert.deepEqual(searchGuide(guide, 'supermarket  SPLIT').chapters.map(c => c.id), ['splitting'])
  assert.deepEqual(searchGuide(guide, 'entered twice').features.flatMap(g => g.items.map(i => i.link)), ['analysis/duplicates'])
  assert.equal(searchGuide(guide, '  '), guide)
  assert.deepEqual(searchGuide(guide, 'zzzz'), { chapters: [], features: [] })
})

test('the made-up wallet is whole on any day', () => {
  for (const day of [dayOf(2026, 1, 1), dayOf(2026, 12, 23), dayOf(2028, 2, 29), dayOf(2026, 3, 31)]) {
    const doc = guideDoc(day)
    assert.equal(readOnlyReason(doc, JSON.stringify(doc)), null)
    assert.ok(!hasUnsafeNumber(JSON.stringify(doc)))
    const w = new Wallet(doc)
    assert.equal(new Set(doc.bills.map(b => b.id)).size, doc.bills.length)
    assert.ok(w.bills.every(b => billDay(b) <= day))
    assert.equal(doc.billParts.reduce((n, p) => n + p.amountCents, 0), w.billById.get(SPLIT).amountCents)
    assert.ok(w.billById.has(SHARED))
    assert.equal(w.balance(w.personById.get(SAM)), 3000)
  }
})
