// Reports' figures as the phone works them (data/Insights.kt, Stats in data/Snapshot.kt, the scales
// of ui/Charts.kt and ui/Reports.kt): the cases of the app's InsightsTest, ReportsTest and DomainTest,
// and the traps its spec names, on made-up wallets.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  average, averageUnits, axisFigure, budgetAt, categoryBills, compact, daily, dearestDay, elapsed, filterActive, fitLabel, fitLabels, flows,
  focusMonth, inRange, liveFilter, matchesFilter, mix, monthWindow, niceStep, pace, pointTitle, reportBills, running, scaleSpan, scaleTop, shade,
  shadeCuts, topBills, trend, trendScale, tick, weekdayAverages
} from '../lib/insights.js'
import { netWorth } from '../lib/networth.js'
import { dayOf, monthOfYear, monthRange, periodRange, periodRules, ymd } from '../lib/periods.js'
import { EXPENSE, INCOME, TRANSFER, totals, Wallet } from '../lib/wallet.js'
import { at, richDoc } from './sample.mjs'

const ym = (y, m) => monthOfYear(y, m)
const rules = (extra = {}) => periodRules(extra)
const month = (y, m) => ({ kind: 'month', ym: ym(y, m) })
const year = y => ({ kind: 'year', year: y })
const D = (y, m, d) => dayOf(y, m, d)

let nextId = 1
/** A bill at noon on [day] (UTC unless [offset] given), as InsightsTest's bill(). */
function bill(day, cents, { type = EXPENSE, category = null, offset = 0, minutes = 12 * 60, ...rest } = {}) {
  return { id: nextId++, ledgerId: 1, type, categoryId: category, accountId: null, toAccountId: null, amountCents: cents, currency: 'AUD', rate: 1.0, feeCents: 0, toAmountCents: null, note: '', photo: null, atMillis: at(day, minutes, offset), inBudget: true, recurringId: null, offsetSeconds: offset, ...rest }
}

function wallet({ settings = {}, ...lists } = {}) {
  return new Wallet({ version: 3, settings: JSON.stringify(settings), ledgers: [{ id: 1, name: 'Daily' }, { id: 2, name: 'Trip' }], ...lists })
}

const billsOf = list => wallet({ bills: list }).bills
const today = D(2026, 11, 19)

// ---- the filter ----

test('the filter matches a ledger, an account on either side of a transfer, or any chosen tag', () => {
  const w = wallet({
    tags: [{ id: 1, name: 'Work' }, { id: 2, name: 'Family' }],
    accounts: [{ id: 1, name: 'Cash' }, { id: 2, name: 'Everyday' }],
    bills: [
      bill(D(2026, 11, 2), 100, { accountId: 1 }),
      bill(D(2026, 11, 3), 200, { accountId: 2, ledgerId: 2 }),
      bill(D(2026, 11, 4), 300, { type: TRANSFER, accountId: 2, toAccountId: 1 }),
      bill(D(2026, 11, 5), 400, { accountId: null })
    ],
    billTags: [{ billId: nextId - 4, tagId: 1 }, { billId: nextId - 1, tagId: 2 }]
  })
  const ids = f => w.bills.filter(b => matchesFilter(b, f, w)).map(b => b.amountCents).sort((a, b) => a - b)
  assert.deepEqual(ids({ tags: [], ledgers: [], accounts: [] }), [100, 200, 300, 400])
  assert.deepEqual(ids({ tags: [], ledgers: [2], accounts: [] }), [200])
  assert.deepEqual(ids({ tags: [], ledgers: [], accounts: [1] }), [100, 300], 'a transfer into the account counts')
  assert.deepEqual(ids({ tags: [1, 2], ledgers: [], accounts: [] }), [100, 400])
  assert.deepEqual(ids({ tags: [1], ledgers: [1], accounts: [2] }), [], 'every group must match')
  assert.equal(filterActive({ tags: [], ledgers: [], accounts: [] }), false)
  assert.equal(filterActive({ tags: [], ledgers: [1], accounts: [] }), true)
  assert.deepEqual(liveFilter({ tags: [1, 9], ledgers: [3], accounts: [2] }, w), { tags: [1], ledgers: [], accounts: [2] })
})

