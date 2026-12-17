// Split bills and people on the laptop page (docs/next.md part 3), on the made-up version-4 wallet
// (sample.mjs nextDoc): every figure that sums by type or category counts only your own part, by the
// shared rule (docs/cases/allocation.json); the balances of your accounts and of people; net assets;
// and the rest of the page that names a bill's account (splits-saving.test.mjs has the editor's side).
// The figures were worked out by hand from the five bills between you and Sam and Riley:
//
//   Supermarket  $124.80  Everyday  parts Food $90.00, Household $34.80
//   Dinner        $90.00  Everyday  Food; Sam and Riley owe $30.00 each, yours $30.00
//   Groceries     $60.00  Everyday  parts Food $40.00, Household $20.00; Sam owes $20.00, yours $40.00:
//                                   Food 4000 × 4000 / 6000 = 2666.67, Household 1333.33, the cent left
//                                   to Food's larger remainder: $26.67 and $13.33
//   Present       $45.00  Riley     Gift: all yours, and you owe Riley
//   Settle up     $30.00  Sam → Everyday
//
// So your spending is 12480 + 3000 + 4000 + 4500 = 23980: Food 9000 + 3000 + 2667 = 14667 (3 bills),
// Household 3480 + 1333 = 4813 (2 bills), Gift 4500 (1). Sam owes 3000 + 2000 − 3000 = 2000; you owe
// Riley 4500 − 3000 = 1500.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allocate } from '../lib/allocation.js'
import { readBills, writeBills } from '../lib/csv.js'
import { applyEdit } from '../lib/doc.js'
import { accountName } from '../lib/editor.js'
import { applyQuery, emptyQuery } from '../lib/filter.js'
import { categoryBills, categorySum, daily, flows, mix, topBills, trend, weekdayAverages } from '../lib/insights.js'
import { categoryInUse } from '../lib/manage.js'
import { dayOf, monthOf, monthRange } from '../lib/periods.js'
import { byCategoryOf, carriedBalance, EXPENSE, INCOME, ownCents, PERSON, totals, Wallet } from '../lib/wallet.js'
import { at, nextDoc, OFFSET } from './sample.mjs'

const TODAY = dayOf(2026, 11, 20)
const NOW = Date.UTC(2026, 10, 20, 3, 0)
const run = (doc, edit) => applyEdit(doc, edit, NOW)
const NOTES = ['Supermarket', 'Dinner', 'Groceries', 'Present for Mum', 'Settle up']

/** nextDoc with only the five bills between you and the people, and their parts and shares. */
function fiveDoc() {
  const doc = nextDoc(TODAY)
  doc.bills = doc.bills.filter(b => NOTES.includes(b.note))
  return doc
}

const named = (doc, note) => doc.bills.find(b => b.note === note)
const person = (doc, name) => doc.accounts.find(a => a.kind === PERSON && a.name === name)
const household = doc => doc.categories.find(c => c.name === 'Household')

// ---- the figures ----

test('totals, budgets and the carried balance count your own part of a split or shared bill', () => {
  const w = new Wallet(fiveDoc())
  assert.deepEqual(totals(w.bills), { expense: 23980, income: 0 })
  assert.equal(carriedBalance(w.bills, TODAY), -23980)
  const ym = monthOf(TODAY, w.rules)
  assert.equal(w.budget(ym, TODAY, 100000).spentCents, 23980)
  // Food's budget counts Food's parts (and its subcategories'), not the bills' categories.
  assert.equal(w.budget(ym, TODAY, 50000, 1).spentCents, 14667)
  assert.equal(w.budget(ym, TODAY, 50000, household(w).id).spentCents, 4813)
  assert.equal(w.budget(ym, TODAY, 50000, 7).spentCents, 4500)
  // Rollover's carried spending too.
  const rolled = new Wallet({ ...fiveDoc(), settings: JSON.stringify({ ...JSON.parse(fiveDoc().settings), rolloverFrom: '2026-11' }) })
  assert.equal(rolled.carried(ym + 1, TODAY + 30, 100000), 100000 - 23980)
})

test('the ranking counts each part under its own category, and a split bill once in each row', () => {
  const w = new Wallet(fiveDoc())
  const ranks = w.ranking(w.bills, EXPENSE, true)
  assert.deepEqual(ranks.map(r => [r.category?.name, r.cents, r.count]), [['Food', 14667, 3], ['Household', 4813, 2], ['Gift', 4500, 1]])
  assert.equal(Math.round(ranks[0].share * 100), Math.round((14667 * 10000) / 23980))
  // A row's bills and what it counts of them.
  const food = categoryBills(w, w.bills, EXPENSE, 1, true)
  assert.deepEqual(food.map(b => b.note).sort(), ['Dinner', 'Groceries', 'Supermarket'])
  assert.equal(categorySum(w, food, EXPENSE, 1, true), 14667)
  assert.equal(categorySum(w, categoryBills(w, w.bills, EXPENSE, household(w).id, true), EXPENSE, household(w).id, true), 4813)
})

