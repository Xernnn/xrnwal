// The pieces every part of the page builds on: periods, repeats, Upcoming, net worth, and the edit
// registry with its settings edit, Add again today and batches.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit, PROBLEMS } from '../lib/doc.js'
import { EditProblem } from '../lib/edits.js'
import { netWorth } from '../lib/networth.js'
import { dayOf, isoWeek, monthOf, periodLabel, periodRange, shiftPeriod, spanText } from '../lib/periods.js'
import { due, existingBills, longLabel, occurrence, ofWheel, shortLabel, upcoming } from '../lib/schedule.js'
import { billDay, Wallet } from '../lib/wallet.js'
import { richDoc, sampleDoc } from './sample.mjs'

const rules = { startDay: 1, weekend: 0, belonging: 0, firstDayOfWeek: 1 }
const day = dayOf(2026, 12, 17)

test('periods read and step as the phone does', () => {
  assert.deepEqual(isoWeek(dayOf(2026, 1, 1)), { week: 1, year: 2026 })
  assert.deepEqual(isoWeek(dayOf(2027, 1, 1)), { week: 53, year: 2026 })
  assert.equal(periodLabel({ kind: 'week', day }, rules, day), 'Week 51')
  assert.equal(periodLabel({ kind: 'week', day: dayOf(2025, 6, 2) }, rules, day), 'Week 23 2025')
  assert.equal(periodLabel({ kind: 'year', year: 2026 }, rules, day), '2026')
  assert.equal(spanText(dayOf(2026, 11, 2), dayOf(2026, 11, 8), day), 'Nov 2 - 8')
  assert.equal(spanText(dayOf(2026, 10, 26), dayOf(2026, 11, 1), day), 'Oct 26 - Nov 1')
  assert.equal(spanText(dayOf(2025, 1, 5), dayOf(2026, 1, 10), day), 'Jan 5, 2025 - Jan 10, 2026')
  assert.equal(spanText(dayOf(2025, 3, 1), dayOf(2025, 3, 9), day), 'Mar 1 - 9, 2025')
  assert.deepEqual(periodRange({ kind: 'week', day }, { ...rules, firstDayOfWeek: 7 }), { start: dayOf(2026, 12, 13), end: dayOf(2026, 12, 19) })
  assert.deepEqual(shiftPeriod({ kind: 'custom', start: 10, end: 14 }, -1), { kind: 'custom', start: 5, end: 9 })
  const year = periodRange({ kind: 'year', year: 2026 }, { ...rules, startDay: 25 })
  assert.deepEqual(year, { start: dayOf(2026, 1, 25), end: dayOf(2027, 1, 24) })
})

test('repeats fall on the dates the phone gives them', () => {
  const start = dayOf(2026, 1, 31)
  const monthly = { kind: 'MONTHLY', value: 31, every: 1 }
  assert.deepEqual([0, 1, 2].map(i => occurrence(monthly, start, i)), [dayOf(2026, 1, 31), dayOf(2026, 2, 28), dayOf(2026, 3, 31)])
  // A day of the month before the start's opens next month.
  assert.equal(occurrence({ kind: 'MONTHLY', value: 5, every: 1 }, dayOf(2026, 1, 20), 0), dayOf(2026, 2, 5))
  // Weekly on Monday from a Thursday: the next Monday, then every second one.
  assert.deepEqual([0, 1].map(i => occurrence({ kind: 'WEEKLY', value: 1, every: 2 }, day, i)), [dayOf(2026, 12, 21), dayOf(2027, 1, 4)])
  assert.equal(occurrence({ kind: 'YEARLY', value: 1, every: 1 }, dayOf(2028, 2, 29), 1), dayOf(2029, 2, 28))
  assert.equal(occurrence({ kind: 'EVERY_N_DAYS', value: 10, every: 1 }, day, 3), day + 30)
  assert.equal(shortLabel(ofWheel(2, 'WEEKS', day)), 'Every 2 Weeks')
  assert.equal(longLabel(ofWheel(2, 'WEEKS', day)), 'Every 2 Weeks on Thu')
  assert.equal(longLabel(ofWheel(1, 'MONTHS', day)), 'Monthly on day 17')
  assert.equal(longLabel(ofWheel(3, 'DAYS', day)), 'Every 3 Days')
})

