// Subscriptions (docs/next.md part 5) on made-up bills: the shared cases (docs/cases/subscriptions.json
// and subscription-totals.json), which the phone runs too, the pieces of the rule on their own, and the
// page's choices kept in the copy.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyEdit, EditProblem } from '../lib/doc.js'
import { ruleFrom } from '../lib/edits/tax.js'
import { allocationIndex } from '../lib/allocation.js'
import { dayOf, isoDay, localDay, parseIsoDay, plusMonths, weekday } from '../lib/periods.js'
import { cadenceBetween, close, decisionOf, dueNotice, findSubscriptions, monthly, MONTHLY, NOT_ONE, raisedNotice, stepOn, stoppedBy, subscriptionKey, subscriptionList, subscriptionsOf, subscriptionTotals, TRACKED, twelfth, WEEKLY, YEARLY, yearly } from '../lib/subscriptions.js'
import { Wallet } from '../lib/wallet.js'
import { at, nextDoc } from './sample.mjs'
import { ROOT } from './support.mjs'

const D = (y, m, d) => dayOf(y, m, d)
const file = JSON.parse(readFileSync(join(ROOT, 'docs', 'cases', 'subscriptions.json'), 'utf8'))

test('every shared case: what is found, what the page shows and the phone\'s notices', () => {
  assert.ok(file.cases.length >= 12)
  for (const c of file.cases) {
    const today = parseIsoDay(c.today)
    const bills = c.bills.map(b => ({ ...b, day: parseIsoDay(b.day) }))
    const found = findSubscriptions(bills, today)
    const iso = d => (d === null ? null : isoDay(d))
    assert.deepEqual(found.map(f => ({ ...f, lastDay: iso(f.lastDay), nextDue: iso(f.nextDue), upSince: iso(f.upSince) })), c.found, c.name)
    const shown = subscriptionList(found, c.decisions)
    assert.deepEqual(shown.list.map(s => s.key), c.shown, c.name)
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
  // Only the tracked one costs: Rent is found, nothing decided, and listed without counting.
  assert.ok(list.some(s => s.key === 'rent' && s.status === null))
  assert.equal(perYear, 1299 * 12)
  assert.equal(perMonth, 1299)
  const hub = hubSubscriptions(doc, TODAY)
  assert.deepEqual([perMonth, perYear], [hub.monthCents, hub.yearCents])
  assert.deepEqual(subscriptionsOf(w, doc, TODAY).ended, [])
})

// ---- what the tracked ones cost, as xrnhub's Review counts it ----

const TOTALS = JSON.parse(readFileSync(join(ROOT, 'docs', 'cases', 'subscription-totals.json'), 'utf8'))

/** The totals case as a copy: one ledger, its bills at noon on their own day. */
function totalsDoc(input) {
  return {
    version: 4,
    settings: JSON.stringify(input.settings),
    ledgers: [{ id: 1, name: 'General', cover: 0, currency: input.settings.baseCurrency, sort: 0 }],
    accounts: input.accounts,
    categories: input.categories,
    billShares: input.billShares,
    billParts: [],
    subscriptions: input.subscriptions,
    bills: input.bills.map(({ day, ...b }) => ({ ...b, ledgerId: 1, atMillis: parseIsoDay(day) * 86400000 + 12 * 3600000, offsetSeconds: 0 }))
  }
}

/**
 * xrnhub's figure on [today], as server/hublib/moneyreview.py's subscriptions() works it out, over the
 * raw copy; written apart from lib/subscriptions.js so that each checks the other.
 */
function hubSubscriptions(doc, today) {
  const index = allocationIndex(doc)
  const casefold = t => [...(typeof t === 'string' ? t : '').trim()].map(c => (c === 'ß' ? 'ss' : c.toLowerCase())).join('')
  const expenses = (doc.bills ?? []).filter(b => b.type === 0).map(b => ({ b, day: localDay(b.atMillis, b.offsetSeconds), cents: index.of(b).ownBase }))
  const PER_YEAR = { weekly: 52, monthly: 12, yearly: 1 }
  // step_on: a week, or java.time's plusMonths of 1 or 12; stopped, two steps and 3 days before today.
  const step = (day, perYear) => (perYear === 52 ? day + 7 : plusMonths(day, perYear === 12 ? 1 : 12))
  const items = []
  for (const sub of doc.subscriptions ?? []) {
    if (sub.status !== 0) continue
    const names = new Set([casefold(sub.name), casefold(sub.key)].filter(n => n !== ''))
    const rid = sub.recurringId
    const mine = expenses.filter(({ b }) => (rid != null ? b.recurringId === rid : (sub.categoryId == null || b.categoryId === sub.categoryId) && names.has(casefold(b.note))))
    const last = mine.reduce((best, x) => (best === null || x.day > best.day || (x.day === best.day && x.cents > best.cents) ? x : best), null)
    const perYear = PER_YEAR[casefold(sub.cadence)]
    if (last && perYear && step(step(last.day, perYear), perYear) + 3 < today) continue
    items.push({ id: sub.id, lastCents: last ? last.cents : null, yearCents: last && perYear ? last.cents * perYear : 0 })
  }
  const yearCents = items.reduce((a, x) => a + x.yearCents, 0)
  // Python's round: a half goes to the even neighbour.
  const low = Math.floor(yearCents / 12)
  const half = yearCents - low * 12 === 6
  const monthCents = half ? (low % 2 === 0 ? low : low + 1) : Math.round(yearCents / 12)
  return { count: items.length, yearCents, monthCents, items }
}

test('the shared totals case: the page counts the tracked ones as xrnhub\'s Review does, to the cent', () => {
  const doc = totalsDoc(TOTALS.input)
  const today = parseIsoDay(TOTALS.input.today)
  const e = TOTALS.expected
  const hub = hubSubscriptions(doc, today)
  assert.deepEqual(hub, { count: e.count, yearCents: e.perYear, monthCents: e.perMonth, items: e.items })
  const w = new Wallet(doc)
  const { list, ended, perMonth, perYear } = subscriptionsOf(w, doc, today)
  assert.deepEqual([perMonth, perYear], [e.perMonth, e.perYear])
  // The year's total is six over a multiple of 24: the month rounds to the even cent, not up.
  assert.equal(perMonth, (perYear - 6) / 12)
  assert.notEqual(perMonth, Math.round(perYear / 12))
  // Two charges late, Old app and Podcast have stopped: listed under Ended, counted in neither figure.
  // Language app, its third day after the second step missed being today, still counts.
  const keyOf = id => TOTALS.input.subscriptions.find(x => x.id === id).key
  assert.deepEqual(e.ended.map(keyOf), ['old app', 'podcast'])
  assert.deepEqual(ended.map(s => s.key).sort(), ['old app', 'podcast'])
  assert.ok(!list.some(s => e.ended.map(keyOf).includes(s.key)))
  assert.ok(list.some(s => s.key === 'language app' && s.status === TRACKED))
  // Rent is found and listed, nothing decided; it doesn't count.
  assert.ok(list.some(s => s.key === 'rent' && s.status === null))
  assert.ok(!e.items.some(i => TOTALS.input.subscriptions.find(x => x.id === i.id).key === 'rent'))
})

test('the totals take each tracked row\'s newest bill, its own part, by its rule or its name', () => {
  const bills = [
    { type: 0, categoryId: 1, note: 'Music', recurringId: null, day: 10, own: 1199 },
    { type: 0, categoryId: 1, note: ' MUSIC ', recurringId: null, day: 40, own: 1299 },
    { type: 1, categoryId: 1, note: 'Music', recurringId: null, day: 50, own: 9999 },
    { type: 0, categoryId: 2, note: 'Music', recurringId: null, day: 60, own: 8888 },
    { type: 0, categoryId: 3, note: 'Gym', recurringId: 7, day: 30, own: 2500 },
    { type: 0, categoryId: 3, note: 'Gym', recurringId: null, day: 35, own: 7777 }
  ]
  const rows = [
    { id: 1, key: 'music', name: 'Music', categoryId: 1, cadence: 'MONTHLY', status: TRACKED, recurringId: null },
    { id: 2, key: 'gym', name: 'Gym', categoryId: 3, cadence: 'WEEKLY', status: TRACKED, recurringId: 7 },
    { id: 3, key: 'music', name: 'Music', categoryId: null, cadence: 'YEARLY', status: NOT_ONE, recurringId: null },
    { id: 4, key: 'none', name: 'None', categoryId: 1, cadence: 'MONTHLY', status: TRACKED, recurringId: null }
  ]
  const t = subscriptionTotals(rows, bills, 45)
  assert.deepEqual(t.items, [{ id: 1, lastCents: 1299, yearCents: 1299 * 12 }, { id: 2, lastCents: 2500, yearCents: 2500 * 52 }, { id: 4, lastCents: null, yearCents: 0 }])
  assert.equal(t.count, 3)
  assert.deepEqual(t.ended, [])
  assert.equal(t.perYear, 1299 * 12 + 2500 * 52)
  // The gym's last charge was day 30: due 37 and 44, and 3 days on is 47. On day 48 it has stopped.
  assert.deepEqual(subscriptionTotals(rows, bills, 47).ended, [])
  const late = subscriptionTotals(rows, bills, 48)
  assert.deepEqual([late.ended, late.items.map(i => i.id), late.perYear], [[2], [1, 4], 1299 * 12])
  // Month ends step as java.time's plusMonths, one step after the other: 31 Jan, 28 Feb, 28 Mar.
  const jan31 = dayOf(2026, 1, 31)
  assert.equal(stoppedBy(jan31, MONTHLY, dayOf(2026, 3, 31)), false)
  assert.equal(stoppedBy(jan31, MONTHLY, dayOf(2026, 4, 1)), true)
  assert.deepEqual([twelfth(18), twelfth(30), twelfth(31), twelfth(-6), twelfth(-18)], [2, 2, 3, 0, -2])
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