test('the trend, days, months, mix and top bills count your own part', () => {
  const w = new Wallet(fiveDoc())
  const range = monthRange(monthOf(TODAY, w.rules), w.rules)
  const byDay = daily(w.bills, range)
  assert.equal(byDay.get(TODAY - 3), 12480)
  assert.equal(byDay.get(TODAY - 6), 3000)
  assert.equal(byDay.get(TODAY - 10), 4000)
  assert.equal(byDay.get(TODAY - 12), 4500)
  const points = trend(w.bills, { kind: 'month' }, range, EXPENSE, w.rules)
  assert.equal(points.reduce((s, p) => s + p.cents, 0), 23980)
  const months = [monthOf(TODAY, w.rules)]
  assert.deepEqual(flows(w.bills, months, w.rules).map(f => [f.expense, f.income]), [[23980, 0]])
  assert.deepEqual(mix(w, w.bills, months, w.rules).map(s => [s.category?.name ?? null, s.total]), [['Food', 14667], ['Household', 4813], ['Gift', 4500]])
  assert.deepEqual(topBills(w.bills, EXPENSE).map(b => b.note), ['Supermarket', 'Present for Mum', 'Groceries', 'Dinner'])
  // The weekday averages add up to what was spent on the days counted.
  const week = weekdayAverages(w.bills, { start: TODAY - 13, end: TODAY - 7 }, TODAY)
  assert.equal([...week.values()].reduce((s, c) => s + c, 0), 4000 + 4500)
})

test('a bill nobody shares is the whole bill in its own category; a person-paid one is all yours', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const plain = w.bills.find(b => b.note === 'Rent')
  assert.equal(ownCents(plain), 129000)
  assert.deepEqual(byCategoryOf(plain), [[4, 129000]])
  const present = w.bills.find(b => b.note === 'Present for Mum')
  assert.equal(ownCents(present), 4500)
  assert.deepEqual(byCategoryOf(present), [[7, 4500]])
  // A bill made outside the wallet (an editor's draft) counts whole.
  assert.equal(ownCents({ ...plain }), 129000)
})

test('parts that cannot be trusted count the bill whole in its own category, as the hub counts them', () => {
  const bill = { type: EXPENSE, amountCents: 1000, rate: 1, categoryId: 2, accountId: 1 }
  // Parts that don't add up, one below zero, one not whole cents, a bill of nothing.
  assert.deepEqual(allocate(bill, [[2, 600], [3, 300]]).byCategory, [[2, 1000]])
  assert.deepEqual(allocate(bill, [[2, 1100], [3, -100]]).byCategory, [[2, 1000]])
  assert.deepEqual(allocate(bill, [[2, 500.5], [3, 499.5]]).byCategory, [[2, 1000]])
  assert.deepEqual(allocate({ ...bill, amountCents: 0 }, [[2, 0], [3, 0]]).byCategory, [])
  // The same category twice is one part.
  assert.deepEqual(allocate(bill, [[3, 300], [2, 400], [3, 300]]).byCategory, [[2, 400], [3, 600]])
  // And shares still come off your own part.
  assert.deepEqual(allocate(bill, [[2, 600]], [[101, 250]], id => id === 101).byCategory, [[2, 750]])
})

// ---- balances ----

test("a person's balance is their shares of bills you paid, less bills they paid, with transfers", () => {
  const doc = fiveDoc()
  const w = new Wallet(doc)
  const sam = w.personById.get(person(doc, 'Sam').id)
  const riley = w.personById.get(person(doc, 'Riley').id)
  assert.equal(w.balance(sam), 2000)
  assert.equal(w.balance(riley), -1500)
  assert.equal(w.balanceInBase(sam), 2000)
  // What each bill did to them.
  assert.equal(w.personEffect(w.bills.find(b => b.note === 'Dinner'), sam), 3000)
  assert.equal(w.personEffect(w.bills.find(b => b.note === 'Groceries'), sam), 2000)
  assert.equal(w.personEffect(w.bills.find(b => b.note === 'Settle up'), sam), -3000)
  assert.equal(w.personEffect(w.bills.find(b => b.note === 'Present for Mum'), riley), -4500)
  assert.deepEqual(w.billsWith(sam).map(b => b.note), ['Settle up', 'Dinner', 'Groceries'])
  assert.deepEqual(w.billsWith(riley).map(b => b.note), ['Dinner', 'Present for Mum'])
})

test('your own account loses the whole bill, shared or not', () => {
  const doc = fiveDoc()
  const w = new Wallet(doc)
  const everyday = w.accountById.get(2)
  // Opening 3500.00, less two Holiday deposits of 250.00, the supermarket, dinner and groceries in
  // full, and Sam's 30.00 in.
  assert.equal(w.balance(everyday), 350000 - 50000 - 12480 - 9000 - 6000 + 3000)
})

