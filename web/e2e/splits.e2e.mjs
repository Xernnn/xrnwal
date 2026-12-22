// Split bills and people in headless Chromium against the real server on a throwaway folder, with
// the made-up version-4 wallet (web/test/sample.mjs nextDoc), by mouse and keyboard: a bill split
// over two categories with a sum, the grid and Rest; one part taken off again; a bill shared with two
// people and one paid by a person; Settle from a person's page; and a person added, renamed,
// archived and deleted. Each checks the page and what the server stored.
//
//     node --test web/e2e/splits.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { exportBills, exportQuery } from '../lib/csv.js'
import { totals, Wallet } from '../lib/wallet.js'
import { nextDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

let server
let browser
let page
const doc = nextDoc(today)
const SAM = doc.accounts.find(a => a.name === 'Sam').id
const RILEY = doc.accounts.find(a => a.name === 'Riley').id
const HOUSEHOLD = doc.categories.find(c => c.name === 'Household').id

before(async () => {
  server = await startServer()
  browser = await launch()
  await server.phonePut(doc)
  page = await browser.newPage()
  await page.zone(ZONE)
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

const stored = () => server.stored().data
const q = selector => JSON.stringify(selector)
const value = expression => page.eval(expression)
const one = selector => page.eval(`document.querySelector(${q(selector)})?.textContent ?? null`)
const has = selector => page.eval(`!!document.querySelector(${q(selector)})`)
const pause = ms => new Promise(r => setTimeout(r, ms))
const opened = () => page.waitFor('document.querySelector(".editor")', 'the editor')
const closed = () => page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
const toast = start => page.waitFor(`document.querySelector(".toast")?.textContent.startsWith(${q(start)})`, `the toast "${start}"`)

async function storedWhen(check, what) {
  const until = Date.now() + 10_000
  for (;;) {
    const d = stored()
    if (check(d)) return page.drawn().then(() => d)
    if (Date.now() > until) throw new Error(`timed out waiting for the copy: ${what}`)
    await pause(50)
  }
}

async function open(hash, ready) {
  await page.eval(`location.hash = ${q(hash)}`)
  await page.waitFor(ready, hash)
}

async function newBill() {
  await open('#/', 'document.querySelectorAll(".bill-row").length > 3')
  await page.press('n')
  await opened()
  await pause(120)
}

/** The button [label] among [selector]'s, by a real click. */
async function clickText(selector, label) {
  await page.waitFor(`[...document.querySelectorAll(${q(selector)})].some(b => b.textContent === ${q(label)})`, label)
  await page.eval(`[...document.querySelectorAll(${q(selector)})].findLast(b => b.textContent === ${q(label)}).setAttribute('data-pick', '')`)
  await page.click('[data-pick]')
  await page.eval(`document.querySelector('[data-pick]')?.removeAttribute('data-pick')`)
}

const balanceText = id => one(`.person-row[data-person="${id}"] .account-values`)

test('a bill split over two categories: the rest follows what is typed, and is saved with its parts', async () => {
  const amounts = () => value('[...document.querySelectorAll(".part-amount")].map(x => x.textContent)')
  await newBill()
  await page.type('50')
  await page.click('.split-chip')
  await page.waitFor('document.querySelectorAll(".part-row").length === 1', 'the bill\'s own part')
  await page.click(`.category[data-category="${HOUSEHOLD}"]`)
  await page.waitFor('document.querySelectorAll(".part-row").length === 2', 'two parts')
  assert.equal(await one('.part-row.on .part-name'), 'Household')
  await page.type('12+3')
  assert.deepEqual(await amounts(), ['35', '12+3'])
  assert.equal(await one('.amount-text'), '50')
  // More than the bill: not saved.
  await page.type('9')
  assert.deepEqual(await amounts(), ['-1', '12+39'])
  await page.press('Enter')
  await toast('The parts come to more than the bill')
  assert.equal(await has('.editor'), true)
  await page.press('Backspace')
  assert.deepEqual(await amounts(), ['35', '12+3'])
  // The total typed again, and the rest follows.
  await page.click('.amount-pick')
  await page.type('60')
  assert.deepEqual(await amounts(), ['45', '12+3'])
  await page.click('.amount-pick')
  await page.type('50')
  // A tile that has a part chooses it.
  await page.click(`.category[data-category="${HOUSEHOLD}"]`)
  assert.equal(await value('document.querySelectorAll(".part-row").length'), 2)
  // Every part's tile is on.
  assert.deepEqual(await value('[...document.querySelectorAll(".category.on")].map(c => Number(c.dataset.category)).sort((a, b) => a - b)'), [1, HOUSEHOLD].sort((a, b) => a - b))
  await page.press('Enter')
  await closed()
  const saved = await storedWhen(d => d.bills.length === doc.bills.length + 1, 'the split bill')
  const bill = saved.bills.at(-1)
  assert.deepEqual([bill.type, bill.categoryId, bill.amountCents], [0, 1, 5000])
  assert.deepEqual(saved.billParts.filter(p => p.billId === bill.id).map(p => [p.categoryId, p.amountCents, p.note]), [[1, 3500, ''], [HOUSEHOLD, 1500, '']])
  // Its row names both categories, and has each part's amount under it.
  await page.waitFor(`document.querySelector('.bill-row[data-bill="${bill.id}"]')`, 'its row')
  assert.equal(await one(`.bill-row[data-bill="${bill.id}"] .row-title`), 'Food + Household')
  assert.equal(await has(`.bill-row[data-bill="${bill.id}"] .split-bubble`), true)
  assert.equal(await one(`.bill-row[data-bill="${bill.id}"] .row-parts`), '$35$15')
  // In a list of one category it is its part, and the day adds up to it.
  await open(`#/reports/category/0/${HOUSEHOLD}/top`, `document.querySelector('.category-bills .bill-row[data-bill="${bill.id}"]')`)
  assert.equal(await one(`.bill-row[data-bill="${bill.id}"] .row-amount`), '-$15')
  assert.equal(await one(`.bill-row[data-bill="${bill.id}"] .row-of`), 'of $50')
  await open('#/', `document.querySelector('.bill-row[data-bill="${bill.id}"]')`)
  assert.equal(await one(`.bill-row[data-bill="${bill.id}"] .row-amount`), '-$50')

  // Opened again, it shows its parts; taking one off leaves a plain bill of the other.
  await page.click(`.bill-row[data-bill="${bill.id}"]`)
  await opened()
  assert.equal(await value('document.querySelectorAll(".part-row").length'), 2)
  await page.click('.part-row[data-part-at="0"] .part-pick')
  await page.click('.part-row[data-part-at="0"] .part-remove')
  await page.waitFor('!document.querySelector(".parts")', 'no parts')
  assert.equal(await value('document.querySelector(".category.on").dataset.category'), String(HOUSEHOLD))
  await page.press('Enter')
  await closed()
  const plain = await storedWhen(d => !d.billParts.some(p => p.billId === bill.id), 'the parts gone')
  assert.equal(plain.bills.find(b => b.id === bill.id).categoryId, HOUSEHOLD)
})

test('a bill shared with two people evenly, one share typed, and one a person paid, count on their balances', async () => {
  await open('#/accounts', 'document.querySelector("[data-group=People]")')
  assert.equal(await balanceText(SAM), '$20Owes you')
  assert.equal(await balanceText(RILEY), '$15You owe')
  await newBill()
  await page.type('90')
  await page.click('.share-chip')
  await page.waitFor('document.querySelector(".share-pop")', 'Share')
  await page.click(`.share-person[data-person="${SAM}"]`)
  assert.equal(await value(`document.querySelector('.share-amount[data-share="${SAM}"]').value`), '45')
  await page.click(`.share-person[data-person="${RILEY}"]`)
  assert.deepEqual(await value('[...document.querySelectorAll(".share-amount")].map(f => f.value)'), ['30', '30'])
  assert.equal(await one('.share-yours-amount'), '$30')
  // Riley's typed over: 20.
  await page.click(`.share-amount[data-share="${RILEY}"]`)
  await page.eval(`document.querySelector('.share-amount[data-share="${RILEY}"]').select()`)
  await page.type('20')
  assert.equal(await one('.share-yours-amount'), '$40')
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".share-pop")', 'Share closed')
  assert.equal(await value('document.querySelector(".share-chip").getAttribute("aria-label")'), 'Shared with Sam, Riley')
  await page.press('Enter')
  await closed()
  let saved = await storedWhen(d => d.bills.length > doc.bills.length + 1, 'the shared bill')
  const shared = saved.bills.at(-1)
  assert.deepEqual(saved.billShares.filter(s => s.billId === shared.id).map(s => [s.accountId, s.amountCents]), [[SAM, 3000], [RILEY, 2000]].sort((a, b) => a[0] - b[0]))
  assert.match(await one(`.bill-row[data-bill="${shared.id}"] .row-detail`), /with Sam, Riley$/)

  // Paid by Riley: no shares, and Riley's to be paid back.
  await newBill()
  await page.type('12')
  await page.click('.account-chip')
  await page.waitFor('document.querySelector(".account-sheet")', 'the accounts')
  assert.equal(await one('.account-sheet [data-group=people] .section-title'), 'Paid by')
  await page.click(`.account-sheet .account-card[data-person="${RILEY}"]`)
  await page.waitFor('!document.querySelector(".account-sheet")', 'the accounts closed')
  assert.equal(await one('.account-chip .chip-text'), 'Paid by Riley')
  assert.equal(await has('.share-chip'), false, 'no sharing a bill a person paid')
  await page.press('Enter')
  await closed()
  saved = await storedWhen(d => d.bills.at(-1).accountId === RILEY, 'the bill Riley paid')
  const paid = saved.bills.at(-1)
  assert.deepEqual([paid.amountCents, saved.billShares.some(s => s.billId === paid.id)], [1200, false])
  assert.match(await one(`.bill-row[data-bill="${paid.id}"] .row-detail`), /^Riley/)

  // Sam: 20 + 30; Riley: 20 − 15 − 12.
  await open('#/accounts', 'document.querySelector("[data-group=People]")')
  assert.equal(await balanceText(SAM), '$50Owes you')
  assert.equal(await balanceText(RILEY), '$7You owe')

  // Export's figures count your own part, as Reports does: the bills whole, less what people owe of them.
  await open('#/export', 'document.querySelector("[data-save]")')
  const w = new Wallet(stored())
  const bills = exportBills(w, exportQuery(w, today))
  assert.ok(bills.some(b => b.id === shared.id))
  const whole = bills.filter(b => b.type === 0).reduce((sum, b) => sum + Math.round(b.amountCents * b.rate), 0)
  const ids = new Set(bills.map(b => b.id))
  const owed = stored().billShares.filter(x => ids.has(x.billId)).reduce((sum, x) => sum + x.amountCents, 0)
  assert.ok(owed >= 5000)
  assert.equal(totals(bills).expense, whole - owed)
  assert.equal(await one('.data-value.expense'), w.money(totals(bills).expense))
})

test("Settle on a person's page opens the transfer that evens it, and saving it settles them", async () => {
  await open('#/accounts', 'document.querySelector("[data-group=People]")')
  await page.click(`.person-row[data-person="${SAM}"]`)
  await page.waitFor('document.querySelector(".person-card")', "Sam's page")
  assert.equal(await one('.person-owed'), 'Owes you$50')
  // Everything between you, each with what it did.
  assert.deepEqual(await value('[...document.querySelectorAll(".split-main .bill-row .row-amount")].map(a => a.textContent)'), ['+$30', '-$30', '+$30', '+$20'])
  await page.click('.settle-button')
  await opened()
  assert.equal(await value('document.querySelector(".tab.on").textContent'), 'Transfer')
  assert.deepEqual(await value('[...document.querySelectorAll(".transfer-name")].map(n => n.textContent)'), ['Sam', 'Everyday'])
  assert.equal(await one('.amount-text'), '50')
  await page.press('Enter')
  await closed()
  const saved = await storedWhen(d => d.bills.at(-1).type === 2 && d.bills.at(-1).accountId === SAM && d.bills.at(-1).amountCents === 5000, 'the settle-up')
  assert.deepEqual([saved.bills.at(-1).toAccountId, saved.bills.at(-1).currency, saved.bills.at(-1).note], [2, 'AUD', ''])
  await page.waitFor('document.querySelector(".person-owed")?.textContent === "Settled"', 'settled')
  assert.equal(await has('.settle-button'), false)
})

test('a person is added from Accounts, renamed, archived and deleted', async () => {
  await open('#/accounts', 'document.querySelector("[data-group=People]")')
  await page.click('.icon-button[aria-label="Add person"]')
  await page.waitFor('document.activeElement?.matches(".sheet input")', 'Add person')
  await page.type('Jordan')
  await page.press('Enter')
  await page.waitFor('document.querySelector(".person-card .account-title")?.textContent === "Jordan"', "Jordan's page")
  let saved = await storedWhen(d => d.accounts.some(a => a.name === 'Jordan'), 'Jordan')
  const jordan = saved.accounts.find(a => a.name === 'Jordan')
  assert.deepEqual({ ...jordan, id: 0, sort: 0 }, { id: 0, name: 'Jordan', kind: 2, icon: '👤', color: 0xffff8a65, currency: 'AUD', openingCents: 0, note: '', includeInTotal: true, archived: false, sort: 0 })
  assert.equal(await one('.person-owed'), 'Settled')

  await page.click('.icon-button[aria-label="Rename"]')
  await page.waitFor('document.activeElement?.matches(".sheet input")', 'Rename')
  await page.eval('document.querySelector(".sheet input").select()')
  await page.type('Jordan K')
  await page.press('Enter')
  await page.waitFor('document.querySelector(".person-card .account-title")?.textContent === "Jordan K"', 'renamed')

  await page.click('.icon-button[aria-label="More"]')
  await clickText('.menu .menu-item', 'Archive')
  await page.waitFor('document.querySelector(".person-card .info-chip")?.textContent === "Archived"', 'archived')
  saved = await storedWhen(d => d.accounts.find(a => a.id === jordan.id)?.archived, 'archived')
  await open('#/accounts', 'document.querySelector("[data-group=Archived]")')
  assert.equal(await has(`[data-group=Archived] .person-row[data-person="${jordan.id}"]`), true)
  assert.equal(await has(`[data-group=People] .person-row[data-person="${jordan.id}"]`), false)

  await page.click(`.person-row[data-person="${jordan.id}"]`)
  await page.waitFor('document.querySelector(".person-card")', "Jordan's page")
  await page.click('.icon-button[aria-label="More"]')
  await clickText('.menu .menu-item', 'Delete')
  await clickText('.sheet-foot button', 'Delete')
  await page.waitFor('location.hash === "#/accounts"', 'Accounts')
  saved = await storedWhen(d => !d.accounts.some(a => a.id === jordan.id), 'deleted')
  assert.equal(await has(`.person-row[data-person="${jordan.id}"]`), false)
})
