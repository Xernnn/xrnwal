// The financial year, tax labels, the tax pack and subscriptions (docs/next.md parts 4 and 5) in
// headless Chromium against the real server on a throwaway folder, with the made-up wallet of
// web/test/sample.mjs's nextDoc: real clicks and keys, each step checked on the page and in what the
// server stored.
//
//     node --test web/e2e/tax-subs.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { toBase } from '../lib/allocation.js'
import { applyQuery, emptyQuery } from '../lib/filter.js'
import { NO_FILTER, pointTitle, reportBills, trend } from '../lib/insights.js'
import { fyLabel, fyOf, fyRange, isoDay, periodRange, periodRules, plusMonths } from '../lib/periods.js'
import { NOT_ONE, subscriptionsOf, TRACKED } from '../lib/subscriptions.js'
import { packCsv, packName, receiptNames, taxPack } from '../lib/tax.js'
import { crc32 } from '../lib/zip.js'
import { EXPENSE, INCOME, Wallet } from '../lib/wallet.js'
import { nextDoc, receiptPng } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)
const RECEIPT = receiptPng()

let server
let browser
let page

before(async () => {
  server = await startServer()
  browser = await launch({ width: 1094, height: 862 })
  await server.phonePut(nextDoc(today))
  const put = await fetch(`${server.origin}/photos/receipt-1.png`, { method: 'PUT', headers: { Authorization: server.auth }, body: RECEIPT })
  assert.ok(put.ok, `photo PUT: ${put.status}`)
  page = await browser.newPage()
  await page.zone(ZONE)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".side")', 'the page')
  // Downloads are caught here, never saved: each file's name and bytes are kept to be read.
  await page.eval(`{
    window.__files = []
    const made = new Map()
    const create = URL.createObjectURL.bind(URL)
    URL.createObjectURL = blob => { const url = create(blob); made.set(url, blob); return url }
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push({ name: this.download, blob: made.get(this.href) }) }
  }`)
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const stored = () => server.stored().data
const settingsOf = doc => (typeof doc.settings === 'string' ? JSON.parse(doc.settings) : doc.settings)
const q = selector => JSON.stringify(selector)
const one = selector => page.eval(`document.querySelector(${q(selector)})?.textContent ?? null`)
const has = selector => page.eval(`!!document.querySelector(${q(selector)})`)
const pause = ms => new Promise(r => setTimeout(r, ms))

/** Waits until the stored copy passes [check], the page having written it. */
async function storedWhen(check, what) {
  const until = Date.now() + 10_000
  for (;;) {
    const doc = stored()
    if (check(doc)) return page.drawn().then(() => doc)
    if (Date.now() > until) throw new Error(`timed out waiting for the copy: ${what}`)
    await pause(50)
  }
}

async function open(hash, ready) {
  await page.eval(`location.hash = ${q(hash)}`)
  await page.waitFor(ready, hash)
  await pause(80)
}

/** The menu a right-click on [selector] opens, then its item [label]. */
async function fromMenu(selector, label, button = 'right') {
  await page.click(selector, { button })
  await menuItem(label)
}

async function menuItem(label) {
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await page.eval(`[...document.querySelectorAll('.menu .menu-item')].find(b => b.textContent === ${q(label)}).setAttribute('data-pick', '')`)
  await page.click('.menu-item[data-pick]')
  await pause(80)
}

/** A dialog's button [label]. */
async function inDialog(label) {
  await page.waitFor(`[...document.querySelectorAll('.sheet-foot button')].some(b => b.textContent === ${q(label)})`, label)
  await page.eval(`[...document.querySelectorAll('.sheet-foot button')].findLast(b => b.textContent === ${q(label)}).setAttribute('data-pick', '')`)
  await page.click('.sheet-foot button[data-pick]')
  await page.eval(`document.querySelector('[data-pick]')?.removeAttribute('data-pick')`)
}

/** The choice [label] of the open choose dialog. */
async function choose(label) {
  await page.waitFor(`[...document.querySelectorAll('.choice')].some(b => b.textContent === ${q(label)})`, label)
  await page.eval(`[...document.querySelectorAll('.choice')].find(b => b.textContent === ${q(label)}).setAttribute('data-pick', '')`)
  await page.click('.choice[data-pick]')
  await pause(80)
}

/** [text] typed into the open dialog's field once it has the keyboard, over what it holds, and Enter. */
async function answer(text) {
  await page.waitFor('document.querySelector(".sheet input") === document.activeElement', 'the dialog')
  await pause(120)
  await page.press('a', ['Control'])
  await page.type(text)
  await page.press('Enter')
}

const toast = start => page.waitFor(`document.querySelector(".toast")?.textContent.startsWith(${q(start)})`, `the toast "${start}"`)
const opened = () => page.waitFor('document.querySelector(".editor")', 'the editor')
const closed = () => page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')

/** The files Save pack downloaded: [{name, bytes}]. */
async function downloads(count) {
  await page.waitFor(`window.__files.length >= ${count}`, `${count} files`, 15_000)
  return page.eval(`(async () => Promise.all(window.__files.map(async f => ({ name: f.name, bytes: Array.from(new Uint8Array(await f.blob.arrayBuffer())) }))))()`)
}

/** The entries of a zip as a reader finds them through its central directory. */
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = bytes.length - 22
  assert.equal(view.getUint32(end, true), 0x06054b50, 'the zip ends with its directory')
  let at = view.getUint32(end + 16, true)
  const out = []
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    out.push({ name, method: view.getUint16(at + 10, true), crc: view.getUint32(at + 16, true), data: bytes.subarray(start, start + size) })
    at += 46 + nameLength
  }
  return out
}

