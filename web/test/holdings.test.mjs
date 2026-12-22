// Holdings on the laptop page (docs/next.md part 6): what each is worth, against the shared cases
// (docs/cases/holdings.json, which the phone's HoldingsTest runs too) and against xrnhub's figures for
// the made-up nextDoc; net worth by kind month by month; and the edits that keep holdings, lots with
// the transfers that paid for them, and values.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyEdit } from '../lib/doc.js'
import { EditProblem } from '../lib/edits.js'
import {
  bookOf, cleanSymbol, halfAway, lotAccountId, lotOfBill, parseUnits, unitsNumber, unitsText, validSymbol, worth, WORTH_KINDS, worthKindOf
} from '../lib/holdings.js'
import { Dec } from '../lib/money.js'
import { netWorth } from '../lib/networth.js'
import { dayOf, isoDay, monthOf, parseIsoDay } from '../lib/periods.js'
import { billDay, totals, TRANSFER, Wallet } from '../lib/wallet.js'
import { nextDoc } from './sample.mjs'
import { ROOT } from './support.mjs'

const TODAY = dayOf(2026, 12, 17)
const NOW = Date.UTC(2026, 11, 17, 3, 0)
const run = (doc, edit) => applyEdit(doc, edit, NOW)
const cases = JSON.parse(readFileSync(join(ROOT, 'docs', 'cases', 'holdings.json'), 'utf8'))

// ---- the shared cases ----

test('every holding is worth what the shared cases say', () => {
  const w = new Wallet(cases.wallet)
  const book = bookOf(w)
  const byId = new Map(w.holdings.map(h => [h.id, h]))
  assert.equal(cases.values.length, 56)
  for (const c of cases.values) {
    const h = byId.get(c.holdingId)
    const v = book.value(h, parseIsoDay(c.day))
    const what = `${h.name} on ${c.day}`
    assert.equal(v.units === null ? null : unitsText(v.units), c.units, what)
    assert.equal(v.price?.price ?? null, c.price, what)
    assert.equal(v.price ? isoDay(v.price.epochDay) : null, c.priceDay, what)
    assert.equal(v.valuedOn === null ? null : isoDay(v.valuedOn), c.valuedOn, what)
    assert.equal(v.currency, c.currency, what)
    assert.equal(v.valueCents, c.valueCents, what)
    assert.equal(v.valueBaseCents, c.valueBaseCents, what)
    assert.equal(v.costCents, c.costCents, what)
    assert.equal(v.gainBaseCents, c.gainBaseCents, what)
  }
})

test('net worth by kind is what the shared cases say', () => {
  const w = new Wallet(cases.wallet)
  for (const c of cases.worth) {
    const found = worth(w, parseIsoDay(c.day))
    assert.deepEqual(found.byKind, WORTH_KINDS.map(k => c.byKind[k]), c.day)
    assert.equal(found.net, found.byKind.reduce((s, x) => s + x, 0))
  }
})

test('a value is rounded in floating point, a half away from zero, as xrnhub rounds it', () => {
  // 11.25 × 90.02 × 100 is 101272.5 written out, but 101272.4999… in floating point.
  assert.equal(halfAway(11.25 * 90.02 * 100), 101272)
  assert.equal(halfAway(2.5), 3)
  assert.equal(halfAway(-2.5), -3)
  assert.ok(Object.is(halfAway(-0.4), 0))
  // A sum of units past 10 places is rounded to 10, a half to the even side, as Python's round does.
  assert.equal(unitsNumber(Dec.parse('0.00000000005')), 0)
  assert.equal(unitsNumber(Dec.parse('0.00000000015')), 2e-10)
  assert.equal(unitsNumber(Dec.parse('12.5')), 12.5)
})

// ---- against xrnhub on the made-up wallet ----