test('Reports counts future bills only with Include future bills on', () => {
  const list = [bill(today, 1_000), bill(today + 1, 2_000)]
  const on = wallet({ bills: list, settings: { includeFuture: true } })
  const off = wallet({ bills: list, settings: { includeFuture: false } })
  const none = { tags: [], ledgers: [], accounts: [] }
  assert.deepEqual(reportBills(on, none, today).map(b => b.amountCents).sort(), [1_000, 2_000])
  assert.deepEqual(reportBills(off, none, today).map(b => b.amountCents), [1_000])
  // So the trend, the ranking's totals and the top bills leave tomorrow out too.
  const nov = periodRange(month(2026, 11), rules())
  assert.equal(totals(inRange(reportBills(off, none, today), nov)).expense, 1_000)
  assert.deepEqual(topBills(reportBills(off, none, today), EXPENSE).map(b => b.amountCents), [1_000])
})

// ---- the trend ----

test('the average divides by the calendar days so far, or the whole period once it is over', () => {
  const r = rules()
  const sep = month(2026, 9)
  assert.equal(averageUnits(sep, periodRange(sep, r), D(2026, 11, 6), r), 30)
  const aug = month(2026, 8)
  assert.equal(averageUnits(aug, periodRange(aug, r), D(2026, 11, 6), r), 31)
  const nov = month(2026, 11)
  assert.equal(averageUnits(nov, periodRange(nov, r), D(2026, 11, 6), r), 6, 'today counts')
  const y = year(2026)
  assert.equal(averageUnits(y, periodRange(y, r), D(2026, 11, 6), r), 11)
  assert.equal(average(987654, averageUnits(y, periodRange(y, r), D(2026, 11, 6), r)), 89787)
  assert.equal(average(5, 2), 3, 'halves round up, as Kotlin rounds')
  assert.equal(average(100, 0), 0)
  // A week and a custom span count days the same way.
  const week = { kind: 'week', day: D(2026, 11, 16) }
  assert.equal(averageUnits(week, periodRange(week, r), D(2026, 11, 19), r), 4)
  const custom = { kind: 'custom', start: D(2026, 1, 1), end: D(2026, 3, 31) }
  assert.equal(averageUnits(custom, periodRange(custom, r), D(2026, 11, 19), r), 90)
})

test('a month with a daylight-saving change divides by all its days, not its hours', () => {
  // Sydney moves to summer time on 4 October 2026: the phone's original counted October from hours
  // and divided by 30. Bills keep the offset they were entered at.
  const before = 10 * 3600
  const after = 11 * 3600
  const list = [
    bill(D(2026, 10, 1), 3_100, { offset: before }),
    bill(D(2026, 10, 5), 3_100, { offset: after, minutes: 30 }),
    bill(D(2026, 10, 31), 3_100, { offset: after, minutes: 23 * 60 + 50 })
  ]
  const w = wallet({ bills: list })
  const r = w.rules
  const oct = month(2026, 10)
  const range = periodRange(oct, r)
  assert.equal(averageUnits(oct, range, D(2026, 11, 19), r), 31)
  const points = trend(w.bills, oct, range, EXPENSE, r)
  assert.equal(points.length, 31)
  assert.deepEqual(points.filter(p => p.cents).map(p => ymd(p.day).d), [1, 5, 31], 'each on its own day, by its own offset')
  assert.equal(average(totals(inRange(w.bills, range)).expense, averageUnits(oct, range, D(2026, 11, 19), r)), 300)
})

