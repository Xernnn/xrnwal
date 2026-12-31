// The laptop's Analysis page (docs/next.md, part 7) on made-up wallets: the shared allocation cases
// (docs/cases/allocation.json), the financial year, the grid's sums against figures worked by hand,
// saved views, changing many bills at once with its Undo, and duplicates.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { allocate, allocationIndex, toBase } from '../lib/allocation.js'
import { buildGrid, changeOf, changeText, columnsOf, defaultSpec, extrasOf, firstBillDay, gridBills, gridRows, measureOf, rowKinds, sameSpec, shadeOf, shopKey, specOf, specText } from '../lib/analysis.js'
import { applyBulk, bulkPlan, cannot, changedRow, duplicatePairs, keeperOf, pairKey, snapshotOf } from '../lib/bulk.js'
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

// ---- the grid's columns ----

test('columns: twelve accounting months to this one, quarters, financial years, years, weeks and a span from the Filter', () => {
  const rules = periodRules({})
  const months = columnsOf('month', { today: TODAY, rules })
  assert.equal(months.length, 12)
  assert.deepEqual([months[0].label, months.at(-1).label], ['Dec 2025', 'Nov'])
  assert.deepEqual(months.at(-1).range, { start: D(2026, 11, 1), end: D(2026, 11, 30) })
  const quarters = columnsOf('quarter', { today: TODAY, rules })
  assert.deepEqual(quarters.map(q => q.label), ['Q1 2025', 'Q2 2025', 'Q3 2025', 'Q4 2025', 'Q1', 'Q2', 'Q3', 'Q4'])
  assert.deepEqual(quarters.at(-1).range, { start: D(2026, 10, 1), end: D(2026, 12, 31) })
  assert.deepEqual(columnsOf('fy', { today: TODAY, rules }).map(c => c.label), ['FY 2023–24', 'FY 2024–25', 'FY 2025–26', 'FY 2026–27'])
  assert.deepEqual(columnsOf('year', { today: TODAY, rules }).map(c => c.label), ['2023', '2024', '2025', '2026'])
  const weeks = columnsOf('week', { today: TODAY, rules })
  assert.equal(weeks.length, 12)
  assert.deepEqual(weeks.at(-1).range, { start: D(2026, 11, 16), end: D(2026, 11, 22) })
  // Accounting months from the 25th: the columns follow Start of Month, the quarter takes three of them.
  const from25 = periodRules({ startDay: 25 })
  // 20 November is in the accounting October then (25 October to 24 November), so in its fourth quarter.
  assert.deepEqual(columnsOf('month', { today: TODAY, rules: from25 }).at(-1).range, monthRange(monthOfYear(2026, 10), from25))
  assert.deepEqual(columnsOf('quarter', { today: TODAY, rules: from25 }).at(-1).range, { start: D(2026, 10, 25), end: D(2027, 1, 24) })
  // Stepped back: the run ends where asked.
  assert.equal(columnsOf('month', { end: { kind: 'month', ym: monthOfYear(2026, 3) }, today: TODAY, rules }).at(-1).label, 'Mar')
  // The Filter's From and To set the columns themselves.
  const span = columnsOf('month', { query: { ...emptyQuery(), start: D(2026, 2, 14), end: D(2026, 5, 2) }, today: TODAY, rules })
  assert.deepEqual(span.map(c => c.label), ['Feb', 'Mar', 'Apr', 'May'])
  assert.equal(columnsOf('week', { query: { ...emptyQuery(), start: D(2020, 1, 1), end: TODAY }, today: TODAY, rules }).length, 60, 'the latest sixty at most')
  // Before the wallet's first bill there is nothing to show: those columns are left out, unless all are.
  assert.deepEqual(columnsOf('quarter', { today: TODAY, rules, since: D(2026, 1, 3) }).map(c => c.label), ['Q1', 'Q2', 'Q3', 'Q4'])
  assert.deepEqual(columnsOf('year', { today: TODAY, rules, since: D(2025, 12, 31) }).map(c => c.label), ['2025', '2026'])
  assert.equal(columnsOf('month', { end: { kind: 'month', ym: monthOfYear(2024, 3) }, today: TODAY, rules, since: D(2026, 1, 3) }).length, 12)
  assert.equal(columnsOf('month', { query: { ...emptyQuery(), start: D(2025, 2, 14), end: D(2026, 5, 2) }, today: TODAY, rules, since: D(2026, 1, 3) }).length, 16, 'From and To are kept as asked')
  const young = richDoc(TODAY)
  assert.equal(firstBillDay(new Wallet(young)), Math.min(...young.bills.map(b => billDay(new Wallet(young).billById.get(b.id)))))
  assert.equal(grid(young, { cols: 'year' }).g.columns.length, 2, 'the made-up year starts the year before')
})