test('on nextDoc each holding is worth what xrnhub works out, now and at earlier month ends', () => {
  const w = new Wallet(nextDoc(TODAY))
  const book = bookOf(w)
  const named = name => w.holdings.find(h => h.name === name)
  // Figures from xrnhub's Wallet.holding_value and net_worth on this same wallet.
  const hub = [
    [dayOf(2026, 12, 17), { 'Index fund': ['25.5', 118.13, 301232, 243000], Bitcoin: ['0.015', 124640, 186960, 150000], Super: [null, null, 9130000, null], Flat: [null, null, 43500000, null], Car: [null, null, 1550000, null], Watch: [null, null, 120000, null] },
      { shares: 301232, crypto: 186960, super: 9130000, property: 43500000, vehicle: 1550000, other: 0 }],
    [dayOf(2026, 11, 30), { 'Index fund': ['25.5', 119.1, 303705, 243000], Bitcoin: ['0.015', 127251, 190877, 150000], Car: [null, null, 1800000, null] },
      { shares: 303705, crypto: 190877, super: 9130000, property: 43500000, vehicle: 1800000, other: 0 }],
    [dayOf(2026, 6, 30), { 'Index fund': ['20', 106.59, 213180, 190000], Bitcoin: ['0.015', 113061, 169592, 150000], Super: [null, null, 8710000, null] },
      { shares: 213180, crypto: 169592, super: 8710000, property: 42000000, vehicle: 1800000, other: 0 }],
    [dayOf(2026, 1, 31), { 'Index fund': ['20', 96.56, 193120, 190000], Bitcoin: ['0', 103551, 0, null], Flat: [null, null, 0, null] },
      { shares: 193120, crypto: 0, super: 8500000, property: 0, vehicle: 1800000, other: 0 }]
  ]
  for (const [day, each, kinds] of hub) {
    for (const [name, [units, price, cents, cost]] of Object.entries(each)) {
      const v = book.value(named(name), day)
      assert.deepEqual([v.units && unitsText(v.units), v.price?.price ?? null, v.valueCents, v.costCents], [units, price, cents, cost], `${name} on ${isoDay(day)}`)
    }
    const found = worth(w, day).byKind
    assert.deepEqual(Object.fromEntries(WORTH_KINDS.slice(2).map((k, i) => [k, found[i + 2]])), kinds, isoDay(day))
  }
})

// ---- units, sales, values between dates ----

test('units add up exactly with sales taken off, and before the first lot nothing has cost anything', () => {
  const doc = {
    bills: [],
    holdings: [{ id: 1, name: 'Fund', kind: 0, symbol: 'ABC', currency: 'AUD' }],
    lots: [
      { id: 1, holdingId: 1, epochDay: 100, units: '0.1', cents: 10, billId: null },
      { id: 2, holdingId: 1, epochDay: 101, units: '0.2', cents: 20, billId: null },
      { id: 3, holdingId: 1, epochDay: 102, units: '-0.3', cents: -33, billId: null }
    ],
    prices: [{ symbol: 'ABC', epochDay: 100, price: 2, currency: 'AUD' }]
  }
  const w = new Wallet(doc)
  const book = bookOf(w)
  const fund = w.holdings[0]
  assert.equal(unitsText(book.unitsOn(fund, 101)), '0.3')
  const gone = book.value(fund, 102)
  assert.equal(gone.units.signum(), 0)
  assert.equal(gone.valueCents, 0)
  assert.equal(gone.costCents, -3)
  assert.equal(gone.gainBaseCents, 3)
  assert.equal(book.value(fund, 99).costCents, null)
})

test('a value holds until the next one entered, and a holding with no price is worth nothing, marked', () => {
  const w = new Wallet(cases.wallet)
  const book = bookOf(w)
  const flat = w.holdings.find(h => h.name === 'Flat')
  assert.equal(book.value(flat, parseIsoDay('2026-02-28')).valueCents, 0)
  assert.equal(book.value(flat, parseIsoDay('2026-03-01')).valueCents, 42000000)
  assert.equal(book.value(flat, parseIsoDay('2026-09-14')).valueCents, 42000000)
  assert.equal(book.value(flat, parseIsoDay('2026-09-15')).valueCents, 43500000)
  assert.equal(book.value(flat, parseIsoDay('2026-09-14')).unpriced, false)
  const fresh = book.value(w.holdings.find(h => h.name === 'New fund'), TODAY)
  assert.equal(fresh.unpriced, true)
  assert.equal(fresh.valueCents, 0)
})

