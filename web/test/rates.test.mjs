// Each day's exchange rate on the laptop page (docs/next.md part 2): what the server said kept and
// asked again only when needed, the rate a bill of a day takes and the editor's rule, the daily update
// leaving hand-typed rates alone, Automatic and Manual, and a currency's chart. No test reaches past
// a made-up server: the page's only way out is lib/api.js, given a fake here.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit, usesVersion4 } from '../lib/doc.js'
import { bookOf, rateOn as holdingRateOn, useDayRates, worth, worthKindOf } from '../lib/holdings.js'
import { convert } from '../lib/money.js'
import { netWorth } from '../lib/networth.js'
import { isoDay, monthOf, monthRange, parseIsoDay } from '../lib/periods.js'
import {
  automatic, chartRange, chartTicks, dayRate, dayRatesFrom, editorRate, latestPoint, manualRates, pageUpdateDue, RateBook, RateCache,
  RATES_FROM, rateScale, scaleLabel, seriesChange, updatedRates, withManual
} from '../lib/rates.js'
import { Wallet } from '../lib/wallet.js'
import { nextDoc, sampleDoc } from './sample.mjs'

const D = text => parseIsoDay(text)
const TODAY = D('2026-12-17')
const NOW = Date.UTC(2026, 11, 17, 3, 0)
const settingsOf = doc => JSON.parse(doc.settings)
const withSettings = (doc, extra) => ({ ...doc, settings: JSON.stringify({ ...settingsOf(doc), ...extra }) })

test('a day answer holds from the day it is from to the day asked, and no further', () => {
  const c = new RateCache('AUD')
  assert.equal(c.takeDay({ day: '2026-12-11', from: '2026-12-10', base: 'AUD', rates: { USD: 1.5, EUR: 1.666666667 } }), true)
  assert.equal(c.rateOn('USD', D('2026-12-10')), 1.5)
  assert.equal(c.rateOn('USD', D('2026-12-11')), 1.5)
  assert.equal(c.rateOn('EUR', D('2026-12-11')), 1.666666667)
  assert.equal(c.rateOn('USD', D('2026-12-09')), null, 'before the day the rates are from')
  assert.equal(c.rateOn('USD', D('2026-12-12')), null, 'after the day asked')
  assert.equal(c.rateOn('JPY', D('2026-12-11')), null, 'a currency the server left out')
  assert.equal(c.rateOn('AUD', D('2020-01-01')), 1, 'the base is one, any day')
  // Another base's answer is no use here.
  assert.equal(c.takeDay({ day: '2026-12-12', from: '2026-12-12', base: 'USD', rates: { EUR: 1.1 } }), false)
  assert.equal(c.rateOn('EUR', D('2026-12-12')), null)
  // The next day's answer joins on, and a day the server filled later takes its own rate.
  c.takeDay({ day: '2026-12-13', from: '2026-12-11', base: 'AUD', rates: { USD: 1.55 } })
  assert.equal(c.rateOn('USD', D('2026-12-10')), 1.5)
  assert.equal(c.rateOn('USD', D('2026-12-11')), 1.55)
  assert.equal(c.rateOn('USD', D('2026-12-13')), 1.55)
  // Nothing usable is kept.
  c.takeDay({ day: '2026-12-20', from: '2026-12-20', base: 'AUD', rates: { USD: 0, EUR: 'x', AUD: 2 } })
  assert.equal(c.rateOn('USD', D('2026-12-20')), null)
})

test("a series covers its whole span: a day between two kept days has the earlier one's rate", () => {
  const c = new RateCache('AUD')
  c.takeSeries({ code: 'USD', base: 'AUD', from: '2026-11-01', to: '2026-11-30', rates: [{ day: '2026-11-03', rate: 1.51 }, { day: '2026-11-10', rate: 1.53 }] })
  assert.equal(c.rateOn('USD', D('2026-11-02')), null, 'before its first point, inside the span: the server would answer an earlier day')
  assert.equal(c.rateOn('USD', D('2026-11-03')), 1.51)
  assert.equal(c.rateOn('USD', D('2026-11-09')), 1.51)
  assert.equal(c.rateOn('USD', D('2026-11-30')), 1.53)
  assert.equal(c.rateOn('USD', D('2026-12-01')), null)
  // A day answer touching the span joins it.
  c.takeDay({ day: '2026-12-02', from: '2026-12-01', base: 'AUD', rates: { USD: 1.6 } })
  assert.equal(c.rateOn('USD', D('2026-12-02')), 1.6)
  assert.equal(c.rateOn('USD', D('2026-11-30')), 1.53)
  assert.equal(c.takeSeries({ code: 'USD', base: 'EUR', from: '2026-11-01', to: '2026-11-30', rates: [] }), false)
})

