// The Guide in headless Chromium against the real server on a throwaway folder: every chapter's
// pictures are drawn, from the made-up wallet and never this one; the wallet stored is untouched by
// looking at them; Try it opens what it names; a chapter read to its end is ticked and stays so; search
// finds chapters and features; and the editor opened over a chapter is the real one.
//
//     node --test web/e2e/guide.e2e.mjs

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { onLaptop } from '../lib/guide.js'
import { nextDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const chapters = onLaptop(JSON.parse(readFileSync(new URL('../guide.json', import.meta.url), 'utf8'))).chapters
let server
let browser
let page
const doc = nextDoc(Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000))

before(async () => {
  server = await startServer()
  browser = await launch()
  await server.phonePut(doc)
  page = await browser.newPage()
  await page.zone('Pacific/Guam')
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const open = async (hash, ready) => {
  await page.eval(`location.hash = ${JSON.stringify(hash)}`)
  await page.waitFor(ready, hash)
}
const title = text => `document.querySelector(".page-head .title")?.textContent === ${JSON.stringify(text)}`
const press = text => page.eval(`[...document.querySelectorAll("button")].find(b => b.textContent === ${JSON.stringify(text)}).click()`)

test('the Guide is the first tile in Mine', async () => {
  await open('#/mine', 'document.querySelector(".mine-tile")')
  assert.equal(await page.eval('document.querySelector(".mine-tile").textContent'), 'Guide')
  await page.click('.mine-tile')
  await page.waitFor(`document.querySelectorAll(".guide-chapter").length === ${chapters.length}`, 'the chapters')
})

test('every chapter draws its pictures, from the made-up wallet, and nothing is written', async () => {
  const before = JSON.stringify(server.stored())
  for (const chapter of chapters) {
    await open(`#/guide/${chapter.id}`, title(chapter.title))
    const drawn = await page.eval(`[...document.querySelectorAll(".guide-picture")].map(p => ({
      name: p.dataset.picture, inert: p.inert, height: p.offsetHeight,
      text: p.shadowRoot.textContent, inside: p.shadowRoot.querySelector(".guide-inner").firstElementChild.getBoundingClientRect().height }))`)
    assert.deepEqual(drawn.map(d => d.name), chapter.steps.map(s => s.pic).filter(Boolean), chapter.id)
    for (const d of drawn) {
      assert.ok(d.inert && d.height > 40 && d.inside > 20, d.name)
      assert.doesNotMatch(d.text, /Flat white|Noodles with|Dong wallet|Bitcoin/, `${d.name} shows this wallet's own`)
    }
  }
  assert.equal(JSON.stringify(server.stored()), before)
  assert.deepEqual(page.errors, [])
})

test('on the 1st of a month the pictures are all there, yesterday having been in another', async () => {
  const now = new Date(Date.now() + 10 * 3600 * 1000)
  const ahead = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, now.getUTCHours()) - now.getTime()
  await page.eval(`(() => { const Real = Date; window.Date = class extends Real {
    constructor(...a) { a.length ? super(...a) : super(Real.now() + ${ahead}) }
    static now() { return Real.now() + ${ahead} } } })()`)
  for (const chapter of chapters) {
    await open(`#/guide/${chapter.id}`, title(chapter.title))
    assert.deepEqual(await page.eval('[...document.querySelectorAll(".guide-picture")].map(p => p.dataset.picture)'), chapter.steps.map(s => s.pic).filter(Boolean), chapter.id)
  }
  assert.deepEqual(page.errors, [])
  await page.eval('window.before = true; location.reload()').catch(() => {})
  await page.waitFor('!window.before', 'the page again')
})

test('Try it opens the page, or the real editor over the chapter', async () => {
  await open('#/guide/budgets', title('Budgets'))
  await press('Try it')
  await page.waitFor('location.hash === "#/budget"', 'the budget')
  await open('#/guide/transfers', title('Transfers and fees'))
  await press('Try it')
  await page.waitFor('document.querySelector(".editor-veil .editor.is-transfer")', 'the editor')
  // The keys type into the real one, whatever pictures of it lie under it.
  await page.press('7')
  assert.equal(await page.eval('document.querySelector(".editor-veil .amount-text").textContent'), '7')
  await page.press('Backspace')
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
})

test('a chapter read to its end is ticked, also after a reload', async () => {
  await open(`#/guide/${chapters[0].id}`, title(chapters[0].title))
  await press(`Next: ${chapters[1].title}`)
  await page.waitFor(title(chapters[1].title), 'the next chapter')
  await open('#/guide', 'document.querySelector(".guide-done")')
  await page.eval('window.before = true; location.reload()').catch(() => {})
  await page.waitFor('!window.before', 'the page again')
  await page.waitFor('document.querySelector(".guide-done")', 'the tick')
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".guide-done")].map(d => d.closest(".guide-chapter").dataset.chapter)'), [chapters[0].id])
})

test('search finds chapters and features, and a feature opens its page', async () => {
  await page.click('.guide-search')
  await page.type('tax')
  await page.waitFor('document.querySelectorAll(".guide-feature").length === 2', 'the features')
  assert.ok(await page.eval('[...document.querySelectorAll(".guide-chapter")].some(c => c.dataset.chapter === "tax")'))
  await page.click('.guide-feature')
  await page.waitFor('location.hash === "#/tax-labels"', 'Tax labels')
  assert.deepEqual(page.errors, [])
})