test('a year is twelve accounting months, as Home and the month charts count them', () => {
  // Months from the 25th: 2026's January runs from 25 January to 24 February, its December to 24
  // January 2027.
  const late = rules({ startDay: 25 })
  const y = year(2026)
  const range = periodRange(y, late)
  assert.deepEqual(range, { start: D(2026, 1, 25), end: D(2027, 1, 24) })
  const list = billsOf([
    bill(D(2026, 1, 10), 1_000), // December 2025's
    bill(D(2026, 2, 10), 2_000), // January's
    bill(D(2026, 2, 26), 4_000), // February's
    bill(D(2027, 1, 10), 8_000) // December's
  ])
  const points = trend(list, y, range, EXPENSE, late)
  assert.deepEqual(points.map(p => p.cents), [2_000, 4_000, ...new Array(9).fill(0), 8_000])
  assert.equal(points[0].day, D(2026, 1, 25))
  assert.deepEqual(points.map(p => p.label).slice(0, 3), ['Jan', 'Feb', 'Mar'])
  assert.equal(points.reduce((s, p) => s + p.cents, 0), totals(inRange(list, range)).expense)
  assert.deepEqual(flows(list, monthWindow(y, range, late), late).map(f => f.expense), points.map(p => p.cents))
  // The average divides by the accounting months begun: 20 November is still October's.
  assert.equal(averageUnits(y, range, D(2026, 11, 20), late), 10)
  assert.equal(averageUnits(y, range, D(2026, 11, 25), late), 11)
  assert.equal(elapsed(y, range, D(2026, 11, 25), 12, late), 11)
  // From the 1st a year is the calendar's.
  assert.deepEqual(periodRange(y, rules()), { start: D(2026, 1, 1), end: D(2026, 12, 31) })
})

test('a month counted in the month it ends in runs from the 25th before', () => {
  const late = rules({ startDay: 25, belonging: 1 })
  const dec = month(2026, 12)
  const range = periodRange(dec, late)
  assert.deepEqual(range, { start: D(2026, 11, 25), end: D(2026, 12, 24) })
  const points = trend(billsOf([bill(D(2026, 11, 25), 700), bill(D(2026, 12, 25), 900)]), dec, range, EXPENSE, late)
  assert.equal(points.length, 30)
  assert.deepEqual([points[0].label, points[0].cents, points[29].label], ['25', 700, '24'])
  assert.equal(points.reduce((s, p) => s + p.cents, 0), 700, "the 25th of December is January's")
})

test('the trend counts only its type, in the base currency at each bill\'s own rate', () => {
  const nov = month(2026, 11)
  const range = periodRange(nov, rules())
  const list = billsOf([
    bill(D(2026, 11, 3), 1_000),
    bill(D(2026, 11, 3), 2_500_000, { currency: 'VND', rate: 0.0000588 }),
    bill(D(2026, 11, 3), 9_000, { type: INCOME }),
    bill(D(2026, 11, 3), 5_000, { type: TRANSFER })
  ])
  assert.equal(trend(list, nov, range, EXPENSE, rules())[2].cents, 1_147)
  assert.equal(trend(list, nov, range, INCOME, rules())[2].cents, 9_000)
})

const days = (from, count) => Array.from({ length: count }, (_, i) => from + i)

test('a chart with room labels every point', () => {
  assert.deepEqual(fitLabels(days(D(2026, 11, 16), 7), false, 11), [0, 1, 2, 3, 4, 5, 6])
  assert.deepEqual(fitLabels(Array.from({ length: 12 }, (_, i) => D(2026, i + 1, 1)), true, 12), [...Array(12).keys()])
})

test('a fitted month is labelled every third day, a quarter on the 1st, 11th and 21st, a year on month starts', () => {
  const november = days(D(2026, 11, 1), 30)
  assert.deepEqual(fitLabels(november, false, 11).map(i => ymd(november[i]).d), [1, 4, 7, 10, 13, 16, 19, 22, 25, 28])
  const quarter = days(D(2026, 8, 22), 90)
  const q = fitLabels(quarter, false, 11).map(i => quarter[i])
  assert.equal(q[0], D(2026, 9, 1))
  assert.ok(q.every(d => [1, 11, 21].includes(ymd(d).d)))
  assert.ok(q.length <= 11)
  const yearOfDays = days(D(2026, 1, 1), 365)
  const labelled = fitLabels(yearOfDays, false, 11).map(i => yearOfDays[i])
  assert.deepEqual(labelled.map(d => ymd(d).m), [1, 3, 5, 7, 9, 11])
  assert.ok(labelled.every(d => ymd(d).d === 1))
  // Twelve months squeezed to four labels: every third.
  assert.deepEqual(fitLabels(Array.from({ length: 12 }, (_, i) => D(2026, i + 1, 1)), true, 4), [0, 3, 6, 9])
})

