// The financial year on the laptop page (docs/next.md part 4): Reports' figures for one, by its
// calendar months from the month it starts. lib/periods.js's own rules are tested in analysis.test.mjs.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasBills } from '../lib/home.js'
import { averageUnits, byMonths, focusMonth, monthWindow, pace, trend } from '../lib/insights.js'
import { dayOf, fyOf, fyRange, monthOfYear, periodLabel, periodRange, shiftPeriod } from '../lib/periods.js'
import { billDay, EXPENSE, ownCents, Wallet } from '../lib/wallet.js'
import { nextDoc } from './sample.mjs'

const D = (y, m, d) => dayOf(y, m, d)
const TODAY = D(2026, 11, 20)

test('a financial year goes by its twelve calendar months, from the month it starts', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const period = { kind: 'fy', year: 2026 }
  const range = periodRange(period, w.rules)
  assert.deepEqual(range, fyRange(2026, w.rules))
  assert.ok(byMonths(period) && byMonths({ kind: 'year', year: 2026 }) && !byMonths({ kind: 'month', ym: 0 }))
  const points = trend(w.bills, period, range, EXPENSE, w.rules)
  assert.equal(points.length, 12)
  assert.deepEqual(points.map(p => p.label), ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'])
  assert.equal(points[0].day, D(2026, 7, 1))
  assert.equal(points[6].ym, monthOfYear(2027, 1))
  // Your own part of each, as Reports counts a split or shared bill.
  const inYear = w.bills.filter(b => b.type === EXPENSE && billDay(b) >= range.start && billDay(b) <= range.end)
  assert.equal(points.reduce((s, p) => s + p.cents, 0), inYear.reduce((s, b) => s + ownCents(b), 0))
  const nov = points[4].cents
  assert.equal(nov, inYear.filter(b => billDay(b) >= D(2026, 11, 1) && billDay(b) <= D(2026, 11, 30)).reduce((s, b) => s + ownCents(b), 0))
  // The average divides by the months begun: July to November.
  assert.equal(averageUnits(period, range, TODAY, w.rules), 5)
  assert.equal(averageUnits({ kind: 'fy', year: 2025 }, fyRange(2025, w.rules), TODAY, w.rules), 12)
  // The month charts cover the year's own months and open on today's.
  const months = monthWindow(period, range, w.rules)
  assert.deepEqual([months[0], months[11]], [monthOfYear(2026, 7), monthOfYear(2027, 6)])
  assert.equal(focusMonth(period, months, TODAY, w.rules), monthOfYear(2026, 11))
  assert.equal(focusMonth({ kind: 'fy', year: 2025 }, monthWindow({ kind: 'fy', year: 2025 }, fyRange(2025, w.rules), w.rules), TODAY, w.rules), monthOfYear(2026, 6))
  // Its pace is set against the financial year before.
  const p = pace(w.bills, period, TODAY, w.rules)
  assert.equal(p.steps, 12)
  assert.equal(p.elapsed, 5)
  assert.deepEqual(p.before, { kind: 'fy', year: 2025 })
  assert.equal(periodLabel(period, w.rules, TODAY), 'FY 2026–27')
  assert.deepEqual(shiftPeriod(period, 1), { kind: 'fy', year: 2027 })
})

test('a financial year\'s trend counts only your own part of a shared bill', () => {
  const doc = nextDoc(TODAY)
  const period = { kind: 'fy', year: 2026 }
  const whole = new Wallet(doc)
  const range = periodRange(period, whole.rules)
  const bill = whole.bills.find(b => b.type === EXPENSE && billDay(b) >= D(2026, 11, 1) && billDay(b) <= D(2026, 11, 30) && b.amountCents > 1000)
  const before = trend(whole.bills, period, range, EXPENSE, whole.rules)[4].cents
  doc.accounts.push({ id: 9101, name: 'Sam', kind: 2, icon: '🙂', color: 0xff888888, currency: 'AUD', openingCents: 0, includeInTotal: true, archived: false, sort: 99 })
  doc.billShares = [...(doc.billShares ?? []), { billId: bill.id, accountId: 9101, amountCents: 1000 }]
  const w = new Wallet(doc)
  const after = trend(w.bills, period, range, EXPENSE, w.rules)[4].cents
  assert.equal(after, before - Math.round(1000 * (bill.rate ?? 1)))
})

test('a financial year starting in January is the calendar year, by the calendar', () => {
  const doc = nextDoc(TODAY, { settings: { fyStartMonth: 1, startDay: 15 } })
  const w = new Wallet(doc)
  const range = periodRange({ kind: 'fy', year: 2026 }, w.rules)
  assert.deepEqual(range, { start: D(2026, 1, 1), end: D(2026, 12, 31) })
  const points = trend(w.bills, { kind: 'fy', year: 2026 }, range, EXPENSE, w.rules)
  assert.equal(points[0].label, 'Jan')
  assert.equal(points[0].day, D(2026, 1, 1))
})

test('a financial year has bills when any bill falls on its days, by the calendar', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const first = Math.min(...w.bills.map(billDay))
  const firstFy = fyOf(first, w.rules)
  assert.equal(hasBills(w, { kind: 'fy', year: 2026 }), true)
  assert.equal(hasBills(w, { kind: 'fy', year: firstFy }), true)
  assert.equal(hasBills(w, { kind: 'fy', year: firstFy - 1 }), false)
  assert.equal(hasBills(w, { kind: 'fy', year: 2028 }), false)
})