test('gain and the change since last month, by accounting month', () => {
  const w = new Wallet(cases.wallet)
  const fund = w.holdings.find(h => h.name === 'Index fund')
  const f = bookOf(w).figures(fund, TODAY)
  assert.equal(f.now.valueBaseCents, 114041)
  assert.equal(f.lastMonth.valueBaseCents, 101272)
  assert.equal(f.changeBaseCents, 114041 - 101272)
  assert.equal(f.now.gainPercent, (7041 * 100) / 107000)
  // Months from the 25th: last month ended on November 24th, at October's last price.
  const late = new Wallet({ ...cases.wallet, settings: JSON.stringify({ baseCurrency: 'AUD', startDay: 25 }) })
  assert.equal(bookOf(late).figures(late.holdings.find(h => h.name === 'Index fund'), TODAY).lastMonth.valueBaseCents, halfAway(11.25 * 98.1 * 100))
})

test('symbols and units are checked as they are typed', () => {
  for (const s of ['VAS.AX', 'BTC', '^GSPC', 'EURUSD=X', 'BTC-USD', 'ABCDEFGHIJKLMNOPQRST']) assert.ok(validSymbol(s), s)
  for (const s of ['', 'VAS AX', 'A/B', 'ABCDEFGHIJKLMNOPQRSTU', 'VAS.AX;', '€']) assert.ok(!validSymbol(s), s)
  assert.equal(cleanSymbol('  vas.ax '), 'VAS.AX')
  assert.equal(unitsText(parseUnits('12.50')), '12.5')
  assert.equal(unitsText(parseUnits('0,015')), '0.015')
  for (const t of ['', '0', '0.0', '-1', '1.2.3', '1e5', '0.12345678901', 'abc']) assert.equal(parseUnits(t), null, t)
})

// ---- net worth by kind, month by month ----

test('net worth comes by kind each month, at that month\u2019s prices and values, and ends on today\u2019s', () => {
  const w = new Wallet(nextDoc(TODAY))
  const points = netWorth(w, TODAY)
  assert.equal(points.length, 12)
  for (const p of points) assert.equal(p.cents, p.kinds.reduce((s, x) => s + x, 0))
  const now = worth(w, TODAY)
  assert.deepEqual(points.at(-1).kinds, now.byKind)
  // November ended at November 30th's prices: the fund at 119.10, the car not yet revalued.
  const nov = points.find(p => p.ym === monthOf(dayOf(2026, 11, 15), w.rules))
  assert.equal(nov.kinds[worthKindOf(0)], 303705)
  assert.equal(nov.kinds[worthKindOf(4)], 1800000)
  // The watch isn't in the total.
  assert.ok(points.every(p => p.kinds[worthKindOf(5)] === 0))
  // Accounts and people add up to net assets, whatever counts the people.
  assert.equal(now.byKind[0] + now.byKind[1], w.netAssets().net)
})

test('a wallet with only holdings has a line from its first lot or value', () => {
  const w = new Wallet({ ...cases.wallet, settings: JSON.stringify({ baseCurrency: 'AUD' }) })
  const points = netWorth(w, TODAY)
  assert.equal(points[0].ym, monthOf(parseIsoDay('2026-01-05'), w.rules))
  assert.equal(points.length, 12)
})

// ---- recording a purchase or a sale ----

function withAccounts() {
  const doc = nextDoc(TODAY)
  doc.lots = []
  doc.valuations = doc.valuations.filter(v => v.holdingId !== doc.holdings[3].id)
  return doc
}

test('a purchase from an account is one step: the lot, and a transfer out of the account to no account', () => {
  const doc = withAccounts()
  const fund = doc.holdings[0]
  const before = new Wallet(doc)
  const everyday = before.accounts.find(a => a.id === 2)
  const { doc: out, id } = run(doc, { kind: 'lot.save', holdingId: fund.id, sale: false, epochDay: TODAY - 3, units: '10.50', cents: 105000, accountId: everyday.id, at: NOW })
  const lot = out.lots.find(l => l.id === id)
  assert.deepEqual({ ...lot, id: 0, billId: 0 }, { id: 0, holdingId: fund.id, epochDay: TODAY - 3, units: '10.5', cents: 105000, billId: 0 })
  const bill = out.bills.find(b => b.id === lot.billId)
  assert.equal(bill.type, TRANSFER)
  assert.equal(bill.accountId, everyday.id)
  assert.equal(bill.toAccountId, null)
  assert.equal(bill.amountCents, 105000)
  assert.equal(bill.note, '10.5 VAS.AX')
  assert.equal(billDay(bill), TODAY - 3)
  assert.equal(out.version, 4)
  const after = new Wallet(out)
  assert.equal(after.balance(everyday), before.balance(everyday) - 105000)
  // No spending, no income.
  assert.deepEqual(totals(after.bills), totals(before.bills))
  assert.equal(lotAccountId(after.billById.get(bill.id)), everyday.id)
  assert.deepEqual(lotOfBill(after, bill.id)?.lot.id, id)
  // Net worth swaps the cash for the units.
  const units = bookOf(after).value(after.holdings[0], TODAY).valueBaseCents
  assert.equal(worth(after, TODAY).net, worth(before, TODAY).net - 105000 + units)
})