test('the book asks the server once for what it lacks, and not again soon after finding nothing', async () => {
  const asked = []
  let clock = NOW
  const api = {
    async rates({ day, codes, base }) {
      asked.push(['rates', day, codes.join(','), base])
      if (day === '2026-12-01') return null
      if (day === '2026-12-02') throw new TypeError('offline')
      return { day, from: day, base, rates: Object.fromEntries(codes.map((c, i) => [c, 1.5 + i])) }
    },
    async rateSeries({ code, from, to, base }) {
      asked.push(['series', code, from, to, base])
      return { code, base, from, to, rates: [{ day: from, rate: 1.4 }, { day: to, rate: 1.6 }] }
    }
  }
  const book = new RateBook(api, () => clock)
  assert.equal(book.rateOn('AUD', 'USD', TODAY), null)
  assert.equal(await book.ensure('AUD', TODAY, ['USD', 'EUR']), true)
  assert.equal(book.rateOn('AUD', 'EUR', TODAY), 1.5)
  assert.equal(book.rateOn('AUD', 'USD', TODAY), 2.5)
  assert.equal(await book.ensure('AUD', TODAY, ['USD']), true)
  assert.equal(asked.length, 1, 'known: not asked again')
  // Asked together, once.
  const both = await Promise.all([book.day('AUD', TODAY - 1, ['USD']), book.day('AUD', TODAY - 1, ['USD'])])
  assert.deepEqual(both[0], both[1])
  assert.equal(asked.length, 2)
  // A day the server has nothing for, or can't be reached about, waits five minutes.
  assert.equal(await book.ensure('AUD', D('2026-12-01'), ['USD']), false)
  assert.equal(await book.ensure('AUD', D('2026-12-01'), ['USD']), false)
  await assert.rejects(book.ensure('AUD', D('2026-12-02'), ['USD']))
  assert.equal(await book.ensure('AUD', D('2026-12-02'), ['USD']), false)
  assert.equal(asked.length, 4)
  clock += 5 * 60_000
  assert.equal(await book.ensure('AUD', D('2026-12-01'), ['USD']), false)
  assert.equal(asked.length, 5)
  // A series is kept too, and a new base starts afresh.
  const points = await book.series('AUD', 'USD', D('2026-01-01'), D('2026-03-01'))
  assert.deepEqual(points, [{ day: D('2026-01-01'), rate: 1.4 }, { day: D('2026-03-01'), rate: 1.6 }])
  assert.deepEqual(asked.at(-1), ['series', 'USD', '2026-01-01', '2026-03-01', 'AUD'])
  assert.equal(book.rateOn('AUD', 'USD', D('2026-02-14')), 1.4)
  assert.equal(book.rateOn('USD', 'EUR', TODAY), null, 'another base: nothing known')
  assert.equal(book.rateOn('AUD', 'EUR', TODAY), null, 'and back: asked again')
})

test('Automatic and Manual: the settings that say which rates follow the server', () => {
  assert.deepEqual([...manualRates({ ratesManual: 'USD,VND' })], ['USD', 'VND'])
  assert.deepEqual([...manualRates({})], [])
  assert.equal(withManual('', 'VND', true), 'VND')
  assert.equal(withManual('VND', 'EUR', true), 'EUR,VND', 'kept in order')
  assert.equal(withManual('EUR,VND', 'EUR', true), 'EUR,VND', 'once')
  assert.equal(withManual('EUR,VND', 'EUR', false), 'VND')
  assert.equal(withManual('VND', 'VND', false), '')
  assert.equal(automatic({ ratesAuto: true, ratesManual: 'VND' }, 'USD'), true)
  assert.equal(automatic({ ratesAuto: true, ratesManual: 'VND' }, 'VND'), false)
  assert.equal(automatic({ ratesAuto: false, ratesManual: '' }, 'USD'), false)
  assert.equal(automatic({}, 'USD'), true, 'on until switched off, as the phone defaults it')
})