test('Reports switches to a financial year, twelve months from July, and steps by year', async () => {
  await open('#/reports', 'document.querySelector(".switcher-label")')
  const rules = periodRules(settingsOf(stored()))
  const fy = fyOf(today, rules)
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-pop")', 'the picker')
  assert.equal(await page.eval('document.querySelector(".pp-kinds [data-kind=fy]").title'), 'Financial year')
  await page.click('.pp-kinds [data-kind=fy]')
  await page.waitFor('document.querySelector(".pp-fys")', 'the financial years')
  assert.equal(await page.eval('document.querySelector(".pp-fys .current").title'), fyLabel(fy, rules))
  assert.equal(await one('.pp-fys .current'), fyLabel(fy, rules).replace('FY ', ''))
  await page.click('.pp-fys .current')
  await page.waitFor(`document.querySelector(".switcher-label").textContent === ${q(fyLabel(fy, rules))}`, 'this financial year')
  await page.waitFor('document.querySelector(".trend-chart")', 'the trend')
  assert.equal(await page.eval('document.querySelector(".trend-chart").getAttribute("aria-valuemax")'), '11', 'twelve months')
  // Its first point is July's, from lib/insights.js's trend.
  const w = new Wallet(stored())
  const period = { kind: 'fy', year: fy }
  const points = trend(reportBills(w, NO_FILTER, today), period, periodRange(period, rules), EXPENSE, rules)
  assert.equal(points[0].label, 'Jul')
  await page.eval('document.querySelector(".trend-chart").focus()')
  await page.press('Home')
  assert.equal(await page.eval('document.querySelector(".trend-chart").getAttribute("aria-valuetext")'), `${pointTitle(points[0], true)}  ${w.money(points[0].cents)}`)
  await page.press('End')
  assert.equal(await page.eval('document.querySelector(".trend-chart").getAttribute("aria-valuetext")'), `${pointTitle(points[11], true)}  ${w.money(points[11].cents)}`)
  await page.eval('document.activeElement.blur()')
  await page.press('ArrowRight')
  await page.waitFor(`document.querySelector(".switcher-label").textContent === ${q(fyLabel(fy + 1, rules))}`, 'the next one')
  await page.press('t')
  await page.waitFor(`document.querySelector(".switcher-label").textContent === ${q(fyLabel(fy, rules))}`, 'T: this one again')
  assert.deepEqual(page.errors, [])
})

test('Start of Month sets the month a financial year starts in, and Export picks a whole one', async () => {
  await open('#/start-of-month', 'document.querySelector("[data-row=fy-start]")')
  assert.equal(await one('[data-row=fy-start] .row-value'), 'July')
  await page.click('[data-row=fy-start]')
  await choose('January')
  await storedWhen(d => settingsOf(d).fyStartMonth === 1, 'January')
  const calendar = periodRules({ ...settingsOf(stored()) })
  await page.waitFor(`document.querySelector(".som-fy-name")?.textContent === ${q(fyLabel(fyOf(today, calendar), calendar))}`, 'the calendar year')
  await page.click('[data-row=fy-start]')
  await choose('July')
  await storedWhen(d => settingsOf(d).fyStartMonth === 7, 'July again')

  const rules = periodRules(settingsOf(stored()))
  const last = fyOf(today, rules) - 1
  await open('#/export', 'document.querySelector("[data-row=fy]")')
  await page.click('[data-row=fy]')
  await choose(fyLabel(last, rules))
  const range = fyRange(last, rules)
  await page.waitFor(`document.querySelector("[data-row=start] .row-value")?.textContent === ${q(isoDay(range.start))}`, 'its first day')
  assert.equal(await one('[data-row=end] .row-value'), isoDay(range.end))
  assert.equal(await one('[data-row=fy] .row-value'), fyLabel(last, rules))
  assert.deepEqual(page.errors, [])
})