test('changing the lot changes its bill, a sale lands in the account, and no account takes the bill away', () => {
  const doc = withAccounts()
  const fund = doc.holdings[0]
  let { doc: out, id } = run(doc, { kind: 'lot.save', holdingId: fund.id, epochDay: TODAY - 3, units: '10', cents: 100000, accountId: 2, at: NOW })
  const billId = out.lots[0].billId
  // A sale now, into the card, two days later.
  ;({ doc: out } = run(out, { kind: 'lot.save', id, holdingId: fund.id, sale: true, epochDay: TODAY - 1, units: '4', cents: 42000, accountId: 1, at: NOW }))
  const lot = out.lots[0]
  assert.equal(lot.units, '-4')
  assert.equal(lot.cents, -42000)
  assert.equal(lot.billId, billId)
  const bill = out.bills.find(b => b.id === billId)
  assert.deepEqual([bill.accountId, bill.toAccountId, bill.amountCents, bill.note, billDay(bill)], [null, 1, 42000, '-4 VAS.AX', TODAY - 1])
  // No account: the bill goes.
  ;({ doc: out } = run(out, { kind: 'lot.save', id, holdingId: fund.id, sale: true, epochDay: TODAY - 1, units: '4', cents: 42000, accountId: null, at: NOW }))
  assert.equal(out.lots[0].billId, null)
  assert.equal(out.bills.some(b => b.id === billId), false)
  // Nothing paid moves no money either.
  ;({ doc: out } = run(out, { kind: 'lot.save', id, holdingId: fund.id, epochDay: TODAY - 1, units: '1', cents: 0, accountId: 2, at: NOW }))
  assert.equal(out.lots[0].billId, null)
})

test('deleting a lot deletes its bill; deleting a holding takes its lots, bills and values', () => {
  const doc = withAccounts()
  const fund = doc.holdings[0]
  let { doc: out, id } = run(doc, { kind: 'lot.save', holdingId: fund.id, epochDay: TODAY - 3, units: '10', cents: 100000, accountId: 2, at: NOW })
  const billId = out.lots[0].billId
  out.billTags.push({ billId, tagId: 1 })
  const { doc: gone } = run(out, { kind: 'lot.delete', id })
  assert.equal(gone.lots.length, 0)
  assert.equal(gone.bills.some(b => b.id === billId), false)
  assert.equal(gone.billTags.some(t => t.billId === billId), false)
  const { doc: none } = run(out, { kind: 'holding.delete', id: fund.id })
  assert.equal(none.holdings.some(h => h.id === fund.id), false)
  assert.equal(none.lots.length, 0)
  assert.equal(none.bills.some(b => b.id === billId), false)
  const pension = doc.holdings[2]
  const { doc: noSuper } = run(doc, { kind: 'holding.delete', id: pension.id })
  assert.equal(noSuper.valuations.some(v => v.holdingId === pension.id), false)
  assert.ok(noSuper.valuations.length > 0)
})