// ---- the grid's figures, worked by hand on the made-up wallet ----

test('categories by month: November as worked by hand, every month as lib/wallet.js totals it', () => {
  const doc = richDoc(TODAY)
  const { w, g } = grid(doc)
  // November's own bills (web/test/sample.mjs): Coffee 14.50 + 4.80, Food 32.60, Trans 5.40, Rent
  // 1,290, Gaming 69.99, Noodles 25,000 VND at 0.0000588 = 1.47; the transfer counts for nothing.
  assert.deepEqual(rowOf(g, 'Coffee'), { ...rowOf(g, 'Coffee'), Nov: 1930 })
  assert.equal(rowOf(g, 'Food').Nov, 3260)
  assert.equal(rowOf(g, 'Trans').Nov, 540)
  assert.equal(rowOf(g, 'Rent').Nov, 129000)
  assert.equal(rowOf(g, 'Gaming').Nov, 6999)
  assert.deepEqual(rowOf(g, 'Noodles'), { Nov: 147 })
  assert.equal(measureOf(g.totals.at(-1), 'spending'), 141876)
  assert.equal(rowOf(g, 'Salary'), null, 'no spending: no row')
  // Each column's total is what Reports and Home total for that accounting month, and the rows add up to it.
  for (const [i, c] of g.columns.entries()) {
    const inMonth = w.bills.filter(b => billDay(b) >= c.range.start && billDay(b) <= c.range.end)
    assert.equal(measureOf(g.totals[i], 'spending'), totals(inMonth).expense, c.label)
    assert.equal(measureOf(g.totals[i], 'income'), totals(inMonth).income, c.label)
    assert.equal(g.rows.reduce((s, r) => s + measureOf(r.cells[i], 'spending'), 0), totals(inMonth).expense, c.label)
  }
  // Rows: largest first; each row's total is its cells'.
  for (let i = 1; i < g.rows.length; i++) assert.ok(measureOf(g.rows[i - 1].total, 'spending') >= measureOf(g.rows[i].total, 'spending'))
  for (const r of g.rows) assert.equal(measureOf(r.total, 'spending'), r.cells.reduce((s, c) => s + measureOf(c, 'spending'), 0))
  assert.equal(g.rows[0].label, 'Rent')
  assert.equal(g.max, Math.max(...g.rows.flatMap(r => r.cells.map(c => c.spend))))
})