test('Tax labels: N adds one, a click renames it, Alt and an arrow move it, Delete takes it off', async () => {
  await open('#/tax-labels', 'document.querySelector(".tax-label")')
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".tax-label .row-label")].map(e => e.textContent)'), ['Work', 'Study', 'Donations'])
  await page.press('n')
  await answer('work')
  await page.waitFor('document.querySelector(".field-problem")?.textContent === "A tax label of that name is there already"', 'two of one name refused')
  await page.press('a', ['Control'])
  await page.type('Rental')
  await page.press('Enter')
  let doc = await storedWhen(d => d.taxKinds.some(t => t.name === 'Rental'), 'Rental')
  const rental = doc.taxKinds.find(t => t.name === 'Rental')
  assert.equal(rental.sort, 3)
  await page.waitFor(`document.querySelector('.tax-label[data-tax="${rental.id}"]')`, 'its row')

  await page.click(`.tax-label[data-tax="${rental.id}"]`)
  await answer('Rental property')
  await storedWhen(d => d.taxKinds.find(t => t.id === rental.id).name === 'Rental property', 'renamed')

  await page.eval(`document.querySelector('.tax-label[data-tax="${rental.id}"]').focus()`)
  await page.press('ArrowUp', ['Alt'])
  doc = await storedWhen(d => d.taxKinds.find(t => t.id === rental.id).sort < d.taxKinds.find(t => t.name === 'Donations').sort, 'moved up')
  assert.equal(await page.eval('document.activeElement.dataset.tax'), String(rental.id), 'it keeps the keyboard')

  // Donations: its category and bills lose it.
  const donations = doc.taxKinds.find(t => t.name === 'Donations')
  assert.equal(await one(`.tax-label[data-tax="${donations.id}"] .row-sub`), 'Charity')
  await fromMenu(`.tax-label[data-tax="${rental.id}"]`, 'Delete')
  await page.waitFor(`document.querySelector('.sheet-title')?.textContent === 'Delete Rental property?'`, 'the question')
  await inDialog('Delete')
  await storedWhen(d => !d.taxKinds.some(t => t.id === rental.id), 'Rental gone')
  assert.deepEqual(page.errors, [])
})