test('no two labels come closer than the room allows', () => {
  const spans = [28, 29, 30, 31].map(n => days(D(2026, 1, 15), n)).concat([28, 30, 31].map(n => days(D(2026, 2, 1), n)))
  for (let room = 4; room <= 14; room++) {
    for (const list of spans) {
      const labelled = fitLabels(list, false, room)
      const gap = Math.ceil(list.length / room)
      for (let i = 1; i < labelled.length; i++) assert.ok(labelled[i] - labelled[i - 1] >= gap, `room ${room}`)
      assert.ok(labelled.length <= room)
    }
  }
})

test("a fitted label names a month on its 1st; a chosen point reads its date or its month and year", () => {
  assert.equal(fitLabel({ label: '1', day: D(2026, 12, 1) }, false), 'Dec')
  assert.equal(fitLabel({ label: '12', day: D(2026, 12, 12) }, false), '12')
  assert.equal(fitLabel({ label: 'Mar', day: D(2026, 3, 1) }, true), 'Mar')
  assert.equal(pointTitle({ label: '12', day: D(2026, 11, 12) }, false), 'Nov 12')
  assert.equal(pointTitle({ label: 'Oct', day: D(2026, 10, 1), ym: ym(2026, 10) }, true), 'Oct 2026')
})

test('the trend scale has five rows of a round step', () => {
  assert.equal(niceStep(0), 100)
  assert.equal(niceStep(1), 0.2)
  assert.equal(niceStep(54), 20)
  assert.equal(niceStep(1290), 500)
  assert.deepEqual(trendScale([{ cents: 0 }]), { step: 1, rows: 5, top: 5 }, 'no spending still reads 0 to 5')
  assert.deepEqual(trendScale([{ cents: 120 }]), { step: 1, rows: 5, top: 5 }, 'never steps of under a dollar')
  assert.deepEqual(trendScale([{ cents: 129_000 }, { cents: 500 }]), { step: 500, rows: 5, top: 2500 })
  assert.deepEqual(trendScale([{ cents: 540_000 }]), { step: 2000, rows: 5, top: 10000 })
  assert.deepEqual(trendScale([{ cents: 2_600_000 }]), { step: 10000, rows: 5, top: 50000 })
  assert.equal(axisFigure(2500), '2.5k')
  assert.equal(axisFigure(3000), '3k')
  assert.equal(axisFigure(600), '600')
  assert.equal(axisFigure(0.4), '0')
})

// ---- the pace ----

test('a running total adds up each step', () => {
  assert.deepEqual(running([5, 0, 7, 8]), [5, 5, 12, 20])
})

test('only the days so far of the current period are drawn', () => {
  const r = rules()
  const nov = month(2026, 11)
  assert.equal(elapsed(nov, periodRange(nov, r), today, 30, r), 19)
  const oct = month(2026, 10)
  assert.equal(elapsed(oct, periodRange(oct, r), today, 31, r), 31)
  const dec = month(2026, 12)
  assert.equal(elapsed(dec, periodRange(dec, r), today, 31, r), 0)
  const y = year(2026)
  assert.equal(elapsed(y, periodRange(y, r), today, 12, r), 11)
})

test('the pace runs this month against the last, with the budget spread evenly across the month', () => {
  const r = rules()
  const list = billsOf([
    bill(D(2026, 10, 1), 10_000),
    bill(D(2026, 10, 31), 5_000),
    bill(D(2026, 11, 2), 3_000),
    bill(D(2026, 11, 19), 1_000),
    bill(D(2026, 11, 25), 99_000) // after today: drawn once its day comes
  ])
  const p = pace(list, month(2026, 11), today, r, 300_000)
  assert.equal(p.steps, 30)
  assert.equal(p.elapsed, 19)
  assert.equal(p.now.length, 19)
  assert.equal(p.then.length, 31)
  assert.equal(p.count, 31)
  assert.deepEqual([p.now[0], p.now[1], p.now[18]], [0, 3_000, 4_000])
  assert.deepEqual(p.against[0], { cents: 10_000, step: 0, label: '1 Oct' })
  assert.deepEqual(p.against[18], { cents: 10_000, step: 18, label: '1–19 Oct' })
  assert.equal(p.budget, 300_000)
  assert.deepEqual([budgetAt(p, 0), budgetAt(p, 29)], [0, 300_000])
  // No budget for a week, a year or a custom span; none at all when there is nothing to compare.
  assert.equal(pace(list, { kind: 'week', day: D(2026, 11, 16) }, today, r, 300_000).budget, null)
  assert.equal(pace(list, month(2026, 12), today, r, 300_000), null, 'nothing of December has begun')
  assert.equal(pace(list, month(2026, 6), today, r, 300_000), null, 'neither June nor May spent anything')
  assert.equal(pace(list, month(2026, 11), today, r, null).budget, null)
  assert.equal(pace(list, month(2026, 11), today, r, 0).budget, null)
})