test('top categories, accounts, tags and weekdays, income, net, count and average', () => {
  const doc = richDoc(TODAY)
  const nov = { query: { ...emptyQuery(), start: D(2026, 11, 1), end: D(2026, 11, 30) } }
  let { g } = grid(doc, { ...nov, rows: 'top' })
  assert.deepEqual(g.columns.map(c => c.label), ['Nov'])
  assert.deepEqual(g.rows.map(r => [r.label, r.total.spend]), [['Rent', 129000], ['Gaming', 6999], ['Food', 5337], ['Trans', 540]])
  ;({ g } = grid(doc, { ...nov, rows: 'account' }))
  assert.deepEqual(g.rows.map(r => [r.label, r.total.spend]), [['Everyday', 137989], ['Cash', 3740], ['Dong wallet', 147]])
  ;({ g } = grid(doc, { ...nov, rows: 'tag' }))
  assert.deepEqual(g.rows.map(r => [r.label, r.total.spend]), [['Work', 1450], ['No tag', 140426]])
  ;({ g } = grid(doc, { ...nov, rows: 'weekday' }))
  // Sunday 1 November 2026: the Monday has 14.50 and 32.60, the Fridays 1.47 and 4.80.
  assert.equal(weekday(D(2026, 11, 1)), 7)
  assert.deepEqual(g.rows.map(r => [r.label, r.total.spend]), [['Mon', 4710], ['Tue', 540], ['Wed', 129000], ['Thu', 6999], ['Fri', 627]])
  ;({ g } = grid(doc, { ...nov, rows: 'weekday', measure: 'income' }))
  assert.deepEqual(g.rows.map(r => [r.label, r.total.income]), [['Sat', 5000], ['Sun', 420000]], 'the week from Monday, as set')
  ;({ g } = grid(doc, { ...nov, measure: 'income' }))
  assert.deepEqual(g.rows.map(r => [r.label, measureOf(r.total, 'income')]), [['Salary', 420000], ['Gift', 5000]])
  ;({ g } = grid(doc, { ...nov, measure: 'net' }))
  assert.equal(measureOf(g.grand, 'net'), 425000 - 141876)
  ;({ g } = grid(doc, { ...nov, measure: 'count' }))
  assert.equal(measureOf(g.rows.find(r => r.label === 'Coffee').total, 'count'), 2)
  assert.equal(measureOf(g.grand, 'count'), 9, 'seven expenses and two incomes; not the transfer')
  ;({ g } = grid(doc, { ...nov, measure: 'average' }))
  assert.equal(measureOf(g.rows.find(r => r.label === 'Coffee').total, 'average'), 965)
})

test('every Filter choice narrows the grid', () => {
  const doc = richDoc(TODAY)
  const nov = { start: D(2026, 11, 1), end: D(2026, 11, 30) }
  const only = q => grid(doc, { query: { ...emptyQuery(), ...nov, ...q } }).g
  assert.equal(only({ accounts: [1] }).grand.spend, 3740)
  assert.equal(only({ categories: [1] }).grand.spend, 5337, 'a category takes its subcategories')
  assert.equal(only({ tags: [1] }).grand.spend, 1450)
  assert.equal(only({ text: 'rent' }).grand.spend, 129000)
  assert.equal(only({ minCents: 1000, maxCents: 10000 }).grand.spend, 1450 + 3260 + 6999)
  assert.equal(only({ types: [INCOME] }).grand.spend, 0)
  assert.equal(only({ ledgers: [2] }).grand.count, 0)
})