test('a bill takes a label in the editor, a category gives one to its new bills, and Filter finds them', async () => {
  let doc = stored()
  const [work, study] = doc.taxKinds
  const dinner = doc.bills.find(b => b.note === 'Dinner')
  assert.ok(!('taxId' in dinner))
  await open('#/filter/q=Dinner', `document.querySelector('.filter-results .bill-row[data-bill="${dinner.id}"]')`)
  await page.click(`.filter-results .bill-row[data-bill="${dinner.id}"]`)
  await opened()
  assert.equal(await page.eval('document.querySelector(".tax-chip").getAttribute("aria-label")'), 'Tax label')
  await page.click('.tax-chip')
  await menuItem('Work')
  assert.equal(await page.eval('document.querySelector(".tax-chip").getAttribute("aria-label")'), 'Tax label: Work')
  await page.press('Enter')
  await closed()
  await storedWhen(d => d.bills.find(b => b.id === dinner.id).taxId === work.id, 'Dinner labelled Work')
  await page.click(`.filter-results .bill-row[data-bill="${dinner.id}"]`)
  await opened()
  await page.click('.tax-chip')
  await menuItem('None')
  await page.press('Enter')
  await closed()
  await storedWhen(d => d.bills.find(b => b.id === dinner.id).taxId === null, 'Dinner unlabelled, its label null')

  // Household gives Study to its new bills.
  const household = doc.categories.find(c => c.name === 'Household')
  await open('#/categories', `document.querySelector('.cat-tile[data-category="${household.id}"]')`)
  await fromMenu(`.cat-tile[data-category="${household.id}"]`, 'Edit')
  await page.waitFor('document.querySelector(".category-sheet [data-row=tax]")', 'its tax label')
  assert.equal(await one('.category-sheet [data-row=tax] .row-value'), 'None')
  await page.click('.category-sheet [data-row=tax]')
  await choose('Study')
  assert.equal(await one('.category-sheet [data-row=tax] .row-value'), 'Study')
  await inDialog('Save')
  await storedWhen(d => d.categories.find(c => c.id === household.id).taxId === study.id, 'Household gives Study')

  await open('#/', 'document.querySelector(".bill-row")')
  await page.press('n')
  await opened()
  await pause(120)
  await page.type('12')
  await page.click(`.category[data-category="${household.id}"]`)
  await page.waitFor('document.querySelector(".tax-chip")?.getAttribute("aria-label") === "Tax label: Study"', "the category's label")
  await page.press('Enter')
  await closed()
  doc = await storedWhen(d => d.bills.some(b => b.categoryId === household.id && b.amountCents === 1200), 'the new bill')
  assert.equal(doc.bills.find(b => b.categoryId === household.id && b.amountCents === 1200).taxId, study.id)

  // Filter: Study's bills.
  await open('#/filter', 'document.querySelector(".filter-chips [data-tax]")')
  // The search for Dinner is still there: Reset first.
  await page.click('.filter-reset')
  await page.waitFor('!document.querySelector(".filter-reset")', 'reset')
  await page.click(`.filter-chips [data-tax="${study.id}"]`)
  const found = applyQuery(new Wallet(stored()), { ...emptyQuery(), taxKinds: [study.id] })
  assert.equal(found.length, 2)
  await page.waitFor(`document.querySelector(".filter-summary .stat-value")?.textContent === ${q(String(found.length))}`, 'its bills')
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".filter-results .bill-row")].map(r => Number(r.dataset.bill)).sort((a, b) => a - b)'), found.map(b => b.id).sort((a, b) => a - b))
  await page.click(`.filter-chips [data-tax="${study.id}"]`)
  assert.deepEqual(page.errors, [])
})

test('a crowded chip row shortens the tax label, then shows only its icon, and never the account', async () => {
  const course = stored().bills.find(b => b.note === 'Online course')
  await open('#/filter/q=Online course', `document.querySelector('.filter-results .bill-row[data-bill="${course.id}"]')`)
  await page.click(`.filter-results .bill-row[data-bill="${course.id}"]`)
  await opened()
  await page.waitFor('document.querySelector(".tax-chip.on .chip-text")', 'its label on the chip')
  const state = () => page.eval(`(() => {
    const row = document.querySelector('.editor .chips')
    const account = row.querySelector('.account-chip .chip-text')
    const chip = row.querySelector('.tax-chip')
    const text = chip.querySelector('.chip-text')
    const out = text.getBoundingClientRect().top >= chip.getBoundingClientRect().bottom
    const lines = new Set([...row.querySelectorAll(':scope > button')].map(c => Math.round(c.getBoundingClientRect().top)))
    return { overflow: row.scrollWidth > row.clientWidth, account: account.scrollWidth > account.clientWidth, lines: lines.size, tax: out ? 'icon' : text.scrollWidth > text.clientWidth ? 'short' : 'full' }
  })()`)
  const RANK = { full: 0, short: 1, icon: 2 }
  const seen = []
  try {
    // The hub window's size, then a narrow window ever narrower, down to where one line still holds them.
    for (const width of [1094, ...Array.from({ length: 63 }, (_, i) => 640 - i * 4)]) {
      await page.call('Emulation.setDeviceMetricsOverride', { width, height: 862, deviceScaleFactor: 1, mobile: false })
      await pause(20)
      const s = await state()
      assert.equal(s.account, false, `the account chip at ${width}`)
      assert.equal(s.overflow, false, `no overflow at ${width}`)
      if (s.lines > 1) break
      if (width <= 640) {
        if (seen.length) assert.ok(RANK[s.tax] >= RANK[seen[seen.length - 1]], `${s.tax} after ${seen[seen.length - 1]} at ${width}`)
        if (seen[seen.length - 1] !== s.tax) seen.push(s.tax)
      }
    }
  } finally {
    await page.call('Emulation.setDeviceMetricsOverride', { width: 1094, height: 862, deviceScaleFactor: 1, mobile: false })
  }
  assert.deepEqual(seen, ['full', 'short', 'icon'])
  assert.equal(await page.eval('document.querySelector(".tax-chip").title'), `Tax label: ${await one('.tax-chip .chip-text')}`)
  await page.press('Escape')
  await closed()
})