test('a month that has ended is set against the whole of the one before, one still going against as many days', () => {
  const r = rules()
  const list = billsOf([bill(D(2026, 10, 1), 1_000), bill(D(2026, 10, 31), 5_000), bill(D(2026, 11, 2), 3_000), bill(D(2026, 12, 1), 700), bill(D(2027, 1, 31), 40)])
  const nov = month(2026, 11)
  // On its last day November is still going: 30 days of October.
  assert.deepEqual(pace(list, nov, D(2026, 11, 30), r).against.at(-1), { cents: 1_000, step: 29, label: '1–30 Oct' })
  const over = pace(list, nov, D(2026, 12, 1), r)
  assert.deepEqual(over.against.at(-1), { cents: 6_000, step: 30, label: 'Oct' })
  assert.deepEqual(over.against[14], { cents: 1_000, step: 14, label: '1–15 Oct' }, 'an earlier day of it still finds its own')
  // New Year's Day against one day of December; and February's 28 days, all of them, against January.
  assert.deepEqual(pace(list, month(2027, 1), D(2027, 1, 1), r).against, [{ cents: 700, step: 0, label: '1 Dec' }])
  assert.deepEqual(pace(list, month(2027, 2), D(2027, 3, 1), r).against.at(-1), { cents: 40, step: 30, label: 'Jan' })
})

test("a year's running month is set against the same days a year before, and counts nothing dated ahead", () => {
  const r = rules()
  const list = billsOf([
    bill(D(2025, 10, 5), 2_000), bill(D(2025, 11, 10), 1_000), bill(D(2025, 11, 25), 90_000), bill(D(2025, 12, 1), 8_000),
    bill(D(2026, 10, 5), 2_500), bill(D(2026, 11, 2), 3_000),
    bill(D(2026, 11, 28), 7_000) // dated ahead, with Include future on
  ])
  const p = pace(list, year(2026), D(2026, 11, 20), r)
  assert.equal(p.now.at(-1), 5_500, "the 28th's bill is not in it yet")
  assert.deepEqual(p.against.at(-1), { cents: 3_000, step: 10, label: '2025 to 20 Nov' })
  assert.deepEqual(p.against[9], { cents: 2_000, step: 9, label: '2025 to 31 Oct' }, 'October is over: all of it')
  assert.equal(p.then[10], 93_000, 'the line itself is of whole months')
  assert.deepEqual(pace(list, year(2026), D(2027, 1, 1), r).against.at(-1), { cents: 101_000, step: 11, label: '2025' })
  assert.deepEqual(pace(list, { kind: 'fy', year: 2026 }, D(2026, 11, 20), r).against.at(-1), { cents: 3_000, step: 4, label: 'FY 2025–26 to 20 Nov' })
})

test("a year's pace steps through its accounting months against the year before", () => {
  const late = rules({ startDay: 25 })
  const list = billsOf([bill(D(2025, 3, 1), 4_000), bill(D(2026, 1, 26), 1_000), bill(D(2026, 3, 1), 2_000)])
  const p = pace(list, year(2026), D(2026, 3, 10), late)
  assert.equal(p.steps, 12)
  assert.equal(p.elapsed, 2, 'January and February have begun')
  assert.deepEqual(p.now, [1_000, 3_000])
  assert.deepEqual(p.then.slice(0, 3), [0, 4_000, 4_000])
})

// ---- days ----

test("one big day doesn't pale the rest", () => {
  const values = [...Array.from({ length: 10 }, (_, i) => (i + 1) * 1_000), 165_000, 0]
  const cuts = shadeCuts(values)
  assert.deepEqual(cuts, [5_000, 8_000, 10_000])
  assert.equal(shade(0, cuts), 0)
  assert.equal(shade(1_000, cuts), 1)
  assert.equal(shade(5_000, cuts), 1, 'a cut is the top of its shade')
  assert.equal(shade(6_000, cuts), 2)
  assert.equal(shade(9_000, cuts), 3)
  assert.equal(shade(165_000, cuts), 4)
  assert.deepEqual(shadeCuts([0]), [])
})

