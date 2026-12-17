// Holdings (docs/next.md part 6) in headless Chromium against the real server on a throwaway folder,
// with the made-up version 4 wallet: Net Assets by kind on Accounts; a priced holding made with the
// keyboard, bought from an account and partly sold, its lot changed, its figures checked against
// lib/holdings.js on the copy the server keeps; a valued one made and valued; the purchase's transfer
// opening its lot from Home; and a holding deleted with its lots and their transfers.
//
//     node --test web/e2e/holdings.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { bookOf, worth, WORTH_KINDS } from '../lib/holdings.js'
import { netWorth } from '../lib/networth.js'
import { Wallet } from '../lib/wallet.js'
import { nextDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const ZONE = 'Pacific/Guam'
const OFFSET = 10 * 3600
const today = Math.floor((Date.now() + OFFSET * 1000) / 86400000)

let server
let browser
let page

before(async () => {
  server = await startServer()
  browser = await launch()
  await server.phonePut(nextDoc(today))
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
const text = selector => page.eval(`[...document.querySelectorAll(${q(selector)})].map(e => e.textContent)`)
const one = selector => page.eval(`document.querySelector(${q(selector)})?.textContent ?? null`)
const visit = async (hash, selector) => {
  await page.eval(`location.hash = ${q(hash)}`)
  await page.waitFor(`document.querySelector(${q(selector)})`, hash)
}
async function storedUntil(check, what) {
  const until = Date.now() + 10_000
  for (;;) {
    const doc = stored()
    if (check(doc)) return page.drawn().then(() => doc)
    if (Date.now() > until) throw new Error(`timed out waiting for the server's copy: ${what}`)
    await new Promise(r => setTimeout(r, 50))
  }
}
async function clickText(selector, words) {
  const found = await page.eval(`(() => {
    document.querySelectorAll('[data-e2e]').forEach(e => e.removeAttribute('data-e2e'))
    const el = [...document.querySelectorAll(${q(selector)})].find(e => e.textContent.includes(${q(words)}))
    if (el) el.dataset.e2e = 'pick'
    return !!el
  })()`)
  assert.ok(found, `no ${selector} with ${words}`)
  await page.click('[data-e2e="pick"]')
}
async function sheetOpen(name) {
  await page.waitFor(`document.querySelector(${q(name)})`, name)
  await page.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
}
const sheetsClosed = () => page.waitFor('!document.querySelector(".sheet-veil")', 'the sheet to close')
const figure = key => one(`.holding-figure[data-figure="${key}"] .row-value`)
/** Selects what a field holds and types [value] over it, as a person would. */
async function retype(selector, value) {
  await page.click(selector)
  await page.press('a', ['Control'])
  await page.type(value)
}

test('Accounts shows Net Assets with the holdings in it, stacked by kind month by month', async () => {
  await visit('#/accounts', '.worth-svg')
  const w = new Wallet(stored())
  const now = worth(w, today)
  assert.equal(await one('.ticket-value'), w.money(now.net))
  assert.equal((await text('.net-figure .net-value'))[0], w.money(now.net), 'the newest month is today')
  // The kinds the wallet has, in their order, each with its part of the month picked.
  const names = await text('.worth-kind-name')
  assert.deepEqual(names, ['Accounts', 'People', 'Shares and funds', 'Crypto', 'Super', 'Property', 'Vehicles'])
  const values = await page.eval(`Object.fromEntries([...document.querySelectorAll('.worth-kind')].map(e => [e.dataset.kind, e.querySelector('.worth-kind-value').textContent]))`)
  for (const [k, v] of Object.entries(values)) assert.equal(v, w.money(now.byKind[Number(k)]), `kind ${k}`)
  const kinds = await page.eval(`[...new Set([...document.querySelectorAll('.worth-part')].map(e => e.dataset.kind))].sort()`)
  const held = WORTH_KINDS.map((_, k) => k).filter(k => netWorth(w, today).some(p => p.kinds[k] !== 0)).map(String)
  assert.deepEqual(kinds, held)
  assert.ok(held.includes('2') && held.includes('6'))
  // The arrow keys pick an earlier month; its parts change with it.
  await page.click('.worth-plot')
  await page.press('End')
  await page.press('ArrowLeft')
  assert.match(await one('.net-figure:nth-child(2) .net-label'), /^vs /)
  // The holdings: those not archived, the watch too (it is only left out of the total).
  assert.deepEqual(await text('.holdings-group .account-name'), ['Index fund', 'Bitcoin', 'Super', 'Flat', 'Car', 'Watch'])
  assert.deepEqual(page.errors, [])
})

test('a priced holding: made with the keyboard, bought from an account, partly sold, the lot changed', async () => {
  await visit('#/accounts', '.holdings-group')
  await page.click('.holdings-group a[href="#/holdings/new"]')
  await page.waitFor('document.querySelector(".holding-editor .pl-name")', 'New holding')
  await page.click('.holding-editor .pl-name')
  await page.type('Second fund')
  await page.click('.holding-symbol')
  await page.type('vas.ax')
  // The symbol is known: its latest price and day show under it.
  await page.waitFor(`/·/.test(document.querySelector('.holding-symbol-line').textContent)`, 'the latest price')
  await page.press('Enter')
  const made = await storedUntil(d => d.holdings.some(x => x.name === 'Second fund'), 'the new holding')
  const fund = made.holdings.find(x => x.name === 'Second fund')
  assert.deepEqual([fund.kind, fund.symbol, fund.currency, fund.includeInTotal, fund.archived], [0, 'VAS.AX', 'AUD', true, false])
  await page.waitFor(`location.hash === "#/holdings/${fund.id}" && document.querySelector('.holding-card')`, 'its page')
  assert.equal(await figure('units'), '0')

  // B: a purchase, from Everyday.
  const before = new Wallet(stored())
  const everyday = before.accountById.get(2)
  await page.press('b')
  await sheetOpen('.holding-lot-sheet')
  await page.type('12.5')
  await page.click('.holding-lot-sheet .holding-amount')
  await page.type('1250')
  await page.click('.holding-lot-sheet [data-row="account"]')
  await sheetOpen('.pl-account-sheet')
  await page.click('.pl-account-sheet .pl-account[data-account="2"]')
  await page.waitFor(`document.querySelector('.holding-lot-sheet [data-row="account"]').textContent.includes('Everyday')`, 'the account chosen')
  await clickText('.holding-lot-sheet .sheet-foot button', 'Save')
  await sheetsClosed()
  let doc = await storedUntil(d => d.lots.some(l => l.holdingId === fund.id), 'the purchase')
  const bought = doc.lots.find(l => l.holdingId === fund.id)
  assert.deepEqual([bought.units, bought.cents, bought.epochDay], ['12.5', 125000, today])
  const bill = doc.bills.find(b => b.id === bought.billId)
  assert.deepEqual([bill.type, bill.accountId, bill.toAccountId, bill.amountCents, bill.note], [2, 2, null, 125000, '12.5 VAS.AX'])
  let w = new Wallet(doc)
  assert.equal(w.balance(everyday), before.balance(everyday) - 125000)
  // The figures, as lib/holdings.js works them out on the copy kept.
  const check = async () => {
    const x = w.holdings.find(r => r.id === fund.id)
    const f = bookOf(w).figures(x, today)
    await page.waitFor(`document.querySelector('.holding-figure[data-figure="value"] .row-value')?.textContent === ${q(w.money(f.now.valueBaseCents))}`, 'the value')
    assert.equal(await figure('cost'), w.money(f.now.costCents))
    assert.ok((await figure('gain')).startsWith(w.signed(f.now.gainBaseCents, w.base)))
    assert.equal(await figure('change'), w.signed(f.changeBaseCents, w.base))
    return f
  }
  let f = await check()
  assert.equal(await figure('units'), '12.5')

  // A sale of 2.5 for 300, into no account.
  await page.click('[data-action="sell"]')
  await sheetOpen('.holding-lot-sheet')
  await page.type('2.5')
  await page.click('.holding-lot-sheet .holding-amount')
  await page.type('300')
  await page.click('.holding-lot-sheet [data-row="account"]')
  await sheetOpen('.pl-account-sheet')
  await page.click('.pl-account-sheet .pl-none')
  await page.waitFor(`document.querySelector('.holding-lot-sheet [data-row="account"]').textContent.includes('None')`, 'no account')
  await page.press('Enter')
  await sheetsClosed()
  doc = await storedUntil(d => d.lots.filter(l => l.holdingId === fund.id).length === 2, 'the sale')
  const sold = doc.lots.find(l => l.holdingId === fund.id && l.id !== bought.id)
  assert.deepEqual([sold.units, sold.cents, sold.billId], ['-2.5', -30000, null])
  w = new Wallet(doc)
  f = await check()
  assert.equal(await figure('units'), '10')
  assert.deepEqual(await text('.holding-lot-units'), ['Sell 2.5', 'Buy 12.5'])

  // The purchase changed: 1,300 now. Its transfer follows.
  await clickText('.holding-lot', 'Buy 12.5')
  await sheetOpen('.holding-lot-sheet')
  await retype('.holding-lot-sheet .holding-amount', '1300')
  await clickText('.holding-lot-sheet .sheet-foot button', 'Save')
  await sheetsClosed()
  doc = await storedUntil(d => d.bills.find(b => b.id === bought.billId)?.amountCents === 130000, 'the transfer changed')
  assert.equal(doc.lots.find(l => l.id === bought.id).cents, 130000)
  w = new Wallet(doc)
  await check()
  assert.deepEqual(page.errors, [])
})

test('the purchase opens its lot from Home, and its row names the holding', async () => {
  await visit('#/', '.bill-row')
  await page.waitFor(`[...document.querySelectorAll('.bill-row .row-title')].some(e => e.textContent === 'Second fund')`, 'the transfer row')
  await clickText('.bill-row', 'Second fund')
  await sheetOpen('.holding-lot-sheet')
  assert.match(await page.eval('location.hash'), /#\/holdings\/\d+$/)
  assert.equal(await page.eval(`document.querySelector('.holding-lot-sheet .holding-units').value`), '12.5')
  assert.equal(await page.eval('!!document.querySelector(".editor")'), false, 'not the bill editor')
  await page.press('Escape')
  await sheetsClosed()
  assert.deepEqual(page.errors, [])
})

test('a valued holding: made with a value, valued again, and counted on Accounts', async () => {
  await visit('#/holdings/new', '.holding-editor')
  await page.click('.holding-kind[data-kind="3"]')
  await page.waitFor(`document.querySelector('.holding-kind[data-kind="3"]').classList.contains('on') && !document.querySelector('.holding-symbol')`, 'Property')
  await page.click('.holding-editor .pl-name')
  await page.type('Garage')
  await page.click('.holding-editor .pl-amount-input')
  await page.type('25000')
  await page.press('Enter')
  let doc = await storedUntil(d => d.holdings.some(x => x.name === 'Garage'), 'the garage')
  const garage = doc.holdings.find(x => x.name === 'Garage')
  assert.deepEqual([garage.kind, garage.symbol], [3, ''])
  assert.deepEqual(doc.valuations.filter(v => v.holdingId === garage.id), [{ holdingId: garage.id, epochDay: today, valueCents: 2500000 }])
  await page.waitFor(`location.hash === "#/holdings/${garage.id}" && document.querySelector('.holding-valuation')`, 'its page')
  // Today's value changed with N.
  await page.press('n')
  await sheetOpen('.holding-value-sheet')
  await page.press('a', ['Control'])
  await page.type('26000')
  await page.press('Enter')
  await sheetsClosed()
  doc = await storedUntil(d => d.valuations.some(v => v.holdingId === garage.id && v.valueCents === 2600000), 'the new value')
  assert.equal(doc.valuations.filter(v => v.holdingId === garage.id).length, 1)
  const w = new Wallet(doc)
  await page.waitFor(`document.querySelector('.holding-figure[data-figure="value"] .row-value')?.textContent === ${q(w.money(2600000))}`, 'the value')
  await visit('#/accounts', '.worth-kind[data-kind="5"]')
  // Back to this month, picked earlier.
  await page.click('.worth-plot')
  await page.press('End')
  assert.equal(await one('.worth-kind[data-kind="5"] .worth-kind-value'), w.money(worth(w, today).byKind[5]))
  assert.equal(await one('.ticket-value'), w.money(worth(w, today).net))
  assert.deepEqual(page.errors, [])
})

test('deleting a holding takes its lots and their transfers', async () => {
  const fund = stored().holdings.find(x => x.name === 'Second fund')
  const billId = stored().lots.find(l => l.holdingId === fund.id && l.billId !== null).billId
  await visit(`#/holdings/${fund.id}`, '.holding-card')
  await page.click('.topbar [aria-label="More"], .page-head [aria-label="More"]')
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await clickText('.menu button', 'Delete')
  await sheetOpen('.sheet')
  await clickText('.sheet-foot button', 'Delete')
  const doc = await storedUntil(d => !d.holdings.some(x => x.id === fund.id), 'the holding gone')
  assert.equal(doc.lots.some(l => l.holdingId === fund.id), false)
  assert.equal(doc.bills.some(b => b.id === billId), false)
  await page.waitFor('location.hash === "#/holdings"', 'back on Holdings')
  assert.deepEqual(page.errors, [])
})