test('the tax pack adds up each label, and Save pack downloads its CSV and receipts byte for byte', async () => {
  const doc = stored()
  const w = new Wallet(doc)
  // The year of the course's receipt, which is this one most of the year.
  const year = fyOf(today - 20, w.rules)
  await open('#/taxpack', 'document.querySelector(".tax-group")')
  for (let y = fyOf(today, w.rules); y > year; y--) {
    await page.eval('document.querySelector(".switcher .icon-button").click()')
    await pause(80)
  }
  await page.waitFor(`document.querySelector(".switcher-label").textContent === ${q(fyLabel(year, w.rules))}`, 'the year')
  const pack = taxPack(w, doc, year)
  assert.equal(await one('[data-figure=count]'), String(pack.count))
  assert.equal(await one('[data-figure=missing]'), String(pack.missing))
  for (const l of pack.labels) assert.equal(await one(`[data-total="${l.kind.id}"]`), w.money(l.total))
  // A labelled income shows its + amount and stays out of its label's total.
  const incomes = pack.labels.flatMap(l => l.bills).filter(x => x.bill.type === INCOME)
  assert.ok(incomes.length > 0 && pack.labels.every(l => l.total >= 0))
  for (const { bill } of incomes) assert.equal(await one(`.tax-bill[data-bill="${bill.id}"] .row-amount`), w.signed(toBase(bill.amountCents, bill.rate ?? 1)))
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".tax-group .section-title")].map(e => e.textContent)'), pack.labels.map(l => l.kind.name))
  assert.equal(await page.eval('document.querySelectorAll(".tax-receipt:not(.has)").length'), pack.missing)

  await page.eval('window.__files = []')
  await page.click('[data-action=save-pack]')
  await toast('Saved')
  const files = await downloads(2)
  const name = packName(year, w.rules)
  assert.deepEqual(files.map(f => f.name), [`${name}.csv`, `${name}.zip`])
  const names = receiptNames(pack, w, p => p === 'receipt-1.png')
  assert.ok(names.size >= 2, 'two bills share one receipt')
  const csv = new Uint8Array(files[0].bytes)
  assert.deepEqual([...csv.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'a byte order mark')
  assert.equal(new TextDecoder('utf-8', { ignoreBOM: true }).decode(csv), packCsv(pack, w, names))
  const entries = readZip(new Uint8Array(files[1].bytes))
  assert.deepEqual(entries.map(e => e.name), [...names.values()])
  for (const e of entries) {
    assert.equal(e.method, 0, 'stored')
    assert.deepEqual(Buffer.from(e.data), RECEIPT)
    assert.equal(e.crc, crc32(e.data))
  }
  assert.deepEqual(page.errors, [])
})