test('a rule is due up to now, and Upcoming shows the next week of every rule', () => {
  const today = dayOf(2026, 12, 17)
  const doc = richDoc(today)
  const w = new Wallet(doc)
  const ledgers = new Set([1, 2])
  const accounts = new Set(w.accountById.keys())
  const phone = w.ruleById.get(1)
  assert.deepEqual(due(phone, { day: today, minutes: 600 }, ledgers, accounts), [])
  assert.equal(due({ ...phone, generated: 1 }, { day: today, minutes: 600 }, ledgers, accounts).length, 2)
  assert.deepEqual(due(phone, { day: today, minutes: 600 }, new Set([2]), accounts), [], 'no ledger, nothing due')
  const up = upcoming(w, { day: today, minutes: 600 }, 0)
  assert.deepEqual(up.bills.map(u => [u.rule.id, u.day - today]), [[2, 1], [1, 2]])
  assert.equal(up.expenseCents, 4500)
  assert.equal(upcoming(w, { day: today, minutes: 600 }, 2).bills.length, 0)
  const recorded = w.bills.filter(b => b.recurringId === 1)
  const dates = [occurrence({ kind: 'MONTHLY', value: phone.repeatValue, every: 1 }, phone.startEpochDay, 0)]
  const found = existingBills({ ...phone, id: 9 }, w.bills.map(b => ({ ...b, recurringId: null })), dates, new Set(), billDay)
  assert.equal(found.get(dates[0]).id, recorded.find(b => billDay(b) === dates[0]).id)
})

test('net assets month by month end on today’s figure', () => {
  const today = dayOf(2026, 12, 17)
  const w = new Wallet(richDoc(today))
  const points = netWorth(w, today)
  assert.equal(points.length, 12)
  assert.equal(points.at(-1).ym, monthOf(today, w.rules))
  assert.equal(points.at(-1).cents, w.netAssets().net)
  assert.ok(points[0].cents !== points.at(-1).cents)
})

test('the settings edit changes only what it may, and keeps keys it does not know', () => {
  const doc = sampleDoc(dayOf(2026, 12, 17))
  const { doc: out } = applyEdit(doc, { kind: 'settings', changed: { nickname: '  Alex ', cardStyle: 3, rolloverFrom: '2026-11' } })
  const s = JSON.parse(out.settings)
  assert.equal(s.nickname, 'Alex')
  assert.equal(s.cardStyle, 3)
  assert.equal(s.rolloverFrom, '2026-11')
  assert.deepEqual(s.laterSetting, { kept: true })
  const off = JSON.parse(applyEdit(out, { kind: 'settings', changed: { rolloverFrom: undefined } }).doc.settings)
  assert.equal('rolloverFrom' in off, false)
  for (const bad of [{ pinHash: 'x' }, { cardStyle: 9 }, { homeLedger: 2 }, { baseCurrency: 'USD' }]) {
    assert.throws(() => applyEdit(doc, { kind: 'settings', changed: bad }), e => e instanceof EditProblem && e.code === 'setting')
  }
  assert.ok(PROBLEMS.setting)
})

test('Add again today copies a bill to now with its tags and photo, recorded by no rule', () => {
  const today = dayOf(2026, 12, 17)
  const doc = richDoc(today)
  const now = Date.UTC(2026, 11, 17, 3, 0)
  const rule = doc.bills.find(b => b.recurringId === 1)
  const { doc: out, id } = applyEdit(doc, { kind: 'bill.again', id: 5, at: now })
  const copy = out.bills.find(b => b.id === id)
  const first = doc.bills.find(b => b.id === 5)
  assert.equal(copy.amountCents, first.amountCents)
  assert.equal(copy.atMillis, now)
  assert.deepEqual(out.billTags.filter(t => t.billId === id).map(t => t.tagId), [1])
  const again = applyEdit(doc, { kind: 'bill.again', id: rule.id, at: now })
  assert.equal(again.doc.bills.find(b => b.id === again.id).recurringId, null)
})

test('a batch is all or nothing', () => {
  const doc = sampleDoc(dayOf(2026, 12, 17))
  const { doc: out } = applyEdit(doc, { kind: 'batch', edits: [{ kind: 'settings', changed: { cardStyle: 2 } }, { kind: 'delete', id: 1 }] })
  assert.equal(JSON.parse(out.settings).cardStyle, 2)
  assert.equal(out.bills.some(b => b.id === 1), false)
  assert.throws(() => applyEdit(doc, { kind: 'batch', edits: [{ kind: 'settings', changed: { cardStyle: 2 } }, { kind: 'delete', id: 999 }] }))
  assert.equal(JSON.parse(doc.settings).cardStyle, 1, 'the copy given is never changed')
})