test('the page updates the rates only when the phone has not for a day, and never while Automatic is off', () => {
  const day = 86_400_000
  assert.equal(pageUpdateDue({ ratesAuto: true, ratesUpdatedAt: 0 }, NOW), true)
  assert.equal(pageUpdateDue({ ratesAuto: true, ratesUpdatedAt: NOW - day + 1 }, NOW), false, 'the phone did it this morning')
  assert.equal(pageUpdateDue({ ratesAuto: true, ratesUpdatedAt: NOW - day }, NOW), true)
  assert.equal(pageUpdateDue({ ratesAuto: false, ratesUpdatedAt: 0 }, NOW), false)
  assert.equal(pageUpdateDue({}, NOW), true)
})

test('the daily update leaves the rates typed by hand as they are', () => {
  const rows = [{ code: 'USD', rate: 1.52, sort: 0 }, { code: 'VND', rate: 0.0000588, sort: 1 }, { code: 'EUR', rate: 1.6, sort: 2 }]
  const { rows: out, changed } = updatedRates(rows, { USD: 1.55, VND: 0.00006, EUR: 1.6, JPY: 0.01 }, new Set(['VND']))
  assert.deepEqual(out, [{ code: 'USD', rate: 1.55, sort: 0 }, { code: 'VND', rate: 0.0000588, sort: 1 }, { code: 'EUR', rate: 1.6, sort: 2 }])
  assert.deepEqual(changed, ['USD'])
  assert.equal(out[2], rows[2], 'a row not changed is the same row')
  assert.deepEqual(updatedRates(rows, { USD: 0, EUR: -1 }, new Set()).changed, [])
})

test("a bill's rate: the day's from the server for a currency that follows it, else the copy's own", () => {
  const known = { USD: { [D('2026-12-01')]: 1.49 } }
  const rateOn = (code, day) => known[code]?.[day] ?? null
  const auto = { ratesAuto: true, ratesManual: 'VND' }
  const of = (code, day, settings = auto) => dayRate({ code, day, base: 'AUD', settings, rateOn, copyRate: 1.52 })
  assert.equal(of('AUD', D('2026-12-01')), 1)
  assert.equal(of('USD', D('2026-12-01')), 1.49, "that day's")
  assert.equal(of('USD', D('2026-12-02')), 1.52, 'not known: the copy rate')
  assert.equal(of('VND', D('2026-12-01')), 1.52, 'kept by hand: the copy rate on every day')
  assert.equal(of('USD', D('2026-12-01'), { ratesAuto: false }), 1.52, 'Automatic off: rates stay as typed')
})

test("the editor's rate: the day's, a typed one through a change of day, a saved bill's own on its day", () => {
  const server = { USD: 1.5, EUR: 1.7 }
  const serverRateOf = (code, day) => (code in server && day > TODAY - 30 ? server[code] + (day - TODAY) / 100 : null)
  const rate = o => editorRate({ base: 'AUD', serverRateOf, copyRateOf: code => ({ USD: 1.52, EUR: 1.66, VND: 0.0000588 }[code]), ...o })
  // A new bill takes its day's rate, and another day's when moved; the copy's where the server has none.
  assert.equal(rate({ currency: 'USD', day: TODAY }), 1.5)
  assert.equal(rate({ currency: 'USD', day: TODAY - 10 }), 1.4)
  assert.equal(rate({ currency: 'USD', day: TODAY - 40 }), 1.52)
  assert.equal(rate({ currency: 'VND', day: TODAY }), 0.0000588)
  assert.equal(rate({ currency: 'AUD', day: TODAY - 10 }), 1)
  // A typed rate stays through a change of day, and goes with a change of currency.
  const typed = { currency: 'USD', rate: 1.45 }
  assert.equal(rate({ currency: 'USD', day: TODAY, typed }), 1.45)
  assert.equal(rate({ currency: 'USD', day: TODAY - 10, typed }), 1.45)
  assert.equal(rate({ currency: 'EUR', day: TODAY, typed }), 1.7)
  // A saved bill keeps its own while on its day and in its currency; moved, it takes the new day's.
  const basis = { currency: 'USD', rate: 1.33 }
  assert.equal(rate({ currency: 'USD', day: TODAY - 3, basis, basisDay: TODAY - 3 }), 1.33)
  assert.equal(rate({ currency: 'USD', day: TODAY - 2, basis, basisDay: TODAY - 3 }), 1.48)
  assert.equal(rate({ currency: 'EUR', day: TODAY - 3, basis, basisDay: TODAY - 3 }), 1.67)
  assert.equal(rate({ currency: 'USD', day: TODAY - 2, basis, basisDay: TODAY - 3, typed }), 1.45, 'a typed rate over all')
  // Moved to a day the server can't give (or in a currency kept by hand), it keeps its own.
  assert.equal(rate({ currency: 'USD', day: TODAY - 50, basis, basisDay: TODAY - 3 }), 1.33)
  const vnd = { currency: 'VND', rate: 0.00006 }
  assert.equal(rate({ currency: 'VND', day: TODAY - 1, basis: vnd, basisDay: TODAY - 3 }), 0.00006)
})

