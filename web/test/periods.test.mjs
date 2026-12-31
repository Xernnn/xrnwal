// Accounting months and weeks as the phone places them (domain/Periods.kt): DomainTest's cases.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { dayHeader, dayOf, following, isoDay, localDay, localMinutes, monthLabel, monthOf, monthOfYear, monthRange, parseIsoDay, parseMonth, partLabel, periodRange, periodRules, samePart, timeText, weekRange } from '../lib/periods.js'

const ym = (y, m) => monthOfYear(y, m)
const rules = extra => periodRules(extra)

test('October has 31 days whatever the clocks do', () => {
  const r = monthRange(ym(2026, 10), rules({}))
  assert.equal(r.end - r.start + 1, 31)
})

test('a custom start day, and the month it belongs to', () => {
  const r = monthRange(ym(2026, 3), rules({ startDay: 15 }))
  assert.deepEqual(r, { start: dayOf(2026, 3, 15), end: dayOf(2026, 4, 14) })
  assert.equal(monthOf(dayOf(2026, 4, 2), rules({ startDay: 15 })), ym(2026, 3))
  assert.equal(monthRange(ym(2026, 3), rules({ startDay: 15, belonging: 1 })).start, dayOf(2026, 2, 15))
})

test('a weekend can move a date two months from its calendar month', () => {
  assert.equal(monthOf(dayOf(2026, 3, 1), rules({ startDay: 28, weekendRule: 2 })), ym(2026, 1))
  assert.equal(monthOf(dayOf(2026, 10, 30), rules({ startDay: 1, weekendRule: 1, belonging: 1 })), ym(2026, 12))
})

test('every day belongs to exactly one month whatever the settings', () => {
  for (let startDay = 1; startDay <= 28; startDay += 3) {
    for (const weekendRule of [0, 1, 2]) {
      for (const belonging of [0, 1]) {
        const r = rules({ startDay, weekendRule, belonging })
        for (let day = dayOf(2025, 1, 1); day <= dayOf(2027, 12, 31); day++) {
          const m = monthOf(day, r)
          const holding = []
          for (let k = m - 3; k <= m + 3; k++) {
            const range = monthRange(k, r)
            if (day >= range.start && day <= range.end) holding.push(k)
          }
          assert.deepEqual(holding, [m], `${isoDay(day)} ${JSON.stringify(r)}`)
        }
      }
    }
  }
})

test('the page opens on the accounting month of today', () => {
  assert.equal(monthOf(dayOf(2026, 11, 9), rules({ startDay: 15 })), ym(2026, 10))
})

test('the weekend rule moves the start', () => {
  assert.equal(monthRange(ym(2026, 11), rules({ weekendRule: 1 })).start, dayOf(2026, 10, 30))
  assert.equal(monthRange(ym(2026, 11), rules({ weekendRule: 2 })).start, dayOf(2026, 11, 2))
})

test('a week follows its first day', () => {
  assert.deepEqual(weekRange(dayOf(2026, 11, 6), rules({})), { start: dayOf(2026, 11, 2), end: dayOf(2026, 11, 8) })
  assert.deepEqual(weekRange(dayOf(2026, 11, 6), rules({ firstDayOfWeek: 7 })), { start: dayOf(2026, 11, 1), end: dayOf(2026, 11, 7) })
})

test('start date next month labels the period after its start', () => {
  const r = rules({ startDay: 25, belonging: 1 })
  assert.deepEqual(monthRange(ym(2026, 11), r), { start: dayOf(2026, 10, 25), end: dayOf(2026, 11, 24) })
  assert.equal(monthOf(dayOf(2026, 11, 25), r), ym(2026, 12))
})