test('the days of a range with spending, and the dearest of them', () => {
  const list = billsOf([bill(D(2026, 11, 2), 3_000), bill(D(2026, 11, 2), 1_500), bill(D(2026, 11, 5), 4_500), bill(D(2026, 11, 7), 900, { type: INCOME }), bill(D(2026, 10, 30), 99_000)])
  const byDay = daily(list, periodRange(month(2026, 11), rules()))
  assert.deepEqual([...byDay].sort((a, b) => a[0] - b[0]), [[D(2026, 11, 2), 4_500], [D(2026, 11, 5), 4_500]])
  assert.equal(dearestDay(byDay), D(2026, 11, 5), 'the latest of equals')
  assert.equal(dearestDay(new Map()), null)
  assert.deepEqual([...daily(list, periodRange(month(2026, 11), rules()), INCOME)], [[D(2026, 11, 7), 900]])
})

test('a weekday average counts the days it came round with nothing spent, and leaves out recurring bills', () => {
  // November 2026 up to Thursday the 19th: three Mondays (2, 9, 16), three Thursdays.
  const range = { start: D(2026, 11, 1), end: D(2026, 11, 30) }
  const list = billsOf([
    bill(D(2026, 11, 2), 3_000),
    bill(D(2026, 11, 2), 1_500),
    bill(D(2026, 11, 16), 1_500),
    bill(D(2026, 11, 19), 900),
    bill(D(2026, 11, 23), 50_000), // after today: not counted yet
    bill(D(2026, 11, 9), 165_000, { recurringId: 3 }) // recorded by a rule: a date, not a habit
  ])
  const averages = weekdayAverages(list, range, today)
  assert.equal(averages.get(1), 2_000)
  assert.equal(averages.get(4), 300)
  assert.equal(averages.get(7), 0)
  assert.equal(averages.size, 7)
  // A period still to come counts its first day only.
  assert.equal(weekdayAverages(list, { start: D(2026, 12, 1), end: D(2026, 12, 31) }, today).get(2), 0)
})

// ---- twelve months ----

test('the month charts cover a year\'s own months, or the twelve up to the period', () => {
  const r = rules()
  assert.deepEqual(monthWindow(year(2025), periodRange(year(2025), r), r), Array.from({ length: 12 }, (_, i) => ym(2025, i + 1)))
  const months = monthWindow(month(2026, 3), periodRange(month(2026, 3), r), r)
  assert.deepEqual([months[0], months[11], months.length], [ym(2025, 4), ym(2026, 3), 12])
  // A week ends in the month holding its last day; with months from the 25th that can be the next.
  const late = rules({ startDay: 25 })
  const week = { kind: 'week', day: D(2026, 11, 23) }
  assert.equal(monthWindow(week, periodRange(week, late), late)[11], ym(2026, 11))
  assert.equal(monthWindow(week, periodRange(week, rules()), rules())[11], ym(2026, 11))
})

test('income and expenses count accounting months, and transfers neither', () => {
  // With months starting on the 15th and counted in the month they end in, October 20 is November's.
  const late = rules({ startDay: 15, belonging: 1 })
  const list = billsOf([
    bill(D(2026, 10, 20), 4_000),
    bill(D(2026, 10, 10), 1_000),
    bill(D(2026, 10, 21), 100_000, { type: INCOME }),
    bill(D(2026, 10, 22), 5_000, { type: TRANSFER })
  ])
  const f = flows(list, [ym(2026, 10), ym(2026, 11)], late)
  assert.deepEqual(f[0], { ym: ym(2026, 10), income: 0, expense: 1_000, net: -1_000 })
  assert.deepEqual(f[1], { ym: ym(2026, 11), income: 100_000, expense: 4_000, net: 96_000 })
})