test('the copy takes the update, a typed rate, and a currency given back to the server', () => {
  const doc = withSettings(sampleDoc(TODAY), { ratesAuto: true, ratesManual: 'VND' })
  const { doc: updated, id } = applyEdit(doc, { kind: 'rates.update', rates: { USD: 1.55, VND: 0.00006 }, at: NOW }, NOW)
  assert.equal(id, 1)
  assert.deepEqual(updated.rates.map(r => [r.code, r.rate]), [['USD', 1.55], ['VND', 0.0000588]])
  assert.equal(settingsOf(updated).ratesUpdatedAt, NOW)
  assert.deepEqual(updated.bills, doc.bills, "bills keep their own rates")
  // Typed: kept, and kept by hand from now on.
  const { doc: typed } = applyEdit(updated, { kind: 'rate.typed', code: 'USD', rate: 1.6 }, NOW)
  assert.equal(typed.rates.find(r => r.code === 'USD').rate, 1.6)
  assert.equal(settingsOf(typed).ratesManual, 'USD,VND')
  const { doc: again } = applyEdit(typed, { kind: 'rates.update', rates: { USD: 1.7 }, at: NOW + 1 }, NOW)
  assert.equal(again.rates.find(r => r.code === 'USD').rate, 1.6, 'a typed rate stays through the update')
  // Given back: out of ratesManual, with the server's rate when there is one.
  const { doc: back } = applyEdit(again, { kind: 'rate.auto', code: 'USD', rate: 1.7 }, NOW)
  assert.equal(back.rates.find(r => r.code === 'USD').rate, 1.7)
  assert.equal(settingsOf(back).ratesManual, 'VND')
  const { doc: later } = applyEdit(back, { kind: 'rate.auto', code: 'VND' }, NOW)
  assert.equal(later.rates.find(r => r.code === 'VND').rate, 0.0000588, 'without a rate it waits for the update')
  assert.equal(settingsOf(later).ratesManual, '')
  // A currency added at the server's rate is made and follows the server.
  const { doc: added } = applyEdit(later, { kind: 'rate.auto', code: 'EUR', rate: 1.65 }, NOW)
  assert.deepEqual(added.rates.find(r => r.code === 'EUR'), { code: 'EUR', rate: 1.65, sort: 2 })
  assert.throws(() => applyEdit(later, { kind: 'rates.update', rates: null, at: NOW }, NOW))
})

test('giving back a currency that was never kept by hand marks no copy version 4', () => {
  const doc = sampleDoc(TODAY)
  assert.equal(usesVersion4(doc), false)
  const { doc: out } = applyEdit(doc, { kind: 'rate.auto', code: 'USD', rate: 1.55 }, NOW)
  assert.equal(out.rates.find(r => r.code === 'USD').rate, 1.55)
  assert.equal(usesVersion4(out), false)
  assert.equal(out.version ?? 3, doc.version ?? 3)
  // The daily update writes only the time, which every version knows.
  assert.equal(usesVersion4(applyEdit(doc, { kind: 'rates.update', rates: { USD: 1.55 }, at: NOW }, NOW).doc), false)
})