test('a split and shared bill counts by the allocation rule; people and tax labels make rows', () => {
  const doc = sampleDoc(TODAY)
  doc.accounts.push({ id: 101, name: 'Sam', kind: 2, icon: '🙂', color: 0xff888888, currency: 'AUD', openingCents: 0, includeInTotal: true, archived: false, sort: 9 })
  doc.taxKinds = [{ id: 1, name: 'Work', sort: 0 }]
  // The Food bill of 32.60 (id 6): 20.00 Food and 12.60 Coffee, 10.00 of it Sam's.
  doc.billParts = [{ billId: 6, categoryId: 1, amountCents: 2000 }, { billId: 6, categoryId: 2, amountCents: 1260 }]
  doc.billShares = [{ billId: 6, accountId: 101, amountCents: 1000 }]
  doc.bills.find(b => b.id === 6).taxId = 1
  const nov = { query: { ...emptyQuery(), start: D(2026, 11, 1), end: D(2026, 11, 30) } }
  const { w, g } = grid(doc, nov)
  const own = allocate({ ...w.billById.get(6) }, [[1, 2000], [2, 1260]], [[101, 1000]], id => id === 101)
  // 22.60 is yours: 20/32.6 of it is 13.865..., 12.6/32.6 is 8.735...; the cent left goes to the larger remainder, Food's.
  assert.deepEqual(own.byCategory, [[1, 1387], [2, 873]])
  assert.equal(rowOf(g, 'Food').Nov, 1387)
  assert.equal(rowOf(g, 'Coffee').Nov, 1930 + 873)
  assert.equal(g.grand.spend, 141876 - 1000, 'only your own part')
  assert.deepEqual(rowKinds(w, extrasOf(doc)).map(([k]) => k), ['category', 'top', 'account', 'ledger', 'tag', 'person', 'tax', 'shop', 'weekday'])
  assert.deepEqual(rowKinds(new Wallet(sampleDoc(TODAY)), extrasOf(sampleDoc(TODAY))).map(([k]) => k), ['category', 'top', 'account', 'ledger', 'tag', 'shop', 'weekday'])
  const people = grid(doc, { ...nov, rows: 'person' }).g
  assert.deepEqual(people.rows.map(r => [r.label, r.total.spend]), [['Sam', 2260], ['No one', 141876 - 3260]], 'none last')
  const tax = grid(doc, { ...nov, rows: 'tax' }).g
  assert.deepEqual(tax.rows.map(r => [r.label, r.total.spend]), [['Work', 2260], ['No label', 141876 - 3260]].sort((a, b) => (a[0] === 'No label') - (b[0] === 'No label')))
  // The split bill is one bill in its column's count, though it sits in two rows.
  const count = grid(doc, { ...nov, measure: 'count' }).g
  assert.equal(count.grand.count, 9)
  assert.equal(count.rows.reduce((s, r) => s + r.total.count, 0), 10)
})

test('shops: a note naming a learned shop is that shop, however it is written; other notes are their own rows', () => {
  assert.equal(shopKey('Corner Café'), 'cornercafe')
  assert.equal(shopKey('CORNER CAFE #12'), 'cornercafe12')
  assert.equal(shopKey('Đà Lạt'), 'dalat')
  const doc = sampleDoc(TODAY)
  doc.shops = [{ id: 1, key: 'cornercafe', name: 'Corner Cafe' }]
  const bills = doc.bills
  bills.find(b => b.id === 5).note = 'CORNER CAFE'
  bills.find(b => b.id === 13).note = 'corner café'
  const { g } = grid(doc, { rows: 'shop', query: { ...emptyQuery(), start: D(2026, 11, 1), end: D(2026, 11, 30) } })
  const named = Object.fromEntries(g.rows.map(r => [r.label, r.total.spend]))
  assert.equal(named['Corner Cafe'], 1450 + 480)
  assert.equal(named.Rent, 129000)
  assert.equal(named['No note'], 3260 + 540)
  assert.equal(g.rows.at(-1).label, 'No note')
})

test("a cell against the one before it, the shades, and a grid's CSV", () => {
  const doc = richDoc(TODAY)
  const { g } = grid(doc)
  const coffee = g.rows.find(r => r.label === 'Coffee')
  const i = g.columns.length - 2 // October: November is still going
  const ch = changeOf(coffee.cells, i, 'spending')
  assert.equal(ch.diff, coffee.cells[i].spend - coffee.cells[i - 1].spend)
  assert.equal(changeOf(coffee.cells, 0, 'spending'), null)
  assert.equal(changeText({ diff: 50, ratio: 0.1234 }), '+12.3%')
  assert.equal(changeText({ diff: -50, ratio: -0.5 }), '-50%')
  assert.equal(changeText({ diff: 50, ratio: null }), null)
  assert.equal(shadeOf(-25, 100), 0.5)
  assert.equal(shadeOf(100, 100), 1)
  assert.equal(shadeOf(5, 0), 0)
  const csv = gridRows(g, spec())
  assert.deepEqual(csv[0], ['Category', ...g.columns.map(c => c.label), 'Total'])
  assert.deepEqual(csv.find(r => r[0] === 'Noodles').slice(-2), ['1.47', '1.47'])
  assert.equal(csv.at(-1)[0], 'Total')
  assert.equal(csv.at(-1).at(-2), '1418.76')
  const counted = gridRows(grid(doc, { measure: 'count' }).g, spec({ measure: 'count' }))
  assert.match(counted.at(-1).at(-1), /^\d+$/)
})

