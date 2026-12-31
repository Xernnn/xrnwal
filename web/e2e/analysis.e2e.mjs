// Analysis in headless Chromium against the real server on a throwaway folder, with the made-up year
// (web/test/sample.mjs's analysisDoc): the grid's figures against lib/analysis.js, its columns,
// figures, rows and filters, the keyboard, a cell's bills picked and changed at once with one Undo,
// picking on Home, saved views, duplicates and CSV, each checked on the page and in what the server
// stored.
//
//     node --test web/e2e/analysis.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { buildGrid, changeOf, changeText, defaultSpec, extrasOf, gridBills, gridRows, measureOf, specOf, stepColumn } from '../lib/analysis.js'
import { duplicatePairs, keeperOf, pairKey } from '../lib/bulk.js'
import { writeBills, writeCsv } from '../lib/csv.js'
import { emptyQuery } from '../lib/filter.js'
import { billDay, EXPENSE, Wallet } from '../lib/wallet.js'
import { analysisDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

let server
let browser
let page

before(async () => {
  server = await startServer()
  browser = await launch({ width: 1094, height: 862 })
  await server.phonePut(analysisDoc(today))
  page = await browser.newPage()
  await page.zone(ZONE)
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const doc = () => server.stored().data
const wallet = () => new Wallet(doc())
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const one = (selector, what = 'textContent') => page.eval(`document.querySelector(${JSON.stringify(selector)})?.${what} ?? null`)
const all = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.textContent)`)
const count = selector => page.eval(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
/** Waits until [check] of the stored wallet holds. */
async function stored(check, what) {
  const until = Date.now() + 5000
  for (;;) {
    if (check(doc())) return page.drawn()
    if (Date.now() > until) throw new Error(`the server never stored ${what}`)
    await settle(50)
  }
}
/** A real click on [selector] with the keys held: 'Control', 'Shift'. */
async function clickWith(selector, keys) {
  const b = await page.box(selector)
  const modifiers = keys.reduce((n, k) => n | { Alt: 1, Control: 2, Meta: 4, Shift: 8 }[k], 0)
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at, modifiers })
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1, modifiers })
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1, modifiers })
  await settle()
}
const menuItem = async label => {
  await page.waitFor('document.querySelector(".menu")', 'a menu')
  const i = await page.eval(`[...document.querySelectorAll(".menu .menu-item")].findIndex(b => b.textContent.trim() === ${JSON.stringify(label)})`)
  assert.ok(i >= 0, `no "${label}" in the menu`)
  await page.click(`.menu .menu-item:nth-of-type(${i + 1})`)
  await settle()
}
/** [text] typed into the open dialog's field, once it has the keyboard with its text selected, and Enter. */
async function answer(text) {
  await page.waitFor('document.querySelector(".sheet input") === document.activeElement', 'the dialog')
  await settle(150)
  await page.type(text)
  await page.press('Enter')
}
const toast = start => page.waitFor(`document.querySelector(".toast")?.textContent.startsWith(${JSON.stringify(start)})`, `the toast "${start}"`)
/** Analysis as it opens, every choice gone with a reload. */
async function fresh(hash = '#/analysis') {
  await page.eval(`location.hash = ${JSON.stringify(hash)}; location.reload()`)
  await settle(200)
  await page.waitFor('document.querySelector(".an-grid td.an-cell") || document.querySelector(".dup-list, .analysis .empty")', 'Analysis')
  await settle()
}

/** The grid lib/analysis.js works out for [spec] on the stored wallet. */
function expected(spec = {}) {
  const w = wallet()
  const s = { ...defaultSpec(), ...spec, query: { ...emptyQuery(), ...spec.query } }
  return { w, s, g: buildGrid(w, extrasOf(doc()), gridBills(w, s.query, today), s, today) }
}

/** The figures the page shows, row by row, with the column heads. */
async function shown() {
  return page.eval(`({
    heads: [...document.querySelectorAll('.an-grid thead th.an-col')].map(th => th.textContent),
    rows: [...document.querySelectorAll('.an-grid tbody tr')].map(tr => [tr.querySelector('th').textContent, ...[...tr.querySelectorAll('td .an-value')].map(v => v.textContent)]),
    totals: [...document.querySelectorAll('.an-grid tfoot td .an-value')].map(v => v.textContent)
  })`)
}

/** Picks [label] in the menu [button] opens. */
async function choose(button, label) {
  await page.click(button)
  await menuItem(label)
}

/** The same, from lib/analysis.js, as the page writes figures. */
function written({ w, s, g }) {
  const fig = acc => {
    const v = measureOf(acc, s.measure)
    if (v === 0 && acc.count === 0) return ''
    return s.measure === 'count' ? String(v) : w.plain(v)
  }
  return {
    heads: [...g.columns.map(c => c.label), 'Total'],
    rows: g.rows.map(r => [r.label, ...r.cells.map(fig), fig(r.total)]),
    totals: [...g.totals.map(fig), fig(g.grand)]
  }
}

test('Analysis opens from the side bar on the grid lib/analysis.js works out', async () => {
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  await page.click('.side .nav-item[href="#/analysis"]')
  await page.waitFor('document.querySelector(".an-grid td.an-cell")', 'the grid')
  assert.equal(await one('.nav-item.on .nav-label'), 'Analysis')
  const want = expected()
  assert.ok(want.g.rows.length >= 6)
  assert.deepEqual(await shown(), written(want))
  // The Total column is every bill's own part: what lib/wallet.js totals for the twelve months.
  assert.equal(want.g.grand.spend, want.g.totals.reduce((s, c) => s + c.spend, 0))
  // It opens on the column still going, against the same days of the one before it.
  const { w, g } = want
  const last = g.columns.length - 1
  const change = changeOf(g.rows[0].cells, last, 'spending')
  assert.match(g.columns[last].against, /^1(–\d+)? \w{3}$|^\w{3}( \d{4})?$/)
  assert.equal(await one('.an-read-change'), change.diff === 0 ? '' : [w.signed(change.diff), changeText(change), `vs ${g.columns[last].against}`].filter(Boolean).join('  '))
  // The saved views and Duplicates beside it.
  assert.deepEqual(await all('.an-chips .an-view-name'), ['Analysis', 'Food by week', 'Net by quarter', 'Duplicates'])
  assert.deepEqual(page.errors, [])
})

test('the columns, the figure, the rows and the filters change the grid', async () => {
  await fresh()
  await choose('.an-cols', 'Quarter')
  await choose('.an-measure', 'Count')
  await settle()
  assert.deepEqual(await shown(), written(expected({ cols: 'quarter', measure: 'count' })))
  await page.click('.an-rows')
  await menuItem('Account')
  assert.equal(await one('.an-rows'), 'Account')
  assert.deepEqual(await shown(), written(expected({ rows: 'account', cols: 'quarter', measure: 'count' })))
  // Tax labels are rows too, once the wallet has some.
  await page.click('.an-rows')
  await menuItem('Tax label')
  assert.deepEqual(await shown(), written(expected({ rows: 'tax', cols: 'quarter', measure: 'count' })))
  assert.deepEqual((await shown()).rows.map(r => r[0]), ['Work', 'No label'])
  // The Filter's pills, behind its button: Food (with Coffee and Noodles) only.
  assert.equal(await count('.an-filters'), 0)
  await page.click('.an-filter')
  await page.click('.filter-pills [data-pill=categories]')
  await page.waitFor('document.querySelector(".filter-pop [data-category=\\"1\\"]")', 'the categories')
  await page.click('.filter-pop [data-category="1"]')
  await page.press('Escape')
  await settle()
  assert.deepEqual(await shown(), written(expected({ rows: 'tax', cols: 'quarter', measure: 'count', query: { categories: [1] } })))
  // Average and net.
  await choose('.an-measure', 'Average')
  await settle()
  assert.deepEqual(await shown(), written(expected({ rows: 'tax', cols: 'quarter', measure: 'average', query: { categories: [1] } })))
  // The Filter's words, as it matches them.
  await page.click('.an-search input')
  await page.type('flat')
  await settle()
  assert.equal(await page.eval('document.activeElement.dataset.focus'), 'an-search', 'the field keeps the keyboard')
  assert.deepEqual(await shown(), written(expected({ rows: 'tax', cols: 'quarter', measure: 'average', query: { categories: [1], text: 'flat' } })))
  assert.notDeepEqual(await shown(), written(expected({ rows: 'tax', cols: 'quarter', measure: 'average', query: { categories: [1] } })))
  // Folded again, what narrows the grid stays in sight, and F opens the rest.
  await page.eval('document.activeElement.blur()')
  const seen = () => page.eval('[...document.querySelectorAll(".an-filters .filter-pill, .an-search")].filter(el => el.checkVisibility()).map(el => el.dataset.pill ?? el.dataset.when ?? "search")')
  assert.equal((await seen()).length, 10)
  await page.press('f')
  await settle()
  assert.deepEqual(await seen(), ['categories', 'search'])
  assert.equal(await page.eval('document.querySelector(".an-filter").classList.contains("on")'), true)
  await page.press('f')
  await settle()
  assert.equal((await seen()).length, 10)
  assert.deepEqual(page.errors, [])
})

test("the grid's first figures come right under one row of controls", async () => {
  // Four rows, some twenty buttons, stood over it: tabs for the columns and the figures, and every filter.
  await fresh()
  const over = await page.eval(`(() => {
    const top = document.querySelector('.an-card').getBoundingClientRect().top
    const els = [...document.querySelectorAll('.an-main button, .an-main input')].filter(el => el.checkVisibility() && el.getBoundingClientRect().bottom <= top)
    return { rows: new Set(els.map(el => Math.round(el.getBoundingClientRect().top + el.offsetHeight / 2))).size, controls: els.length, top }
  })()`)
  assert.deepEqual([over.rows, over.controls], [1, 6])
  assert.ok(over.top < 180, `the card starts at ${over.top}`)
  assert.deepEqual(page.errors, [])
})

test('the keyboard walks the grid, Enter opens a cell\'s bills and Escape closes them', async () => {
  await fresh()
  const { g } = expected()
  const n = g.columns.length
  // The keyboard starts on the latest column of the first row.
  await page.eval('document.querySelector(".an-grid td[tabindex=\\"0\\"]").focus()')
  const at = () => page.eval('({ r: Number(document.activeElement.dataset.r), c: Number(document.activeElement.dataset.c) })')
  assert.deepEqual(await at(), { r: 0, c: n - 1 })
  await page.press('ArrowDown')
  await page.press('ArrowLeft')
  assert.deepEqual(await at(), { r: 1, c: n - 2 })
  await page.press('End')
  assert.deepEqual(await at(), { r: 1, c: n })
  await page.press('ArrowLeft')
  // The readout names the cell the keyboard is on.
  const row = g.rows[1]
  assert.equal(await one('.an-read-name'), `${row.label} · ${g.columns[n - 1].label}`)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".an-bills .bill-row")', 'the cell\'s bills')
  const ids = await page.eval('[...document.querySelectorAll(".an-bills .bill-row")].map(r => Number(r.dataset.bill))')
  assert.deepEqual(ids, row.cells[n - 1].ids)
  assert.equal(await one('.an-bills-title'), `${row.label} · ${g.columns[n - 1].label}`)
  // The keyboard stays on the cell; Escape closes its bills.
  assert.deepEqual(await at(), { r: 1, c: n - 1 })
  await page.press('Escape')
  await settle()
  assert.equal(await count('.an-bills'), 0)
  // Off the grid, ← and → move the weeks, and T comes back to this one.
  await choose('.an-cols', 'Week')
  await page.eval('document.activeElement.blur()')
  const span = await one('.an-span-label')
  await page.press('ArrowLeft')
  await settle()
  assert.notEqual(await one('.an-span-label'), span)
  assert.deepEqual((await shown()).heads, written(expected({ cols: 'week', end: stepColumn(expected({ cols: 'week' }).g.columns.at(-1).period, -1) })).heads)
  await page.press('t')
  await settle()
  assert.equal(await one('.an-span-label'), span)
  assert.deepEqual(page.errors, [])
})

test('bills picked in a cell change at once, each Undo takes the change back whole', async () => {
  await fresh()
  const { g } = expected()
  const coffee = g.rows.findIndex(r => r.label === 'Coffee')
  const c = g.rows[coffee].cells.findLastIndex(cell => cell.count >= 3)
  assert.ok(c >= 0)
  await page.click(`.an-grid td[data-r="${coffee}"][data-c="${c}"]`)
  await page.waitFor('document.querySelectorAll(".an-bills .bill-row").length >= 3', 'the cell\'s bills')
  await settle(200)
  const ids = await page.eval('[...document.querySelectorAll(".an-bills .bill-row")].map(r => Number(r.dataset.bill))')
  // Ctrl picks one, Shift every bill up to another.
  await clickWith('.an-bills .bill-row[data-bill="' + ids[0] + '"]', ['Control'])
  assert.equal(await count('.bill-row.picked'), 1)
  assert.equal(await one('.pick-count'), '1 bill')
  await clickWith('.an-bills .bill-row[data-bill="' + ids[2] + '"]', ['Shift'])
  assert.equal(await one('.pick-count'), '3 bills')
  const picked = ids.slice(0, 3)
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".bill-row.picked")].map(r => Number(r.dataset.bill))'), picked)
  // A plain click still opens the bill, picking nothing.
  assert.equal(await count('.editor'), 0)

  // Tags: Family on all three, then Undo.
  const before = JSON.stringify(doc())
  await page.click('.pick-bar [data-action=tags]')
  await menuItem('+ Family')
  await stored(d => picked.every(id => d.billTags.some(t => t.billId === id && t.tagId === 2)), 'the tags')
  await toast('3 bills changed')
  await page.click('.toast-action')
  await stored(d => JSON.stringify(d.billTags) === JSON.stringify(JSON.parse(before).billTags), 'the tags taken off again')

  // Moved back two days: each bill's time kept, its day two earlier.
  const when = Object.fromEntries(picked.map(id => [id, wallet().billById.get(id).atMillis]))
  await page.click('.pick-bar [data-action=move]')
  await answer('-2')
  await stored(d => picked.every(id => d.bills.find(b => b.id === id).atMillis === when[id] - 2 * 86_400_000), 'the dates moved')
  await toast('3 bills moved')
  await page.click('.toast-action')
  await stored(d => picked.every(id => d.bills.find(b => b.id === id).atMillis === when[id]), 'the dates back')

  // Deleted, then back under their own ids.
  await page.click('.pick-bar [data-action=delete]')
  await stored(d => picked.every(id => !d.bills.some(b => b.id === id)), 'the bills deleted')
  await toast('3 bills deleted')
  assert.equal(await count('.pick-bar'), 0)
  await page.click('.toast-action')
  await stored(d => picked.every(id => d.bills.some(b => b.id === id)), 'the bills back')
  assert.equal(JSON.stringify(doc().bills), JSON.stringify(JSON.parse(before).bills))
  assert.deepEqual(page.errors, [])
})

test('on Home, Ctrl+A picks the period\'s bills, a category skips those it doesn\'t suit, Escape lets go', async () => {
  await page.eval('location.hash = "#/"')
  await page.waitFor('document.querySelector(".bill-row")', 'Home')
  await page.eval('document.activeElement.blur()')
  await page.press('a', ['Control'])
  await settle()
  // Every bill of the period, drawn yet or not.
  const ids = await page.eval('import("/xrnwal/select.js").then(m => m.pickedIds())')
  const w = wallet()
  const bills = ids.map(id => w.billById.get(id))
  const expenses = bills.filter(b => b.type === EXPENSE)
  assert.ok(expenses.length && expenses.length < bills.length, 'the month holds other bills too')
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".bill-row[data-bill]")].filter(r => !r.classList.contains("picked")).length'), 0)
  assert.ok(await count('.bill-row.picked') > 3)
  assert.equal(await one('.pick-count'), `${ids.length} bills`)
  await page.click('.pick-bar [data-action=category]')
  await page.waitFor('document.querySelector(".choice-list")', 'the categories')
  const i = await page.eval('[...document.querySelectorAll(".choice-list .choice")].findIndex(c => c.querySelector(".choice-label").textContent === "Food · Coffee")')
  await page.click(`.choice-list .choice:nth-child(${i + 1})`)
  await stored(d => expenses.every(b => d.bills.find(x => x.id === b.id).categoryId === 2), 'Coffee on the expenses')
  await toast(`${expenses.length} bills changed, ${bills.length - expenses.length} skipped`)
  assert.ok(bills.filter(b => b.type !== EXPENSE).every(b => doc().bills.find(x => x.id === b.id).categoryId === b.categoryId), 'the others unchanged')
  await page.click('.toast-action')
  await stored(d => expenses.every(b => d.bills.find(x => x.id === b.id).categoryId === b.categoryId), 'the categories back')
  await page.press('Escape')
  await settle()
  assert.equal(await count('.pick-bar'), 0)
  assert.equal(await count('.bill-row.picked'), 0)
  assert.deepEqual(page.errors, [])
})

test('the Filter\'s results and the Calendar\'s day pick bills too, and leaving lets go', async () => {
  // The Filter: Shift-click from the first result to the fourth, then a tax label on them.
  await page.eval('location.hash = "#/filter"')
  await page.waitFor('document.querySelectorAll(".filter-results .bill-row").length > 4', 'the results')
  await settle(200)
  const ids = await page.eval('[...document.querySelectorAll(".filter-results .bill-row")].map(r => Number(r.dataset.bill))')
  await clickWith(`.filter-results .bill-row[data-bill="${ids[0]}"]`, ['Control'])
  await clickWith(`.filter-results .bill-row[data-bill="${ids[3]}"]`, ['Shift'])
  assert.equal(await one('.pick-count'), '4 bills')
  const w = wallet()
  const suits = ids.slice(0, 4).filter(id => w.billById.get(id).type !== 2)
  const was = Object.fromEntries(suits.map(id => [id, doc().bills.find(b => b.id === id).taxId]))
  await page.click('.pick-bar [data-action=tax]')
  await page.waitFor('document.querySelector(".choice-list")', 'the labels')
  await page.click('.choice-list .choice:nth-child(3)')
  await stored(d => suits.every(id => d.bills.find(b => b.id === id).taxId === 2), 'the tax label')
  await page.click('.toast-action')
  await stored(d => suits.every(id => d.bills.find(b => b.id === id).taxId === was[id]), 'the labels as they were')
  // Another page: nothing stays picked.
  await page.eval('location.hash = "#/calendar"')
  await page.waitFor('document.querySelector(".cal-day.on")', 'the Calendar')
  assert.equal(await count('.pick-bar'), 0)
  // The Calendar: a day with bills, one of them picked with Ctrl.
  const day = billDay(w.billById.get(ids[0]))
  await page.click(`.cal-day[data-day="${day}"]`)
  await page.waitFor('document.querySelector(".cal-side .bill-row")', 'the day\'s bills')
  await settle(200)
  await clickWith('.cal-side .bill-row', ['Control'])
  assert.equal(await one('.pick-count'), '1 bill')
  assert.equal(await count('.editor'), 0)
  await page.click('.pick-close')
  assert.equal(await count('.pick-bar'), 0)
  assert.deepEqual(page.errors, [])
})

test('a grid is saved as a view, changed, renamed, moved and deleted with Undo', async () => {
  await fresh()
  await choose('.an-cols', 'Week')
  await page.click('.an-rows')
  await menuItem('Account')
  await page.click('.an-save')
  await answer('Cafes')
  await stored(d => d.views?.some(v => v.name === 'Cafes'), 'the view')
  const view = doc().views.find(v => v.name === 'Cafes')
  assert.deepEqual(specOf(view.spec), { ...defaultSpec(), rows: 'account', cols: 'week' })
  await page.waitFor(`location.hash === "#/analysis/${view.id}"`, 'the view open')
  assert.equal(await one('.page-head .title'), 'Cafes')
  assert.equal(await count('.an-save'), 0, 'nothing to save yet')
  // A change shows Save, which keeps it in the view.
  await choose('.an-measure', 'Count')
  await settle()
  await page.click('.an-save')
  await stored(d => specOf(d.views.find(v => v.id === view.id).spec).measure === 'count', 'the view changed')
  assert.deepEqual((await shown()), written(expected({ rows: 'account', cols: 'week', measure: 'count' })))
  // Renamed from its menu.
  await page.click('.page-head .icon-button[aria-label=More]')
  await menuItem('Rename')
  await answer('Coffee shops')
  await stored(d => d.views.find(v => v.id === view.id).name === 'Coffee shops', 'the new name')
  // Moved first with Alt and ←.
  await page.eval(`document.querySelector('.an-chips [data-id="${view.id}"]').focus()`)
  await page.press('ArrowLeft', ['Alt'])
  await page.press('ArrowLeft', ['Alt'])
  await stored(d => [...d.views].sort((a, b) => a.sort - b.sort)[0].id === view.id, 'the new order')
  // Deleted, back to the grid not saved, and Undo brings it back.
  await page.click('.page-head .icon-button[aria-label=More]')
  await menuItem('Delete')
  await stored(d => !d.views.some(v => v.id === view.id), 'the view deleted')
  await page.waitFor('location.hash === "#/analysis"', 'the grid not saved')
  await toast('Coffee shops deleted')
  await page.click('.toast-action')
  await stored(d => d.views.some(v => v.id === view.id && v.name === 'Coffee shops'), 'the view back')
  await page.waitFor(`document.querySelector('.an-chips [data-id="${view.id}"]')`, 'its chip')
  assert.deepEqual(page.errors, [])
})

test('Duplicates merge, keeping the bill with the photo, or are kept apart on this laptop', async () => {
  await fresh('#/analysis/duplicates')
  const pairs = duplicatePairs(wallet(), new Set())
  assert.ok(pairs.length >= 2)
  assert.equal(await count('.dup-pair'), pairs.length)
  assert.equal(await one('.an-chips [data-view=duplicates] .an-badge'), String(pairs.length))
  // The first: this month's coffee entered twice, one with a receipt.
  const [keep, drop] = keeperOf(wallet(), pairs[0].a, pairs[0].b)
  assert.ok(keep.photo)
  assert.equal(await one('.dup-pair:first-child .dup-bill.kept .bill-row', 'dataset.bill'), String(keep.id))
  const tags = new Set([...wallet().tagIdsOf(keep.id), ...wallet().tagIdsOf(drop.id)])
  await page.click('.dup-pair:first-child .dup-actions .solid')
  await stored(d => !d.bills.some(b => b.id === drop.id), 'the merge')
  assert.deepEqual(new Set(wallet().tagIdsOf(keep.id)), tags)
  await toast('Merged')
  assert.equal(await count('.dup-pair'), pairs.length - 1)
  await page.click('.toast-action')
  await stored(d => d.bills.some(b => b.id === drop.id), 'the bill back')
  await page.waitFor(`document.querySelectorAll(".dup-pair").length === ${pairs.length}`, 'the pair back')
  // Not duplicates: gone from the list, and still gone when the page opens again.
  const key = await one('.dup-pair:nth-child(2)', 'dataset.pair')
  assert.equal(key, pairKey(pairs[1].a.id, pairs[1].b.id))
  await page.click('.dup-pair:nth-child(2) .dup-actions .text-button')
  await settle()
  assert.equal(await count('.dup-pair'), pairs.length - 1)
  await fresh('#/analysis/duplicates')
  assert.equal(await count('.dup-pair'), pairs.length - 1)
  assert.equal(await page.eval(`document.querySelector('[data-pair="${key}"]') === null`), true)
  assert.equal(doc().bills.length, analysisDoc(today).bills.length, 'nothing written for that')
  assert.deepEqual(page.errors, [])
})

test('the grid and a cell\'s bills are saved as CSV', async () => {
  await fresh()
  await page.eval(`{
    window.__files = []
    const made = new Map()
    const create = URL.createObjectURL.bind(URL)
    URL.createObjectURL = blob => { const url = create(blob); made.set(url, blob); return url }
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push({ name: this.download, blob: made.get(this.href) }) }
  }`)
  // Read as written, its byte order mark too.
  const file = async () => page.eval('(async () => { const f = window.__files.at(-1); return f ? { name: f.name, text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(await f.blob.arrayBuffer()) } : null })()')
  await page.click('.an-export')
  const want = expected()
  const grid = await file()
  assert.match(grid.name, /^xrnwal-category-month-spending-\d{4}-\d\d-\d\d\.csv$/)
  assert.equal(grid.text, writeCsv(gridRows(want.g, want.s)))
  // A cell's bills, in the phone's CSV, oldest first as Export Data writes them.
  const r = want.g.rows.findIndex(row => row.label === 'Food')
  const c = want.g.columns.length - 1
  await page.click(`.an-grid td[data-r="${r}"][data-c="${c}"]`)
  await page.waitFor('document.querySelector(".an-bills")', 'the cell\'s bills')
  await settle(200)
  await page.click('.an-bills-head .icon-button[aria-label="Save as CSV"]')
  const bills = await file()
  const w = wallet()
  const cell = want.g.rows[r].cells[c].ids.map(id => w.billById.get(id))
  assert.equal(bills.text, writeBills(w, [...cell].reverse()))
  assert.ok(cell.every(b => billDay(b) >= want.g.columns[c].range.start))
  assert.deepEqual(page.errors, [])
})