test('Subscriptions: the price-up mark, Not a subscription with Undo, Track, and Make recurring', async () => {
  await open('#/subscriptions', 'document.querySelector(".subs-row")')
  const w = new Wallet(stored())
  const now = subscriptionsOf(w, stored(), today)
  assert.equal(await one('[data-figure=month]'), w.money(now.perMonth))
  assert.equal(await one('[data-figure=year]'), w.money(now.perYear))
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".subs-tracked .subs-row")].map(r => r.dataset.sub)'), ['music'])
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".subs-found .subs-row")].map(r => r.dataset.sub)'), now.list.filter(s => s.status === null).map(s => s.key))
  assert.ok(await has('.subs-row[data-sub="music"] [data-up]'), 'Music went up')
  assert.ok(!(await has('.subs-row[data-sub="rent"] [data-up]')))
  assert.ok(await has('.subs-hidden [data-hidden="flat white"]'), 'coffee stays out')

  await page.click('.subs-row[data-sub="phone plan"] .subs-dismiss')
  await storedWhen(d => d.subscriptions.some(s => s.key === 'phone plan' && s.status === NOT_ONE), 'Phone plan dismissed')
  await page.waitFor('!document.querySelector(".subs-row[data-sub=\'phone plan\']") && document.querySelector("[data-hidden=\'phone plan\']")', 'moved out')
  await toast('Not a subscription')
  await page.click('.toast-action')
  await storedWhen(d => !d.subscriptions.some(s => s.key === 'phone plan'), 'Undo')
  await page.waitFor('document.querySelector(".subs-found .subs-row[data-sub=\'phone plan\']")', 'back')

  await page.click('.subs-row[data-sub="rent"] .subs-track')
  let doc = await storedWhen(d => d.subscriptions.some(s => s.key === 'rent' && s.status === TRACKED), 'Rent tracked')
  const rent = doc.subscriptions.find(s => s.key === 'rent')
  assert.deepEqual({ name: rent.name, cadence: rent.cadence, categoryId: rent.categoryId, recurringId: rent.recurringId }, { name: 'Rent', cadence: 'MONTHLY', categoryId: 4, recurringId: null })
  await page.waitFor('document.querySelector(".subs-tracked .subs-row[data-sub=\'rent\']")', 'Rent under Tracked')

  // Make recurring: a rule from the next due day at Music's newest price, linked, and opened.
  const music = now.list.find(s => s.key === 'music')
  const rulesBefore = stored().recurring.length
  await fromMenu('.subs-row[data-sub="music"]', 'Make recurring')
  await page.waitFor('/^#\\/recurring\\/\\d+\\/edit$/.test(location.hash)', 'the rule to look over')
  doc = await storedWhen(d => d.recurring.length === rulesBefore + 1, 'the rule')
  const id = Number(await page.eval('location.hash.split("/")[2]'))
  const rule = doc.recurring.find(r => r.id === id)
  assert.deepEqual({ amountCents: rule.amountCents, categoryId: rule.categoryId, note: rule.note, repeatKind: rule.repeatKind, startEpochDay: rule.startEpochDay, times: rule.times, type: rule.type },
    { amountCents: 1299, categoryId: 9, note: 'Music', repeatKind: 'MONTHLY', startEpochDay: music.nextDue, times: 0, type: 0 })
  assert.equal(doc.subscriptions.find(s => s.key === 'music').recurringId, id)
  assert.equal(await page.eval('document.querySelector(".pl-amount-input")?.value'), '12.99')
  await open('#/subscriptions', 'document.querySelector(".subs-row[data-sub=\'music\'] .subs-recurring")')
  assert.equal(await page.eval('document.querySelector(".subs-row[data-sub=\'music\'] .subs-recurring").getAttribute("href")'), `#/recurring/${id}`)
  assert.deepEqual(page.errors, [])
})

test('Subscriptions: one tracked but two charges late is listed under Ended, counts in neither figure, and can still be let go', async () => {
  // The phone writes a newer copy: a magazine tracked monthly, its last of six charges four months ago.
  const doc = structuredClone(stored())
  const top = Math.max(...doc.bills.map(b => b.id), ...doc.subscriptions.map(s => s.id))
  const noon = day => (day * 86400 - 10 * 3600 + 12 * 3600) * 1000
  for (let back = 9; back >= 4; back--) {
    const magazine = { ...doc.bills.find(b => b.note === 'Music'), id: top + 10 - back, atMillis: noon(plusMonths(today, -back)), offsetSeconds: 36000, amountCents: 850, note: 'Magazine', recurringId: null }
    delete magazine.taxId
    doc.bills.push(magazine)
  }
  doc.subscriptions.push({ id: top + 20, key: 'magazine', name: 'Magazine', categoryId: 9, cadence: 'MONTHLY', status: TRACKED, recurringId: null })
  const cur = server.stored()
  await server.phonePut(doc, `"${cur.version}"`, cur.tag)
  await page.goto('about:blank')
  await page.goto(server.base + '#/subscriptions')
  await page.waitFor('document.querySelector(".subs-ended .subs-row[data-sub=\'magazine\']")', 'Magazine under Ended')

  const w = new Wallet(stored())
  const now = subscriptionsOf(w, stored(), today)
  assert.deepEqual(now.ended.map(s => s.key), ['magazine'])
  assert.equal(await one('.subs-ended .section-title'), 'Ended')
  assert.ok(!(await has('.subs-tracked .subs-row[data-sub="magazine"]')))
  assert.equal(await one('[data-figure=month]'), w.money(now.perMonth))
  assert.equal(await one('[data-figure=year]'), w.money(now.perYear))
  const without = { ...stored(), subscriptions: stored().subscriptions.filter(s => s.key !== 'magazine') }
  assert.equal(now.perYear, subscriptionsOf(new Wallet(without), without, today).perYear)

  // Its choices stay: Not a subscription moves it out of Ended.
  await fromMenu('.subs-ended .subs-row[data-sub="magazine"]', 'Not a subscription')
  await storedWhen(d => d.subscriptions.some(s => s.key === 'magazine' && s.status === NOT_ONE), 'Magazine let go')
  await page.waitFor('!document.querySelector(".subs-ended") && document.querySelector("[data-hidden=\'magazine\']")', 'out of Ended')
  assert.deepEqual(page.errors, [])
})
