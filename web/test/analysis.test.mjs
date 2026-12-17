// The laptop's Analysis page (docs/next.md, part 7) on made-up wallets: the shared allocation cases
// (docs/cases/allocation.json), the financial year, the grid's sums against figures worked by hand,
// saved views, changing many bills at once with its Undo, and duplicates.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { allocate, allocationIndex, toBase } from '../lib/allocation.js'
import { applyEdit, EditProblem } from '../lib/doc.js'
import { emptyQuery } from '../lib/filter.js'
import { browserMillis, dayOf, fyHolding, fyLabel, fyOf, fyRange, fyStartMonth, monthOfYear, monthRange, periodLabel, periodOf, periodRange, periodRules, shiftPeriod, weekday } from '../lib/periods.js'
import { billDay, billMinutes, EXPENSE, INCOME, totals, TRANSFER, Wallet } from '../lib/wallet.js'
import { at, OFFSET, richDoc, sampleDoc } from './sample.mjs'
import { ROOT } from './support.mjs'

const D = (y, m, d) => dayOf(y, m, d)
// A fixed day, so the made-up year is the same every run: Friday 20 November 2026.
const TODAY = D(2026, 11, 20)
const copy = x => JSON.parse(JSON.stringify(x))
const spec = (extra = {}) => ({ ...defaultSpec(), ...extra })

function grid(doc, extra = {}, today = TODAY) {
  const w = new Wallet(doc)
  const s = spec(extra)
  return { w, g: buildGrid(w, extrasOf(doc), gridBills(w, s.query, today), s, today) }
}

/** The figures of row [label] by column label, for [measure]. */
function rowOf(g, label, measure = 'spending') {
  const row = g.rows.find(r => r.label === label)
  if (!row) return null
  return Object.fromEntries(g.columns.map((c, i) => [c.label, measureOf(row.cells[i], measure)]).filter(([, v]) => v !== 0))
}

// ---- the allocation rule, shared with the phone and the hub ----

test('every shared allocation case gives the figures the case file names', () => {
  const file = JSON.parse(readFileSync(join(ROOT, 'docs', 'cases', 'allocation.json'), 'utf8'))
  assert.ok(file.cases.length >= 10)
  // The people of the cases: every account a share or a balance names.
  const persons = new Set(file.cases.flatMap(c => [...c.shares.map(([id]) => id), ...c.people.map(([id]) => id)]))
  for (const c of file.cases) {
    const got = allocate(c.bill, c.parts, c.shares, id => persons.has(id))
    assert.deepEqual(got.byCategory, c.byCategory, `${c.name}: byCategory`)
    assert.deepEqual(got.people, c.people, `${c.name}: people`)
  }
})

test('the allocation adds up to your own part, and a plain bill is all one category', () => {
  assert.equal(toBase(-5, 0.5), -3, 'half away from zero, below zero too')
  assert.equal(toBase(5, 0.5), 3)
  const plain = allocate({ type: EXPENSE, amountCents: 2500000, rate: 0.0000588, categoryId: 6, accountId: 4 })
  assert.deepEqual(plain.byCategory, [[6, 147]])
  assert.equal(plain.ownBase, 147)
  const none = allocate({ type: EXPENSE, amountCents: 500, rate: 1, categoryId: null, accountId: 1 })
  assert.deepEqual(none.byCategory, [[null, 500]])
  // A share on an income or on a bill a person paid isn't one: the shared rule allows them only on your own expense.
  const income = allocate({ type: INCOME, amountCents: 1000, rate: 1, categoryId: 30, accountId: 1 }, [], [[101, 400]], id => id === 101)
  assert.deepEqual([income.byCategory, income.people], [[[30, 1000]], []])
  // Many parts with odd cents: never a cent made or lost.
  const parts = [[1, 333], [2, 333], [3, 334], [4, 1], [5, 999]]
  for (const share of [0, 1, 7, 500, 1999]) {
    const a = allocate({ type: EXPENSE, amountCents: 2000, rate: 1.37, categoryId: 1, accountId: 1 }, parts, share ? [[101, share]] : [], id => id === 101)
    assert.equal(a.byCategory.reduce((s, [, c]) => s + c, 0), toBase(2000 - share, 1.37), `share ${share}`)
  }
  const index = allocationIndex({ accounts: [{ id: 101, kind: 2 }], billParts: [{ billId: 7, categoryId: 2, amountCents: 300 }, { billId: 7, categoryId: 3, amountCents: 700 }], billShares: [{ billId: 7, accountId: 101, amountCents: 500 }] })
  assert.deepEqual(index.of({ id: 7, type: EXPENSE, amountCents: 1000, rate: 1, categoryId: 3, accountId: 1 }).byCategory, [[2, 150], [3, 350]])
  assert.equal(index.isPerson(101), true)
})