test('the column still going is set against the same days of the one before it', () => {
  const doc = sampleDoc(TODAY)
  const model = doc.bills.find(b => b.type === EXPENSE && b.categoryId !== null)
  const bill = (id, day, cents) => ({ ...model, id, amountCents: cents, rate: 1, currency: 'AUD', atMillis: at(day, 720, OFFSET), offsetSeconds: OFFSET })
  doc.bills = [
    bill(1, D(2026, 9, 1), 500), bill(2, D(2026, 10, 3), 1_000), bill(3, D(2026, 10, 20), 400), bill(4, D(2026, 10, 21), 9_000),
    bill(5, D(2026, 11, 4), 2_100), bill(6, D(2026, 11, 28), 7_000) // dated ahead
  ]
  const last = (extra, today = TODAY) => {
    const { g } = grid(doc, extra, today)
    const i = g.columns.findIndex(c => today >= c.range.start && today <= c.range.end)
    assert.deepEqual(changeOf(g.rows[0].cells, i, 'spending'), changeOf(g.totals, i, 'spending'), 'one row, so the total moves as it does')
    return { g, i, diff: changeOf(g.totals, i, 'spending').diff, count: changeOf(g.totals, i, 'count').diff, against: g.columns[i].against }
  }
  // Include future bills is on, as a wallet has it unless it is turned off.
  const nov = last()
  assert.equal(nov.g.totals[nov.i].spend, 9_100, "the cell keeps the 28th's bill")
  assert.deepEqual([nov.diff, nov.count, nov.against], [2_100 - 1_400, -1, '1–20 Oct'])
  assert.equal(changeOf(nov.g.totals, nov.i - 1, 'spending').diff, 10_400 - 500, 'October against all of September')
  assert.equal(nov.g.columns[nov.i - 1].against, undefined)
  const quarter = last({ cols: 'quarter' })
  assert.deepEqual([quarter.diff, quarter.against], [12_500, '1 Jul – 20 Aug'], 'without the 500 of 1 September, past the 51 days this one has had')
  // Once December begins November is over: all of it against all of October, and December against one day.
  const dec = last({}, D(2026, 12, 1))
  assert.equal(changeOf(dec.g.totals, dec.i - 1, 'spending').diff, 9_100 - 10_400)
  assert.equal(dec.against, '1 Nov')
  // A column still to come is set against nothing.
  const ahead = grid(doc, { query: { ...emptyQuery(), start: D(2026, 10, 1), end: D(2026, 12, 31) } }).g
  assert.equal(ahead.columns.length, 3)
  assert.equal(changeOf(ahead.totals, 2, 'spending'), null)
})

// ---- saved views ----

test('a saved view keeps its grid and its filters, with days as dates, and reads back whatever it holds', () => {
  const s = spec({ rows: 'tag', cols: 'quarter', measure: 'net', query: { ...emptyQuery(), text: 'cafe', accounts: [2], start: D(2026, 7, 1), end: null, minCents: 500 } })
  const text = specText(s)
  assert.equal(JSON.parse(text).query.start, '2026-07-01')
  const back = specOf(text)
  assert.deepEqual({ ...back, end: null }, { ...s, end: null })
  assert.ok(sameSpec(s, back))
  assert.deepEqual(specOf('not json'), defaultSpec())
  assert.deepEqual(specOf(JSON.stringify({ rows: 'planet', cols: 'decade', measure: 'vibes', query: { accounts: ['x', 3], start: 'soon' } })), { ...defaultSpec(), query: { ...emptyQuery(), accounts: [3] } })
})