test('the category mix keeps the largest top-level categories and groups the rest', () => {
  const categories = [
    { id: 1, type: 0, name: 'Food', icon: '🍗' },
    { id: 2, type: 0, name: 'Lunch', icon: '🍱', parentId: 1 },
    { id: 3, type: 0, name: 'Rent', icon: '🏠' },
    { id: 4, type: 0, name: 'Fun', icon: '🎬' }
  ]
  const w = wallet({
    categories,
    bills: [
      bill(D(2026, 10, 3), 50_000, { category: 3 }),
      bill(D(2026, 11, 3), 50_000, { category: 3 }),
      bill(D(2026, 10, 4), 2_000, { category: 1 }),
      bill(D(2026, 11, 4), 3_000, { category: 2 }), // a subcategory counts towards its parent
      bill(D(2026, 11, 5), 1_500, { category: 4 }),
      bill(D(2026, 11, 6), 700),
      bill(D(2026, 11, 6), 300, { category: 77 }), // a category deleted since: the rest
      bill(D(2026, 9, 6), 9_999, { category: 4 }), // outside the months
      bill(D(2026, 11, 6), 9_999, { type: INCOME, category: 4 })
    ]
  })
  const months = [ym(2026, 10), ym(2026, 11)]
  const slices = mix(w, w.bills, months, rules(), 2)
  assert.deepEqual(slices.map(s => s.category?.name ?? null), ['Rent', 'Food', null])
  assert.deepEqual(slices[0].perMonth, [50_000, 50_000])
  assert.deepEqual(slices[1].perMonth, [2_000, 3_000])
  assert.deepEqual(slices[2].perMonth, [0, 2_500])
  assert.equal(slices[2].total, 2_500)
  // With room for every category the rest is only what has no category.
  const all = mix(w, w.bills, months, rules(), 5)
  assert.deepEqual(all.map(s => s.category?.name ?? null), ['Rent', 'Food', 'Fun', null])
  assert.deepEqual(mix(w, [], months, rules()), [])
})

test('the month charts open on the month holding today in this year, else the last', () => {
  const r = rules()
  const t = D(2026, 11, 19)
  const months2026 = monthWindow(year(2026), periodRange(year(2026), r), r)
  assert.equal(focusMonth(year(2026), months2026, t, r), ym(2026, 11))
  assert.equal(focusMonth(year(2025), monthWindow(year(2025), periodRange(year(2025), r), r), t, r), ym(2025, 12))
  assert.equal(focusMonth(month(2026, 3), monthWindow(month(2026, 3), periodRange(month(2026, 3), r), r), t, r), ym(2026, 3))
  // Months from the 25th: 28 December is January 2027's, so 2026 opens on its last month.
  const late = rules({ startDay: 25 })
  assert.equal(focusMonth(year(2026), monthWindow(year(2026), periodRange(year(2026), late), late), D(2026, 12, 28), late), ym(2026, 12))
})

test('net assets over the window stop at now and open with twelve points at most', () => {
  const t = D(2026, 11, 19)
  const w = new Wallet(richDoc(t))
  const r = w.rules
  const months = monthWindow(month(2026, 11), periodRange(month(2026, 11), r), r)
  const points = netWorth(w, t, { through: months[11] })
  assert.ok(points.length >= 2 && points.length <= 12)
  assert.equal(points[points.length - 1].ym, ym(2026, 11))
  assert.equal(points[points.length - 1].cents, w.netAssets().net)
  // A later window still ends now.
  const later = netWorth(w, t, { through: ym(2027, 3) })
  assert.equal(later[later.length - 1].ym, ym(2026, 11))
})

// ---- ranking and the top bills ----

test('the top ten are the largest by base amount, equals in their order, and only their type', () => {
  const list = billsOf([
    ...Array.from({ length: 12 }, (_, i) => bill(D(2026, 11, 1 + i), (i + 1) * 100)),
    bill(D(2026, 11, 14), 1_200),
    bill(D(2026, 11, 15), 99_999, { type: INCOME }),
    bill(D(2026, 11, 16), 250_000_000, { currency: 'VND', rate: 0.0000588 }) // 14,700 cents in the base
  ])
  const top = topBills(list, EXPENSE)
  assert.equal(top.length, 10)
  assert.deepEqual(top.slice(0, 4).map(b => b.amountCents), [250_000_000, 1_200, 1_200, 1_100])
  assert.ok(top[1].atMillis > top[2].atMillis, 'equals keep the list\'s newest-first order')
  assert.deepEqual(topBills(list, INCOME).map(b => b.amountCents), [99_999])
})

