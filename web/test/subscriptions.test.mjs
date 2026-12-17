// Subscriptions (docs/next.md part 5) on made-up bills: the shared cases (docs/cases/subscriptions.json),
// which the phone runs too, and the pieces of the rule on their own.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { dayOf, isoDay, parseIsoDay } from '../lib/periods.js'
import { cadenceBetween, close, decisionOf, dueNotice, findSubscriptions, monthly, MONTHLY, raisedNotice, stepOn, subscriptionKey, subscriptionList, WEEKLY, YEARLY, yearly } from '../lib/subscriptions.js'
import { ROOT } from './support.mjs'

const D = (y, m, d) => dayOf(y, m, d)
const file = JSON.parse(readFileSync(join(ROOT, 'docs', 'cases', 'subscriptions.json'), 'utf8'))

test('every shared case: what is found, what the page shows, its totals and the phone\'s notices', () => {
  assert.ok(file.cases.length >= 12)
  for (const c of file.cases) {
    const today = parseIsoDay(c.today)
    const bills = c.bills.map(b => ({ ...b, day: parseIsoDay(b.day) }))
    const found = findSubscriptions(bills, today)
    const iso = d => (d === null ? null : isoDay(d))
    assert.deepEqual(found.map(f => ({ ...f, lastDay: iso(f.lastDay), nextDue: iso(f.nextDue), upSince: iso(f.upSince) })), c.found, c.name)
    const shown = subscriptionList(found, c.decisions)
    assert.deepEqual(shown.list.map(s => s.key), c.shown, c.name)
    assert.deepEqual([shown.perMonth, shown.perYear], [c.perMonth, c.perYear], c.name)
    const notices = shown.list.flatMap(s => [raisedNotice(s, today), dueNotice(s, today)].filter(Boolean))
      .map(k => (k.startsWith('due:') ? k.replace(/:(\d+)$/, (_, d) => `:${isoDay(+d)}`) : k))
    assert.deepEqual(notices, c.notices, c.name)
  }
})

test('a note is a key however it is written', () => {
  assert.equal(subscriptionKey('  Netflix.com '), 'netflix com')
  assert.equal(subscriptionKey('Điện thoại'), 'dien thoai')
  assert.equal(subscriptionKey('Café  Crème'), 'cafe creme')
  assert.equal(subscriptionKey('***'), '')
  assert.equal(subscriptionKey(null), '')
})

test('a step is a week, a month or a year on, give or take three days', () => {
  assert.equal(cadenceBetween(D(2026, 1, 1), D(2026, 1, 8)), WEEKLY)
  assert.equal(cadenceBetween(D(2026, 1, 1), D(2026, 1, 5)), WEEKLY)
  assert.equal(cadenceBetween(D(2026, 1, 1), D(2026, 1, 4)), null)
  assert.equal(cadenceBetween(D(2026, 1, 1), D(2026, 1, 11)), WEEKLY)
  assert.equal(cadenceBetween(D(2026, 1, 1), D(2026, 1, 12)), null)
  assert.equal(cadenceBetween(D(2026, 1, 31), D(2026, 2, 28)), MONTHLY)
  assert.equal(cadenceBetween(D(2026, 1, 31), D(2026, 3, 3)), MONTHLY)
  assert.equal(cadenceBetween(D(2026, 1, 31), D(2026, 3, 4)), null)
  assert.equal(cadenceBetween(D(2024, 2, 29), D(2025, 2, 28)), YEARLY)
  assert.equal(cadenceBetween(D(2025, 6, 1), D(2026, 6, 5)), null)
  assert.equal(stepOn(D(2026, 1, 31), MONTHLY), D(2026, 2, 28))
  assert.equal(stepOn(D(2024, 2, 29), YEARLY), D(2025, 2, 28))
})

test('amounts within 10% of each other, by the smaller', () => {
  assert.ok(close(1000, 1100))
  assert.ok(!close(1000, 1101))
  assert.ok(close(1100, 1000))
  assert.ok(close(5, 5))
})

test('a year and a month of each cadence', () => {
  assert.deepEqual([yearly(1000, WEEKLY), yearly(1000, MONTHLY), yearly(1000, YEARLY)], [52000, 12000, 1000])
  assert.deepEqual([monthly(1000, WEEKLY), monthly(1000, MONTHLY), monthly(1000, YEARLY)], [4333, 1000, 83])
  assert.equal(monthly(6, YEARLY), 1) // 0.5 rounds up
})

test('the decision kept for a key is its row with the lowest id', () => {
  const rows = [{ id: 9, key: 'a', status: 0 }, { id: 3, key: 'a', status: 1 }, { id: 1, key: 'b', status: 0 }]
  assert.equal(decisionOf(rows, 'a').id, 3)
  assert.equal(decisionOf(rows, 'c'), null)
  assert.equal(decisionOf(undefined, 'a'), null)
})