test("a bill is saved at the editor's rate, and an edit can change it alone", () => {
  const doc = sampleDoc(TODAY)
  const w = new Wallet(doc)
  const form = { type: 0, categoryId: 1, accountId: 1, toAccountId: null, amountCents: 1000, currency: 'USD', feeCents: 0, note: 'Trip', ledgerId: 1, inBudget: true, photo: null, when: null, tagIds: [] }
  const { doc: out, id } = applyEdit(doc, { kind: 'add', form: { ...form, rate: 1.4 }, at: NOW }, NOW)
  assert.equal(out.bills.find(b => b.id === id).rate, 1.4)
  assert.equal(applyEdit(doc, { kind: 'add', form, at: NOW }, NOW).doc.bills.find(b => b.note === 'Trip').rate, w.rate('USD'), 'with none, the copy rate as before')
  const { doc: moved } = applyEdit(out, { kind: 'update', id, changed: { rate: 1.45 } }, NOW)
  assert.equal(moved.bills.find(b => b.id === id).rate, 1.45)
  const { doc: euro } = applyEdit(out, { kind: 'update', id, changed: { currency: 'VND' } }, NOW)
  assert.equal(euro.bills.find(b => b.id === id).rate, w.rate('VND'), "a new currency without a rate given: the copy's")
})

test("a currency's chart: its spans, scale and labels", () => {
  assert.deepEqual(chartRange('month', TODAY), { from: TODAY - 29, to: TODAY })
  assert.deepEqual(chartRange('year', TODAY), { from: TODAY - 364, to: TODAY })
  assert.deepEqual(chartRange('all', TODAY), { from: RATES_FROM, to: TODAY })
  assert.equal(isoDay(RATES_FROM), '2024-03-02')
  assert.deepEqual(rateScale(1.49, 1.56), { bottom: 1.48, top: 1.56, step: 0.02 })
  assert.deepEqual(rateScale(16000, 16700), { bottom: 16000, top: 16800, step: 200 })
  const flat = rateScale(1, 1)
  assert.ok(flat.bottom < 1 && flat.top > 1, 'a flat line in the middle')
  assert.equal(scaleLabel(1.48, 0.02), '1.48')
  assert.equal(scaleLabel(16000, 200), '16000')
  assert.equal(scaleLabel(1.025, 0.025), '1.025')
  assert.equal(scaleLabel(0.000058, 0.000001), '0.000058')
  const month = Array.from({ length: 30 }, (_, i) => TODAY - 29 + i)
  assert.deepEqual(chartTicks(month, 'month').map(t => t.text), ['Nov 19', 'Nov 26', 'Dec 3', 'Dec 10', 'Dec 17'])
  const year = Array.from({ length: 365 }, (_, i) => TODAY - 364 + i)
  assert.deepEqual(chartTicks(year, 'year').map(t => t.text), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])
  const all = Array.from({ length: TODAY - RATES_FROM + 1 }, (_, i) => RATES_FROM + i)
  assert.deepEqual(chartTicks(all, 'all').map(t => t.text), ['Jul', '2025', 'Jul', '2026', 'Jul'])
  const points = [{ day: TODAY - 2, rate: 1.5 }, { day: TODAY, rate: 1.53 }, { day: TODAY - 1, rate: 1.51 }]
  assert.deepEqual(latestPoint(points), { day: TODAY, rate: 1.53 })
  assert.equal(latestPoint([]), null)
  assert.ok(Math.abs(seriesChange(points) - 0.02) < 1e-12)
  assert.equal(seriesChange(points.slice(0, 1)), null)
})

// ---- holdings and net worth at each day's rate ----

/** nextDoc with a house in dollars, valued in June and again in December, and a fund in dollars bought with cash. */
function withDollarHoldings(extra = {}) {
  const doc = withSettings(nextDoc(TODAY), { ratesAuto: true, ratesManual: 'VND', ...extra })
  const top = Math.max(...doc.holdings.map(x => x.id)) + 1
  doc.holdings.push(
    { id: top, name: 'House', kind: 3, symbol: '', currency: 'USD', includeInTotal: true, archived: false, sort: 6, note: '' },
    { id: top + 1, name: 'US fund', kind: 0, symbol: 'VTI', currency: 'USD', includeInTotal: true, archived: false, sort: 7, note: '' })
  doc.valuations.push({ holdingId: top, epochDay: TODAY - 180, valueCents: 50000000 }, { holdingId: top, epochDay: TODAY - 10, valueCents: 52000000 })
  return { doc, house: top, fund: top + 1 }
}