test('a period that held the day goes with it, one picked away from it stays (AppUiTest)', () => {
  const eve = dayOf(2026, 12, 31)
  const r = rules({})
  const month = (y, m) => ({ kind: 'month', ym: ym(y, m) })
  assert.deepEqual(following(month(2026, 12), eve, eve + 1, r), month(2027, 1))
  assert.deepEqual(following(month(2026, 10), eve, eve + 1, r), month(2026, 10))
  assert.deepEqual(following({ kind: 'year', year: 2026 }, eve, eve + 1, r), { kind: 'year', year: 2027 })
  assert.deepEqual(following({ kind: 'fy', year: 2026 }, eve, eve + 1, r), { kind: 'fy', year: 2026 })
  assert.deepEqual(following({ kind: 'week', day: eve }, eve, eve + 1, r), { kind: 'week', day: eve })
  assert.deepEqual(following({ kind: 'week', day: eve }, eve, eve + 4, r), { kind: 'week', day: eve + 4 })
  assert.deepEqual(following({ kind: 'custom', start: eve, end: eve }, eve, eve + 1, r), { kind: 'custom', start: eve, end: eve })
  // From the 15th, New Year's Day is still in December's month and year.
  const later = rules({ startDay: 15 })
  assert.deepEqual(following(month(2026, 12), eve, eve + 1, later), month(2026, 12))
  assert.deepEqual(following({ kind: 'year', year: 2026 }, eve, eve + 1, later), { kind: 'year', year: 2026 })
})

test('a period still going is set against the same days of one before it (docs/cases/same-days.json)', () => {
  const { cases } = JSON.parse(readFileSync(new URL('../../docs/cases/same-days.json', import.meta.url), 'utf8'))
  assert.ok(cases.length >= 11)
  const periodOf = p => (p.month ? { kind: 'month', ym: parseMonth(p.month) } : p.year ? { kind: 'year', year: p.year } : { kind: 'fy', year: p.fy })
  for (const c of cases) {
    const r = rules({ startDay: c.startDay })
    const today = parseIsoDay(c.today)
    const { kind } = periodOf(c.period)
    for (const a of c.against) {
      const other = periodRange(periodOf(a.other), r)
      const part = samePart(kind, periodRange(periodOf(c.period), r), other, today)
      assert.deepEqual([isoDay(part.start), isoDay(part.end)], [a.from, a.to], c.name)
      // A month of the same name is a year before, so its days say the year.
      const yearBefore = kind === 'month' && a.other.month.slice(5) === c.period.month.slice(5)
      const name = kind === 'fy' ? 'FY 2025–26' : kind === 'year' ? String(a.other.year) : 'the whole'
      assert.equal(partLabel(kind, name, other, part, yearBefore), a.said ?? name, c.name)
    }
  }
})

test('rolloverFrom reads as the phone reads it', () => {
  assert.equal(parseMonth('2026-10'), ym(2026, 10))
  assert.equal(parseMonth('December'), null)
  assert.equal(parseMonth('2026-13'), null)
  assert.equal(parseMonth(null), null)
})

test('a bill shows the day and time where it was entered', () => {
  // 23:30 on Nov 6 at +10:00 is 13:30 UTC: still Nov 6 on the bill, whatever zone shows it.
  const at = Date.UTC(2026, 10, 6, 13, 30)
  assert.equal(localDay(at, 36000), dayOf(2026, 11, 6))
  assert.equal(localMinutes(at, 36000), 23 * 60 + 30)
  assert.equal(localDay(at, -5 * 3600), dayOf(2026, 11, 6))
  assert.equal(localDay(at, 11 * 3600), dayOf(2026, 11, 7))
})

test('labels as the phone writes them', () => {
  const today = dayOf(2026, 11, 6)
  assert.equal(monthLabel(ym(2026, 11), today), 'Nov')
  assert.equal(monthLabel(ym(2025, 12), today), 'Dec 2025')
  assert.equal(dayHeader(today), 'Nov 6 Fri')
  assert.equal(timeText(9 * 60 + 5, false), '9:05 AM')
  assert.equal(timeText(0, false), '12:00 AM')
  assert.equal(timeText(12 * 60, false), '12:00 PM')
  assert.equal(timeText(21 * 60 + 40, true), '21:40')
  assert.equal(parseIsoDay(isoDay(today)), today)
})