test('views are saved, renamed, reordered, deleted and put back, each as one edit', () => {
  let doc = sampleDoc(TODAY)
  const run = edit => {
    const r = applyEdit(doc, edit)
    doc = r.doc
    return r.id
  }
  const a = run({ kind: 'view.save', name: ' Coffee by month ', spec: '{"rows":"category"}' })
  const b = run({ kind: 'view.save', name: 'Trips', spec: '{}' })
  assert.deepEqual(doc.views, [{ name: 'Coffee by month', spec: '{"rows":"category"}', sort: 0, id: a }, { name: 'Trips', spec: '{}', sort: 1, id: b }])
  assert.throws(() => run({ kind: 'view.save', name: '  ', spec: '{}' }), EditProblem)
  run({ kind: 'view.save', id: a, name: 'Coffee', spec: '{"rows":"top"}' })
  assert.deepEqual(doc.views.find(v => v.id === a), { name: 'Coffee', spec: '{"rows":"top"}', sort: 0, id: a })
  run({ kind: 'view.reorder', ids: [b, a] })
  assert.deepEqual(doc.views.map(v => [v.id, v.sort]), [[a, 1], [b, 0]])
  const row = copy(doc.views.find(v => v.id === a))
  run({ kind: 'view.delete', id: a })
  assert.deepEqual(doc.views.map(v => v.id), [b])
  assert.throws(() => run({ kind: 'view.save', id: a, name: 'Gone', spec: '{}' }), EditProblem)
  assert.equal(run({ kind: 'view.restore', row }), a)
  assert.deepEqual(doc.views.find(v => v.id === a), row)
  // The rest of the copy as it was.
  assert.deepEqual(doc.laterList, [{ id: 1, what: 'kept' }])
})

// ---- many bills at once ----

const bulkDoc = () => sampleDoc(TODAY)
const plan = (doc, ids, change) => bulkPlan(new Wallet(doc), extrasOf(doc), ids, change, TODAY)

test("a change applies to the bills it suits, as the bill editor's checks allow, and skips the rest", () => {
  const doc = bulkDoc()
  const all = doc.bills.map(b => b.id)
  // Category: expenses take an expense category; incomes and the transfer (id 9) are skipped.
  assert.deepEqual(plan(doc, all, { categoryId: 3 }).skipped, [1, 4, 9, 12])
  assert.deepEqual(plan(doc, all, { categoryId: 31 }).apply, [1, 4, 12])
  assert.deepEqual(plan(doc, [5], { categoryId: 99 }).skipped, [5], 'no such category')
  // Account: an open one of your own; a transfer can't go from the account it goes to.
  assert.deepEqual(plan(doc, [5, 9], { accountId: 1 }).skipped, [9])
  assert.deepEqual(plan(doc, [5], { accountId: 5 }).skipped, [5], 'archived')
  // Ledger, budget, tax label.
  assert.deepEqual(plan(doc, [5, 9], { ledgerId: 2 }).apply, [5, 9])
  assert.deepEqual(plan(doc, [5], { ledgerId: 9 }).skipped, [5])
  assert.deepEqual(plan(doc, [5, 9, 4], { inBudget: false }).skipped, [9])
  assert.deepEqual(plan(doc, [5, 9], { taxId: null }).skipped, [9])
  assert.deepEqual(plan(doc, [5], { taxId: 1 }).skipped, [5], 'no such label')
  // Dates: back as far as wished; forward not past today, or the bill's own day when later.
  assert.deepEqual(plan(doc, [5, 13], { shiftDays: -40 }).skipped, [])
  assert.deepEqual(plan(doc, [5, 13], { shiftDays: 1 }), { apply: [5], skipped: [13] })
  // A bill gone meanwhile is skipped too.
  assert.deepEqual(plan(doc, [5, 404], { delete: true }), { apply: [5], skipped: [404] })
  // A split bill keeps its parts: no single category for it.
  const split = { ...bulkDoc(), billParts: [{ billId: 6, categoryId: 1, amountCents: 3000 }, { billId: 6, categoryId: 2, amountCents: 260 }] }
  assert.equal(cannot(new Wallet(split), extrasOf(split), new Wallet(split).billById.get(6), { categoryId: 3 }, TODAY), 'split')
})

