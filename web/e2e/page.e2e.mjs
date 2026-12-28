// The laptop page in headless Chromium against the real server on a throwaway folder, with the
// made-up wallet: signing in, adding, editing and deleting a bill with the keyboard and the mouse,
// and checking the figures shown and the copy stored after each.
//
//     node --test web/e2e/page.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { monthOf } from '../lib/periods.js'
import { totals, Wallet } from '../lib/wallet.js'
import { isNewId, receiptPng, sampleDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const OFFSET = 10 * 3600
const today = Math.floor((Date.now() + OFFSET * 1000) / 86400000)

let server
let browser
let page
// The bill the page adds first, which the next tests open, change and delete.
let added

before(async () => {
  server = await startServer()
  browser = await launch()
  await server.phonePut(sampleDoc(today))
  await fetch(`${server.origin}/photos/receipt-1.png`, { method: 'PUT', headers: { Authorization: server.auth }, body: receiptPng() })
  page = await browser.newPage()
  await page.zone(ZONE)
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const stored = () => server.stored().data
const text = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.textContent)`)
const closed = () => page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
const unloadAsks = () => page.eval('(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented })()')

/** Home's Expenses, Income and Balance as the phone would show them for this copy. */
function homeFigures(doc) {
  const w = new Wallet(doc)
  const p = w.home(monthOf(today, w.rules), w.defaultLedger, today)
  return [w.money(p.expense), w.money(p.income), w.money(p.balance)]
}

test('the page asks for the sync login, says when it is wrong, and opens on Home', async () => {
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type('not the password')
  await page.press('Enter')
  await page.waitFor('document.querySelector(".message").textContent === "Wrong name or password"', 'refused')
  await page.eval('document.querySelector("input[name=password]").value = ""')
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(stored()))
  assert.equal(await page.eval('document.title'), 'Home · xrnwal')
  assert.deepEqual(page.errors, [])
})

test('n opens a new bill; typed sums and Enter save it as the phone would, on top of its copy', async () => {
  const before = stored()
  await page.press('n')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  assert.equal(await unloadAsks(), false, 'nothing typed yet: nothing to lose')
  await page.type('12.5+3')
  assert.equal(await page.eval('document.querySelector(".amount-text").textContent'), '12.5+3')
  assert.equal(await page.eval('document.querySelector(".key-ok").textContent'), '=')
  assert.equal(await unloadAsks(), true, 'typed: the window asks before closing')
  const opened = Date.now()
  await page.press('Enter')
  await closed()
  const old = JSON.stringify(before.bills.map(b => String(b.id)))
  await page.waitFor(`[...document.querySelectorAll('.bill-row')].some(r => !${old}.includes(r.dataset.bill))`, 'the new bill on Home')
  const doc = stored()
  const row = doc.bills.find(b => !before.bills.some(old => old.id === b.id))
  added = row.id
  assert.ok(isNewId(added), 'an id by the new rule')
  assert.equal(await page.eval(`!!document.querySelector('.bill-row[data-bill="${added}"]')`), true)
  assert.deepEqual({ ...row, atMillis: 0 }, { id: added, ledgerId: 1, type: 0, categoryId: 1, accountId: 2, toAccountId: null, amountCents: 1550, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, note: '', photo: null, atMillis: 0, inBudget: true, recurringId: null, offsetSeconds: OFFSET })
  assert.ok(Math.abs(row.atMillis - opened) < 60_000)
  assert.deepEqual({ ...doc, bills: doc.bills.filter(b => b.id !== added) }, before, 'nothing else changed')
  assert.equal(server.stored().by, 'Laptop')
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(doc))
  assert.equal(await unloadAsks(), false)
})

test("a bill opened, changed and saved changes only what was changed; Escape, then Discard, leaves it as it was", async () => {
  const before = stored()
  await page.click(`.bill-row[data-bill="${added}"]`)
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  assert.equal(await page.eval('document.querySelector(".amount-text").textContent'), '15.5')
  await page.press('9')
  assert.equal(await unloadAsks(), true)
  await page.press('Escape')
  await page.click('.sheet .danger-solid')
  await closed()
  assert.deepEqual(stored(), before, 'Escape saved nothing')

  await page.click(`.bill-row[data-bill="${added}"]`)
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.click('.category[data-category="3"]')
  await page.click('.note-input')
  await page.type('Bus fare')
  await page.click('.tags-chip')
  await page.click('.tag-option[data-tag="1"]')
  await page.press('Escape')
  await page.press('Enter')
  await closed()
  const doc = stored()
  const was = before.bills.find(b => b.id === added)
  assert.deepEqual(doc.bills.find(b => b.id === added), { ...was, categoryId: 3, note: 'Bus fare' })
  assert.deepEqual(doc.billTags, [...before.billTags, { billId: added, tagId: 1 }])
  assert.deepEqual({ ...doc, bills: doc.bills.filter(b => b.id !== added), billTags: before.billTags }, { ...before, bills: before.bills.filter(b => b.id !== added) })
  await page.waitFor(`document.querySelector('.bill-row[data-bill="${added}"] .row-title').textContent === "Trans"`, 'the row shows it')
})

test('a bill deleted goes with its tags, and Undo puts it back as it was', async () => {
  const before = stored()
  await page.click(`.bill-row[data-bill="${added}"]`)
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.click('.editor .danger')
  await closed()
  await page.waitFor('document.querySelector(".toast")?.textContent.startsWith("Bill deleted")', 'the toast')
  const gone = stored()
  assert.equal(gone.bills.find(b => b.id === added), undefined)
  assert.deepEqual(gone, sampleDoc(today), 'the copy is the phone one again')
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(gone))
  await page.click('.toast-action')
  await page.waitFor(`document.querySelector('.bill-row[data-bill="${added}"]')`, 'the bill back')
  assert.deepEqual(stored(), before)
  // And gone for good.
  await page.click(`.bill-row[data-bill="${added}"]`)
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.click('.editor .danger')
  await closed()
  await page.waitFor(`!document.querySelector('.bill-row[data-bill="${added}"]')`, 'the row gone')
  assert.deepEqual(stored(), sampleDoc(today))
})

test("a bill added while the phone wrote a newer copy keeps the phone's change too", async () => {
  const cur = server.stored()
  const newer = sampleDoc(today)
  newer.bills.push({ ...newer.bills[4], id: 14, note: 'From the phone' })
  await server.phonePut(newer, `"${cur.version}"`, cur.tag)
  await page.press('n')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.click('.tab:nth-child(2)')
  await page.type('40')
  await page.click('.key-ok')
  await closed()
  const doc = stored()
  const [phone, laptop] = doc.bills.map(b => b.id).slice(-2)
  assert.equal(phone, 14)
  assert.ok(isNewId(laptop))
  assert.equal(doc.bills.find(b => b.id === 14).note, 'From the phone')
  assert.deepEqual([doc.bills[14].type, doc.bills[14].categoryId, doc.bills[14].amountCents], [1, 30, 4000])
  await page.waitFor(`document.querySelector('.bill-row[data-bill="${laptop}"]') && document.querySelector('.bill-row[data-bill="14"]')`, 'both on Home')
})

test("a transfer between accounts, with a fee, moves both balances as on the phone", async () => {
  await page.press('n')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.click('.tab:nth-child(3)')
  await page.click('.transfer-pick[data-focus="ed-to"]')
  await page.click('.account-card[data-account="3"]')
  await page.click('.fee-chip')
  await page.waitFor('document.activeElement?.classList.contains("fee-field")', 'the fee field')
  await page.type('1.5')
  await page.press('Enter')
  await page.type('100')
  await page.press('Enter')
  await closed()
  const doc = stored()
  const row = doc.bills.at(-1)
  assert.deepEqual([row.type, row.categoryId, row.accountId, row.toAccountId, row.amountCents, row.feeCents], [2, null, 2, 3, 10000, 150])
  const w = new Wallet(doc)
  await page.eval('location.hash = "#/accounts"')
  await page.waitFor('document.querySelector(".ticket")', 'Accounts')
  const balances = await page.eval('Object.fromEntries([...document.querySelectorAll(".account-row")].map(a => [a.dataset.account, a.querySelector(".account-balance").textContent]))')
  for (const a of w.accounts) assert.equal(balances[a.id], w.money(w.balance(a), a.currency), a.name)
  assert.equal(await page.eval('document.querySelector(".ticket-value").textContent'), w.money(w.netAssets().net))
  await page.click('.topbar .icon-button')
  assert.equal(await page.eval('document.querySelector(".ticket-value").textContent'), '****')
  await page.click('.topbar .icon-button')
  assert.equal(await page.eval('document.querySelector(".ticket-value").textContent'), w.money(w.netAssets().net))
})

test('Reports and Budget show the figures the phone works out', async () => {
  const w = new Wallet(stored())
  const month = monthOf(today, w.rules)
  await page.eval('location.hash = "#/reports"')
  await page.waitFor('document.querySelector(".ranking")', 'Reports')
  const ranks = w.ranking(w.reportBills(month, today), 0, true)
  assert.deepEqual(await text('.ranking[aria-label="Expenses ranking"] .rank-name'), ranks.slice(0, 5).map((r, i) => `${i + 1} ${r.category.name}`))
  const t = totals(w.reportBills(month, today))
  assert.equal(await page.eval('document.querySelector(".ranking .card-figure").textContent'), w.money(t.expense))
  await page.eval('location.hash = "#/budget"')
  await page.waitFor('document.querySelector(".budget-card")', 'Budget')
  const s = w.overall(month, today)
  assert.deepEqual(await text('.budget-card .budget-value'), [w.plain(s.setCents), w.plain(s.remainingCents), w.plain(s.dailyAverageCents)])
  await page.eval('location.hash = "#/"')
  assert.deepEqual(page.errors, [])
})

test('a link to a bill opens it over Home, and one to a bill that has gone says so', async () => {
  const bill = stored().bills.find(b => b.type === 0 && b.note)
  await page.eval(`location.hash = "#/bill/${bill.id}"`)
  await page.waitFor('document.querySelector(".editor")', 'the bill')
  assert.equal(await page.eval('location.hash'), '#/')
  assert.equal(await page.eval('document.querySelector(".note-input").value'), bill.note)
  await page.press('Escape')
  await closed()
  assert.ok(await page.eval('!!document.querySelector(".bill-row")'), 'Home under it')
  await page.eval('location.hash = "#/bill/99999"')
  await page.waitFor('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("deleted on another device"))', 'the toast')
  assert.equal(await page.eval('!!document.querySelector(".editor")'), false)
  assert.deepEqual(page.errors, [])
})

test("the xrnhub window's device login opens the page straight on Home, with no sign-in", async () => {
  const token = server.deviceToken(['xrnwal'])
  const window = await browser.newPage()
  await window.zone(ZONE)
  await window.headers({ Authorization: `Bearer ${token}` })
  await window.goto(server.base)
  await window.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  assert.equal(await window.eval('!!document.querySelector("form.signin")'), false)
  // It writes as the phone's own login would.
  await window.press('n')
  await window.waitFor('document.querySelector(".editor")', 'the editor')
  await window.type('2')
  await window.press('Enter')
  await window.waitFor('!document.querySelector(".editor-veil")', 'saved')
  assert.equal(stored().bills.at(-1).amountCents, 200)
  assert.deepEqual(window.errors, [])
  await window.close()
})

test('edits made quickly one after another are all stored, in the order they were made', async () => {
  await page.goto(server.base)
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  // As typing items fast into a list does: each write starts before the one before it is answered.
  const id = await page.eval(`import('./state.js').then(m => m.write({ kind: 'checklist.save', name: 'Quick' }))`)
  const texts = ['a', 'b', 'c', 'd', 'e', 'f']
  const ids = await page.eval(`import('./state.js').then(m => Promise.all(${JSON.stringify(texts)}.map(text => m.write({ kind: 'checklistItem.save', checklistId: ${id}, text }))))`)
  assert.ok(ids.every(Boolean), 'every write stored')
  const items = stored().checklistItems.filter(i => i.checklistId === id).sort((a, b) => a.sort - b.sort)
  assert.deepEqual(items.map(i => i.text), texts)
  assert.deepEqual(items.map(i => i.sort), texts.map((_, i) => i))
})

test('a copy from a newer phone is shown and never written', async () => {
  const cur = server.stored()
  const newer = { ...cur.data, version: 6 }
  await server.phonePut(newer, `"${cur.version}"`, cur.tag)
  await page.goto(server.base)
  await page.waitFor('document.querySelector(".banner")', 'the banner')
  assert.equal(await page.eval('document.querySelector(".add-bill").disabled'), true)
  await page.press('n')
  await page.click('.bill-row')
  assert.equal(await page.eval('!!document.querySelector(".editor")'), false)
  assert.equal(server.stored().version, cur.version + 1)
})