// ---- the financial year ----

test('the financial year starts in July unless the setting says otherwise, and steps by a year', () => {
  const rules = periodRules({})
  assert.equal(rules.fyStartMonth, 7)
  assert.equal(fyStartMonth({ fyStartMonth: 4 }), 4)
  for (const bad of [0, 13, 7.5, '7', null]) assert.equal(fyStartMonth({ fyStartMonth: bad }), 7, String(bad))
  assert.deepEqual(fyRange(2026, rules), { start: D(2026, 7, 1), end: D(2027, 6, 30) })
  assert.equal(fyLabel(2026, rules), 'FY 2026–27')
  assert.equal(fyLabel(2099, rules), 'FY 2099–00')
  assert.equal(fyOf(D(2026, 6, 30), rules), 2025)
  assert.equal(fyOf(D(2026, 7, 1), rules), 2026)
  assert.deepEqual(fyHolding(D(2027, 2, 3), rules), { kind: 'fy', year: 2026 })
  // As a period: its range, its label, stepping, and the one holding a day.
  const fy = { kind: 'fy', year: 2026 }
  assert.deepEqual(periodRange(fy, rules), { start: D(2026, 7, 1), end: D(2027, 6, 30) })
  assert.equal(periodLabel(fy, rules, TODAY), 'FY 2026–27')
  assert.deepEqual(shiftPeriod(fy, -2), { kind: 'fy', year: 2024 })
  assert.deepEqual(periodOf('fy', D(2026, 12, 17), rules), fy)
  // A year from April (the UK's, near enough), and a calendar year.
  const april = periodRules({ fyStartMonth: 4 })
  assert.deepEqual(fyRange(2026, april), { start: D(2026, 4, 1), end: D(2027, 3, 31) })
  assert.equal(fyOf(D(2026, 3, 31), april), 2025)
  const january = periodRules({ fyStartMonth: 1 })
  assert.equal(fyLabel(2026, january), 'FY 2026')
  assert.deepEqual(fyRange(2026, january), { start: D(2026, 1, 1), end: D(2026, 12, 31) })
  // By the calendar, whatever Start of Month says: tax years don't move with it.
  assert.deepEqual(fyRange(2026, periodRules({ startDay: 25, fyStartMonth: 7 })), { start: D(2026, 7, 1), end: D(2027, 6, 30) })
  // A rules object made without the setting (older code) still has July.
  assert.deepEqual(periodRange(fy, { startDay: 1, weekend: 0, belonging: 0, firstDayOfWeek: 1 }), fyRange(2026, rules))
})

test("every day is in exactly one financial year, and the years follow each other", () => {
  for (const first of [1, 4, 7, 10]) {
    const rules = periodRules({ fyStartMonth: first })
    for (let day = D(2024, 1, 1); day <= D(2027, 12, 31); day += 3) {
      const r = fyRange(fyOf(day, rules), rules)
      assert.ok(r.start <= day && day <= r.end)
    }
    assert.equal(fyRange(2026, rules).start, fyRange(2025, rules).end + 1)
  }
})