test("a share in another currency is worked out into the person's own, and a correction holds their balance", () => {
  const doc = fiveDoc()
  const sam = person(doc, 'Sam')
  const lunch = { ...named(doc, 'Dinner'), id: 2 ** 40, note: 'Lunch in USD', currency: 'USD', rate: 1.52, amountCents: 3000, atMillis: at(TODAY - 1, 12 * 60) }
  doc.bills.push(lunch)
  doc.billShares.push({ billId: lunch.id, accountId: sam.id, amountCents: 1000 })
  let w = new Wallet(doc)
  assert.equal(w.balance(w.personById.get(sam.id)), 2000 + 1520)
  // Your own part of it: 2000 USD cents at 1.52.
  assert.equal(ownCents(w.bills.find(b => b.id === lunch.id)), 3040)
  // A correction of Sam's balance two days ago, before the settle-up: only what came after it counts
  // on top, the settle-up and the lunch.
  doc.adjustments.push({ id: 9, accountId: sam.id, atMillis: at(TODAY - 2, 8 * 60), beforeCents: 5000, afterCents: 1000, offsetSeconds: OFFSET })
  w = new Wallet(doc)
  assert.equal(w.balance(w.personById.get(sam.id)), 1000 - 3000 + 1520)
})

test('a share on an income, or on a bill a person paid, counts for nothing', () => {
  const doc = fiveDoc()
  const sam = person(doc, 'Sam')
  const riley = person(doc, 'Riley')
  doc.billShares.push({ billId: named(doc, 'Present for Mum').id, accountId: sam.id, amountCents: 1000 })
  const pay = { ...named(doc, 'Dinner'), id: 2 ** 40, type: INCOME, categoryId: 30, note: 'Pay', amountCents: 10000 }
  doc.bills.push(pay)
  doc.billShares.push({ billId: pay.id, accountId: sam.id, amountCents: 5000 })
  const w = new Wallet(doc)
  assert.equal(w.balance(w.personById.get(sam.id)), 2000)
  assert.equal(w.balance(w.personById.get(riley.id)), -1500)
  assert.deepEqual(totals(w.bills), { expense: 23980, income: 10000 })
})

test('net assets count people: what they owe you is an asset, what you owe them a debt', () => {
  const doc = fiveDoc()
  const w = new Wallet(doc)
  const archived = structuredClone(doc)
  for (const a of archived.accounts) if (a.kind === PERSON) a.archived = true
  const alone = new Wallet(archived).netAssets()
  assert.deepEqual(w.netAssets(), { assets: alone.assets + 2000, debts: alone.debts - 1500, net: alone.net + 500 })
  // One left out of the total counts for nothing.
  const out = structuredClone(doc)
  person(out, 'Riley').includeInTotal = false
  assert.equal(new Wallet(out).netAssets().debts, alone.debts)
})

// ---- names ----

test('a bill a person paid names them, not Deleted, wherever a bill names its account', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const riley = person(doc, 'Riley')
  assert.equal(w.accountOrPerson(riley.id).name, 'Riley')
  assert.equal(w.accountOrPerson(2).name, 'Everyday')
  assert.equal(w.accountOrPerson(999), null)
  assert.equal(accountName(w, riley.id), 'Riley')
  assert.equal(accountName(w, 999), 'Deleted')
  assert.ok(!w.accountById.has(riley.id), 'pickers still have your accounts alone')
  // Export writes the person; Import reads the same file back onto them.
  const csv = writeBills(w, [w.bills.find(b => b.note === 'Present for Mum'), w.bills.find(b => b.note === 'Settle up')])
  assert.match(csv, /,Riley,,/)
  assert.match(csv, /,Sam,Everyday,/)
  const fresh = structuredClone(doc)
  fresh.bills = fresh.bills.filter(b => !['Present for Mum', 'Settle up'].includes(b.note))
  const { doc: back } = run(fresh, { kind: 'import.rows', rows: readBills(csv, 'AUD').rows })
  assert.equal(back.accounts.length, doc.accounts.length, 'no account made for a person')
  assert.equal(back.bills.find(b => b.note === 'Present for Mum').accountId, riley.id)
  assert.equal(back.bills.find(b => b.note === 'Settle up').accountId, person(doc, 'Sam').id)
})

test('a category a part uses is in use; the filter finds a split bill by any part', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const h = household(w)
  assert.ok(!w.bills.some(b => b.categoryId === h.id), 'no bill has it as its own')
  assert.equal(categoryInUse(w, h), true)
  const found = applyQuery(w, { ...emptyQuery(), categories: [h.id] })
  assert.deepEqual(found.map(b => b.note).sort(), ['Groceries', 'Supermarket'])
})