test('a ranking row opens exactly the bills it counts', () => {
  const w = wallet({
    categories: [{ id: 1, type: 0, name: 'Food' }, { id: 2, type: 0, name: 'Coffee', parentId: 1 }, { id: 3, type: 0, name: 'Rent' }],
    bills: [bill(D(2026, 11, 2), 1_000, { category: 1 }), bill(D(2026, 11, 3), 450, { category: 2 }), bill(D(2026, 11, 4), 50_000, { category: 3 }), bill(D(2026, 11, 5), 300), bill(D(2026, 11, 6), 200, { category: 66 })]
  })
  const sum = list => list.reduce((s, b) => s + b.amountCents, 0)
  for (const topLevel of [true, false]) {
    for (const rank of w.ranking(w.bills, EXPENSE, topLevel)) {
      const opened = categoryBills(w, w.bills, EXPENSE, rank.category?.id ?? null, topLevel)
      assert.equal(opened.length, rank.count)
      assert.equal(sum(opened), rank.cents)
    }
  }
  assert.equal(categoryBills(w, w.bills, EXPENSE, 1, true).length, 2, 'Food holds Coffee at the top level')
  assert.equal(categoryBills(w, w.bills, EXPENSE, 1, false).length, 1)
  assert.equal(categoryBills(w, w.bills, EXPENSE, null, true).length, 2, 'uncategorised and deleted')
})

// ---- scales and figures ----

test('a chart scale ends just past its highest figure on a round one', () => {
  assert.equal(scaleTop(440_000), 500_000)
  assert.equal(scaleTop(260_000), 300_000)
  assert.equal(scaleTop(380_000), 400_000)
  assert.equal(scaleTop(400_000), 400_000)
  assert.equal(scaleTop(0), 10_000)
  assert.equal(scaleTop(-5), 10_000)
})

test('a scale for net assets can go below zero and never collapses', () => {
  assert.deepEqual(scaleSpan(-120_000, 380_000), { bottom: -250_000, top: 500_000, step: 250_000 })
  const flat = scaleSpan(1_000_000, 1_000_000)
  assert.ok(flat.top > flat.bottom)
  assert.ok(flat.bottom <= 1_000_000 && flat.top >= 1_000_000)
  assert.deepEqual(scaleSpan(0, 0), { bottom: 0, top: 5_000, step: 5_000 })
})

test('chart figures are short', () => {
  assert.equal(compact(5_420), '54')
  assert.equal(compact(123_456), '1.2k')
  assert.equal(compact(300_000), '3k')
  assert.equal(compact(-389_000), '-3.9k')
  assert.equal(compact(16_500_000), '165k')
  assert.equal(compact(150_000_000), '1.5m')
  assert.equal(compact(115_000), '1.1k', "1.15 is a hair under, as BigDecimal reads the double")
  assert.equal(compact(125_000), '1.3k', 'halves round up')
  assert.equal(compact(0), '0')
  assert.equal(tick(250), '2.5', 'a scale keeps its half under ten')
  assert.equal(tick(500), '5')
  assert.equal(tick(150_000), '1.5k')
  assert.equal(tick(-250), '-2.5')
})

test("the made-up year's figures add up across the cards", () => {
  const t = D(2026, 11, 19)
  const w = new Wallet(richDoc(t))
  const r = w.rules
  const bills = reportBills(w, { tags: [], ledgers: [], accounts: [] }, t)
  const y = year(2026)
  const range = periodRange(y, r)
  const points = trend(bills, y, range, EXPENSE, r)
  const f = flows(bills, monthWindow(y, range, r), r)
  assert.deepEqual(points.map(p => p.cents), f.map(x => x.expense))
  const m = mix(w, bills, monthWindow(y, range, r), r)
  assert.ok(m.length <= 6)
  for (let i = 0; i < 12; i++) assert.equal(m.reduce((s, sl) => s + sl.perMonth[i], 0), f[i].expense)
  // A month's daily points add up to its total too.
  const nov = month(2026, 11)
  const novRange = periodRange(nov, r)
  assert.equal(trend(bills, nov, novRange, EXPENSE, r).reduce((s, p) => s + p.cents, 0), totals(inRange(bills, novRange)).expense)
  assert.equal(monthRange(ym(2026, 11), r).start, novRange.start)
})