test('a bill changed in a batch is the same as the bill editor saving that change alone', () => {
  const doc = bulkDoc()
  const w = new Wallet(doc)
  for (const [id, change, form] of [
    [5, { accountId: 4 }, { accountId: 4 }],
    [9, { accountId: 3 }, { accountId: 3 }],
    [7, { categoryId: 4, ledgerId: 2 }, { categoryId: 4, ledgerId: 2 }],
    [10, { inBudget: true }, { inBudget: true }],
    [11, { accountId: 2 }, { accountId: 2 }]
  ]) {
    const raw = doc.bills.find(b => b.id === id)
    const single = applyEdit(doc, { kind: 'update', id, changed: form }).doc.bills.find(b => b.id === id)
    assert.deepEqual(changedRow(w, raw, change), single, `bill ${id}`)
  }
  // Moved by days: the same minute of the new day, in this laptop's zone, as the editor moves a date.
  const raw = doc.bills.find(b => b.id === 7)
  const b = w.billById.get(7)
  const moved = changedRow(w, raw, { shiftDays: -3 })
  const single = applyEdit(doc, { kind: 'update', id: 7, changed: { when: { day: billDay(b) - 3, minutes: billMinutes(b) } } }).doc.bills.find(r => r.id === 7)
  assert.deepEqual(moved, single)
  assert.equal(moved.atMillis, browserMillis(billDay(b) - 3, billMinutes(b)))
})

test('one edit changes them all, and one Undo takes it all back', () => {
  const doc = bulkDoc()
  doc.billParts = [{ billId: 6, categoryId: 1, amountCents: 3000 }, { billId: 6, categoryId: 2, amountCents: 260 }]
  doc.version = 4 // a copy that holds parts is a version 4 copy
  const ids = [5, 6, 7, 9, 12]
  const now = at(TODAY, 15 * 60)
  for (const change of [{ addTags: [2], removeTags: [1] }, { ledgerId: 2 }, { shiftDays: -2 }, { delete: true }, { categoryId: 3 }, { accountId: 1 }]) {
    const snapshot = snapshotOf(doc, ids)
    const done = applyEdit(doc, { kind: 'bills.bulk', ids, change }, now).doc
    assert.notDeepEqual(done, doc, JSON.stringify(change))
    const undone = applyEdit(done, { kind: 'bills.restore', snapshot, gone: change.delete ? ids : [] }).doc
    assert.deepEqual(undone, doc, `${JSON.stringify(change)} undone`)
  }
  // Tags added and taken off; deleted bills take their tags and parts with them.
  let after = applyEdit(doc, { kind: 'bills.bulk', ids, change: { addTags: [2], removeTags: [1] } }, now).doc
  assert.deepEqual(after.billTags.filter(t => ids.includes(t.billId)), ids.map(id => ({ billId: id, tagId: 2 })))
  after = applyEdit(doc, { kind: 'bills.bulk', ids, change: { delete: true } }, now).doc
  assert.equal(after.bills.length, doc.bills.length - ids.length)
  assert.deepEqual([after.billTags, after.billParts], [[], []])
  // A change that suits none of them is refused, so nothing is written.
  assert.throws(() => applyEdit(doc, { kind: 'bills.bulk', ids: [9], change: { categoryId: 1 } }, now), e => e instanceof EditProblem && e.code === 'nothing')
  // Counted: what changed and what was skipped.
  const out = copy(doc)
  assert.deepEqual(applyBulk(out, new Wallet(doc), extrasOf(doc), [1, 5, 9], { categoryId: 3 }, TODAY), { changed: 1, skipped: 2 })
  assert.equal(out.bills.find(b => b.id === 5).categoryId, 3)
})