test("net worth values each past month's holdings at that month's rate, and the copy's without one", async () => {
  const { doc, house } = withDollarHoldings()
  const w = new Wallet(doc)
  const x = w.holdings.find(h => h.id === house)
  const kind = worthKindOf(3)
  // Without the server's rates: the copy's (today's) for every day.
  assert.equal(holdingRateOn(w, 'USD', TODAY - 100), 1.52)
  assert.equal(bookOf(w).value(x, TODAY - 100).valueBaseCents, convert(50000000, 1.52))
  // With them: the dollar at A$1.40 until two months ago, A$1.60 since.
  const series = { code: 'USD', base: 'AUD', from: isoDay(TODAY - 400), to: isoDay(TODAY), rates: [{ day: isoDay(TODAY - 400), rate: 1.4 }, { day: isoDay(TODAY - 60), rate: 1.6 }] }
  const book = new RateBook({ async rateSeries () { return series } })
  await book.series('AUD', 'USD', TODAY - 400, TODAY)
  useDayRates(dayRatesFrom(book))
  try {
    assert.equal(holdingRateOn(w, 'USD', TODAY - 100), 1.4)
    assert.equal(holdingRateOn(w, 'USD', TODAY), 1.6)
    assert.equal(holdingRateOn(w, 'AUD', TODAY - 100), 1)
    assert.equal(holdingRateOn(w, 'EUR', TODAY), w.rate('EUR'), 'a currency the server gave nothing for: the copy\'s')
    // Each month's column: the house at that month's rate, today's at today's.
    const without = new Wallet({ ...doc, holdings: doc.holdings.filter(h => h.id !== house) })
    const houseIn = (points, ym) => points.find(p => p.ym === ym).kinds[kind]
    const points = netWorth(w, TODAY)
    const others = netWorth(without, TODAY)
    const old = points.find(p => monthRange(p.ym, w.rules).end < TODAY - 60 && monthRange(p.ym, w.rules).end >= TODAY - 180).ym
    assert.equal(houseIn(points, old) - houseIn(others, old), convert(50000000, 1.4))
    const now = monthOf(TODAY, w.rules)
    assert.equal(houseIn(points, now) - houseIn(others, now), convert(52000000, 1.6))
    assert.equal(points.at(-1).ym, now)
    // Kept by hand, or with Automatic off: the copy's rate, every day.
    for (const settings of [{ ratesManual: 'USD,VND' }, { ratesAuto: false }]) {
      const kept = new Wallet(withDollarHoldings(settings).doc)
      assert.equal(holdingRateOn(kept, 'USD', TODAY - 100), 1.52)
      assert.equal(bookOf(kept).value(kept.holdings.find(h => h.id === house), TODAY - 100).valueBaseCents, convert(50000000, 1.52))
    }
  } finally {
    useDayRates(null)
  }
})

test("a lot's bill is saved at the rate the lot sheet gives it, the lot day's", () => {
  const { doc, fund } = withDollarHoldings()
  const lot = { kind: 'lot.save', holdingId: fund, sale: false, epochDay: TODAY - 40, units: '10', cents: 250000, accountId: 2, at: NOW }
  const { doc: typed, id } = applyEdit(doc, { ...lot, rate: 1.47 }, NOW)
  const billId = typed.lots.find(l => l.id === id).billId
  assert.equal(typed.bills.find(b => b.id === billId).rate, 1.47)
  assert.equal(typed.bills.find(b => b.id === billId).currency, 'USD')
  // Moved to another day, the sheet's new rate; without one (an older page), the bill keeps its own.
  const { doc: moved } = applyEdit(typed, { ...lot, id, epochDay: TODAY - 20, rate: 1.55 }, NOW)
  assert.equal(moved.bills.find(b => b.id === billId).rate, 1.55)
  const { doc: kept } = applyEdit(moved, { ...lot, id, epochDay: TODAY - 21 }, NOW)
  assert.equal(kept.bills.find(b => b.id === billId).rate, 1.55)
  // A new lot without a rate takes the copy's, and a rate of nothing is no rate.
  for (const rate of [undefined, 0, -1, Number.NaN, '1.5']) {
    const { doc: plain, id: other } = applyEdit(doc, { ...lot, rate }, NOW)
    assert.equal(plain.bills.find(b => b.id === plain.lots.find(l => l.id === other).billId).rate, 1.52)
  }
})
