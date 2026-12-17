// Subscriptions (docs/next.md part 5) on made-up bills: the shared cases (docs/cases/subscriptions.json),
// which the phone runs too, the pieces of the rule on their own, and the page's choices kept in the copy.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyEdit, EditProblem } from '../lib/doc.js'
import { ruleFrom } from '../lib/edits/tax.js'
import { dayOf, isoDay, parseIsoDay, weekday } from '../lib/periods.js'
import { cadenceBetween, close, decisionOf, dueNotice, findSubscriptions, monthly, MONTHLY, NOT_ONE, raisedNotice, stepOn, subscriptionKey, subscriptionList, subscriptionsOf, TRACKED, WEEKLY, YEARLY, yearly } from '../lib/subscriptions.js'
import { Wallet } from '../lib/wallet.js'
import { at, nextDoc } from './sample.mjs'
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

// ---- the page's reading and its choices ----

const TODAY = D(2026, 11, 20)

test('the page reads every ledger\'s bills: Music tracked and up, coffee hidden, the rest found', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const { list, perMonth, perYear, hidden } = subscriptionsOf(w, doc, TODAY)
  const music = list.find(s => s.key === 'music')
  assert.equal(music.status, TRACKED)
  assert.equal(music.lastCents, 1299)
  assert.ok(music.upSince !== null)
  assert.deepEqual(hidden.map(s => s.key), ['flat white'])
  assert.ok(!list.some(s => s.key === 'flat white'))
  const live = list.filter(s => !s.ended)
  assert.equal(perMonth, live.reduce((a, s) => a + s.monthlyBase, 0))
  assert.equal(perYear, live.reduce((a, s) => a + s.yearlyBase, 0))
})

test('Make recurring fills a rule from the subscription: its newest price, from the next due day, for ever', () => {
  const bill = { ledgerId: 2, accountId: 5, inBudget: false }
  const base = { key: 'music', name: 'Music', categoryId: 9, currency: 'AUD', lastCents: 1299, lastDay: D(2026, 11, 30), nextDue: D(2026, 12, 30) }
  const monthlyRule = ruleFrom({ ...base, cadence: MONTHLY }, bill, 375)
  assert.deepEqual(monthlyRule, {
    ledgerId: 2, type: 0, categoryId: 9, accountId: 5, toAccountId: null, amountCents: 1299, currency: 'AUD', note: 'Music',
    startEpochDay: D(2026, 12, 30), repeatKind: 'MONTHLY', repeatValue: 30, every: 1, minuteOfDay: 375, times: 0, inBudget: false, tagIds: ''
  })
  const weeklyRule = ruleFrom({ ...base, cadence: WEEKLY, nextDue: D(2026, 12, 7) }, bill)
  assert.deepEqual([weeklyRule.repeatKind, weeklyRule.repeatValue, weeklyRule.minuteOfDay], ['WEEKLY', weekday(D(2026, 12, 7)), 480])
  const yearlyRule = ruleFrom({ ...base, cadence: YEARLY, nextDue: D(2027, 11, 30) }, { ledgerId: 1 })
  assert.deepEqual([yearlyRule.repeatKind, yearlyRule.repeatValue, yearlyRule.accountId, yearlyRule.inBudget], ['YEARLY', 1, null, true])
})

test('Track, Not a subscription and taking it back are kept by key, the lowest id\'s row changed', () => {
  let doc = nextDoc(TODAY)
  const now = at(TODAY, 9 * 60)
  const rent = { key: 'rent', name: 'Rent', categoryId: 4, cadence: MONTHLY }
  let r = applyEdit(doc, { kind: 'subscription.decide', subscription: rent, status: TRACKED }, now)
  doc = r.doc
  assert.deepEqual(doc.subscriptions.find(d => d.id === r.id), { id: r.id, key: 'rent', name: 'Rent', categoryId: 4, cadence: 'MONTHLY', status: 0, recurringId: null })
  doc = applyEdit(doc, { kind: 'subscription.decide', subscription: rent, status: NOT_ONE }, now).doc
  assert.equal(doc.subscriptions.filter(d => d.key === 'rent').length, 1)
  assert.equal(decisionOf(doc.subscriptions, 'rent').status, NOT_ONE)
  doc = applyEdit(doc, { kind: 'subscription.undecide', key: 'rent' }, now).doc
  assert.equal(decisionOf(doc.subscriptions, 'rent'), null)
  assert.ok(doc.subscriptions.some(d => d.key === 'music'), 'the others stay')
  assert.throws(() => applyEdit(doc, { kind: 'subscription.decide', subscription: rent, status: 7 }, now), EditProblem)
  assert.throws(() => applyEdit(doc, { kind: 'subscription.decide', subscription: { ...rent, cadence: 'DAILY' }, status: 0 }, now), EditProblem)
  // Two rows for one key (two devices at once): the lowest id is the one changed.
  doc.subscriptions.push({ id: 1, key: 'music', name: 'Music', categoryId: 9, cadence: 'MONTHLY', status: 1, recurringId: null })
  doc = applyEdit(doc, { kind: 'subscription.decide', subscription: { key: 'music', name: 'Music', categoryId: 9, cadence: MONTHLY }, status: TRACKED }, now).doc
  assert.equal(doc.subscriptions.find(d => d.id === 1).status, TRACKED)
})

test('Make recurring saves the rule and links it, tracked, in one step', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const music = subscriptionsOf(w, doc, TODAY).list.find(s => s.key === 'music')
  const newest = w.billById.get(music.billIds[music.billIds.length - 1])
  const r = applyEdit(doc, { kind: 'subscription.recurring', subscription: { key: 'music', name: 'Music', categoryId: 9, cadence: MONTHLY }, rule: ruleFrom(music, newest, 360) }, at(TODAY, 9 * 60))
  const rule = r.doc.recurring.find(x => x.id === r.id)
  assert.deepEqual([rule.amountCents, rule.startEpochDay, rule.repeatKind, rule.times, rule.generated], [1299, music.nextDue, 'MONTHLY', 0, 0])
  const decision = r.doc.subscriptions.find(d => d.key === 'music')
  assert.deepEqual([decision.status, decision.recurringId], [TRACKED, r.id])
  // Nothing recorded for days gone by.
  assert.equal(r.doc.bills.length, doc.bills.length)
  // A rule the editor would refuse refuses the whole step.
  assert.throws(() => applyEdit(doc, { kind: 'subscription.recurring', subscription: { key: 'x', name: 'X', categoryId: null, cadence: MONTHLY }, rule: { ...ruleFrom(music, newest), categoryId: 12345 } }, at(TODAY, 9 * 60)), EditProblem)
})