test("Undo leaves a bill that took a deleted one's id since alone", () => {
  const doc = bulkDoc()
  const ids = [13]
  const snapshot = snapshotOf(doc, ids)
  const done = applyEdit(doc, { kind: 'bills.bulk', ids, change: { delete: true } }, at(TODAY, 600)).doc
  // Another device adds a bill under the freed id 13 (an older phone still counts ids up by one).
  const added = copy(done)
  added.bills.push({ ...doc.bills.find(b => b.id === 13), amountCents: 999, note: 'New' })
  const undone = applyEdit(added, { kind: 'bills.restore', snapshot, gone: ids }).doc
  assert.equal(undone.bills.find(b => b.id === 13).note, 'New')
})

// ---- duplicates ----

function dupDoc() {
  const doc = sampleDoc(TODAY)
  const base = { ledgerId: 1, type: 0, categoryId: 2, accountId: 1, toAccountId: null, amountCents: 650, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, note: '', photo: null, inBudget: true, recurringId: null, offsetSeconds: OFFSET }
  doc.bills.push(
    { ...base, id: 20, atMillis: at(TODAY - 2, 9 * 60), note: 'Cafe', photo: 'receipt-2.png' },
    { ...base, id: 21, atMillis: at(TODAY - 2, 14 * 60) },
    { ...base, id: 22, atMillis: at(TODAY - 5, 9 * 60), recurringId: 4 },
    { ...base, id: 23, atMillis: at(TODAY - 5, 10 * 60), recurringId: 4 },
    { ...base, id: 24, atMillis: at(TODAY - 9, 9 * 60) },
    { ...base, id: 25, atMillis: at(TODAY - 10, 9 * 60 - 1) },
    { ...base, id: 26, atMillis: at(TODAY - 12, 9 * 60), accountId: 2 },
    { ...base, id: 27, atMillis: at(TODAY - 12, 9 * 60), accountId: 1, type: 1, categoryId: 30 }
  )
  doc.billTags.push({ billId: 21, tagId: 1 })
  return doc
}

test('likely duplicates: same type, account and amount within a day, not one rule recording both', () => {
  const doc = dupDoc()
  const w = new Wallet(doc)
  const pairs = duplicatePairs(w)
  assert.deepEqual(pairs.map(p => [p.a.id, p.b.id]), [[21, 20]], 'a day and a minute apart is not within a day')
  assert.deepEqual(duplicatePairs(w, new Set([pairKey(21, 20)])), [])
  // A day exactly is within it.
  doc.bills.find(b => b.id === 25).atMillis = at(TODAY - 10, 9 * 60)
  assert.deepEqual(duplicatePairs(new Wallet(doc)).map(p => [p.a.id, p.b.id]), [[21, 20], [24, 25]])
  const [keep, drop] = keeperOf(w, w.billById.get(21), w.billById.get(20))
  assert.deepEqual([keep.id, drop.id], [20, 21], 'the one with the photo and the note')
})

test('merging keeps the better one, with the other one\'s tags, and Undo puts both back', () => {
  const doc = dupDoc()
  const snapshot = snapshotOf(doc, [20, 21])
  const merged = applyEdit(doc, { kind: 'bills.merge', keep: 20, drop: 21 }).doc
  assert.equal(merged.bills.some(b => b.id === 21), false)
  const kept = merged.bills.find(b => b.id === 20)
  assert.deepEqual([kept.note, kept.photo], ['Cafe', 'receipt-2.png'])
  assert.deepEqual(merged.billTags.filter(t => t.billId === 20), [{ billId: 20, tagId: 1 }])
  // The other way round, the note and photo come over.
  const other = applyEdit(doc, { kind: 'bills.merge', keep: 21, drop: 20 }).doc.bills.find(b => b.id === 21)
  assert.deepEqual([other.note, other.photo], ['Cafe', 'receipt-2.png'])
  assert.deepEqual(applyEdit(merged, { kind: 'bills.restore', snapshot, gone: [21] }).doc, doc)
  assert.throws(() => applyEdit(merged, { kind: 'bills.merge', keep: 20, drop: 21 }), EditProblem)
})

test('the made-up year has no duplicates to offer by itself', () => {
  assert.deepEqual(duplicatePairs(new Wallet(sampleDoc(TODAY))), [])
  assert.equal(TRANSFER, 2)
})