test('a holding is saved with a symbol in capitals, keeps its group once it has lots or values, and archives', () => {
  const doc = withAccounts()
  const holding = { name: ' Global fund ', kind: 0, symbol: ' vgs.ax ', currency: 'AUD', includeInTotal: true, note: '' }
  const { doc: out, id } = run(doc, { kind: 'holding.save', holding })
  const row = out.holdings.find(h => h.id === id)
  assert.deepEqual(Object.keys(row), ['id', 'name', 'kind', 'symbol', 'currency', 'includeInTotal', 'archived', 'sort', 'note'])
  assert.deepEqual([row.name, row.symbol, row.sort], ['Global fund', 'VGS.AX', 6])
  assert.throws(() => run(doc, { kind: 'holding.save', holding: { ...holding, symbol: 'VGS AX' } }), e => e instanceof EditProblem && e.code === 'holding.symbol')
  assert.throws(() => run(doc, { kind: 'holding.save', holding: { ...holding, name: ' ' } }), e => e instanceof EditProblem && e.code === 'name')
  // A valued one keeps no symbol, and can come with its first value.
  const { doc: v, id: house } = run(doc, { kind: 'holding.save', holding: { ...holding, kind: 3, name: 'House' }, value: { epochDay: TODAY, valueCents: 90000000 } })
  assert.equal(v.holdings.find(h => h.id === house).symbol, '')
  assert.deepEqual(v.valuations.filter(x => x.holdingId === house), [{ holdingId: house, epochDay: TODAY, valueCents: 90000000 }])
  // The super has values: it can't become priced.
  const pension = doc.holdings[2]
  assert.throws(() => run(doc, { kind: 'holding.save', id: pension.id, holding: { ...pension, kind: 0, symbol: 'ABC' } }), e => e.code === 'holding.kind')
  const { doc: archived } = run(doc, { kind: 'holding.archive', id: pension.id, archived: true })
  assert.equal(archived.holdings.find(h => h.id === pension.id).archived, true)
  const reordered = run(doc, { kind: 'holding.reorder', ids: doc.holdings.map(h => h.id).reverse() }).doc
  assert.equal(reordered.holdings.find(h => h.id === pension.id).sort, 3)
})

test('a value is entered, moved to another day and deleted', () => {
  const doc = nextDoc(TODAY)
  const car = doc.holdings[4]
  let { doc: out } = run(doc, { kind: 'valuation.save', holdingId: car.id, epochDay: TODAY, valueCents: 1500000 })
  const mine = d => d.valuations.filter(v => v.holdingId === car.id).map(v => [v.epochDay - TODAY, v.valueCents])
  assert.deepEqual(mine(out), [[-350, 1800000], [-10, 1550000], [0, 1500000]])
  ;({ doc: out } = run(out, { kind: 'valuation.save', holdingId: car.id, epochDay: TODAY - 1, valueCents: 1490000, was: TODAY }))
  assert.deepEqual(mine(out), [[-350, 1800000], [-10, 1550000], [-1, 1490000]])
  // The same day again: the one value of that day, changed.
  ;({ doc: out } = run(out, { kind: 'valuation.save', holdingId: car.id, epochDay: TODAY - 10, valueCents: 1560000 }))
  assert.deepEqual(mine(out), [[-350, 1800000], [-10, 1560000], [-1, 1490000]])
  ;({ doc: out } = run(out, { kind: 'valuation.delete', holdingId: car.id, epochDay: TODAY - 1 }))
  assert.deepEqual(mine(out), [[-350, 1800000], [-10, 1560000]])
  assert.throws(() => run(out, { kind: 'valuation.delete', holdingId: car.id, epochDay: TODAY - 1 }), e => e.code === 'gone')
  // Values are for valued holdings, lots for priced ones.
  assert.throws(() => run(doc, { kind: 'valuation.save', holdingId: doc.holdings[0].id, epochDay: TODAY, valueCents: 1 }), e => e.code === 'holding.kind')
  assert.throws(() => run(doc, { kind: 'lot.save', holdingId: car.id, epochDay: TODAY, units: '1', cents: 1, accountId: null }), e => e.code === 'holding.kind')
  assert.throws(() => run(doc, { kind: 'lot.save', holdingId: doc.holdings[0].id, epochDay: TODAY, units: '0', cents: 1, accountId: null }), e => e.code === 'holding.units')
  // Each list stays in the order the phone writes it.
  const lots = run(run(doc, { kind: 'lot.save', holdingId: doc.holdings[0].id, epochDay: TODAY, units: '1', cents: 1, accountId: null }).doc,
    { kind: 'lot.save', holdingId: doc.holdings[1].id, epochDay: TODAY, units: '1', cents: 1, accountId: null }).doc.lots
  assert.ok(lots.every((l, i) => i === 0 || l.id > lots[i - 1].id))
})

test('a new bill, which has no id yet, is no lot\'s', () => {
  const w = new Wallet(nextDoc(TODAY))
  assert.ok(w.lots.some(l => l.billId === null), 'a lot no account paid for')
  assert.equal(lotOfBill(w, null), null)
  assert.equal(lotOfBill(w, undefined), null)
})
