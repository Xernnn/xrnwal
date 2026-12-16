// The Filter page's query (lib/filter.js) against the phone's: ui/Assist.kt's searchTerms,
// matchesQuery, BillQuery.apply, AMOUNT_PRESETS and typedAmount, with the cases of FilterTest and
// more, on made-up wallets.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AMOUNT_PRESETS, applyQuery, BILL_TYPES, categoryChoices, emptyQuery, filterHash, filtersSet, isEmptyQuery, matchesQuery, presetLabel, presetOf, queryOfArgs, readAmount, searchTerms, toggled, typedAmount } from '../lib/filter.js'
import { parseMoney } from '../lib/money.js'
import { dayOf } from '../lib/periods.js'
import { EXPENSE, INCOME, TRANSFER, Wallet } from '../lib/wallet.js'
import { at } from './sample.mjs'

const query = (extra = {}) => ({ ...emptyQuery(), ...extra })

/** FilterTest's wallet: five bills of Food. */
function fiveBills() {
  const bills = [[1250, 'Noodles'], [1200, 'Coffee'], [500, 'Bun'], [19950, 'Market'], [20000, 'Shoes']].map(([cents, note], i) => ({
    id: i + 1, ledgerId: 1, type: EXPENSE, categoryId: 1, accountId: 1, amountCents: cents, currency: 'AUD', rate: 1, note, atMillis: 1000 * i, offsetSeconds: 0
  }))
  return new Wallet({ version: 3, settings: '{}', categories: [{ id: 1, name: 'Food', icon: '🍜', type: EXPENSE }], bills })
}
// Newest first, as the phone lists them; FilterTest names them oldest first, so its lists are reversed here.
const found = (w, q) => applyQuery(w, q).map(b => b.note)

test("an amount is found with either decimal mark, and 12,5 is one word, not two (FilterTest)", () => {
  const w = fiveBills()
  assert.deepEqual(found(w, query({ text: '12,5' })), ['Noodles'])
  assert.deepEqual(found(w, query({ text: '12.5' })), ['Noodles'])
  for (const typed of ['12.50', '12,50']) assert.deepEqual(found(w, query({ text: typed })), ['Noodles'], typed)
  assert.deepEqual(searchTerms('500, 12.00, 12.05'), ['500', '12', '12.05'])
  assert.deepEqual(found(w, query({ text: 'coffee, bun' })), ['Bun', 'Coffee'])
  assert.deepEqual(searchTerms('Coffee,12,5, bun,'), ['coffee', '12,5', 'bun'])
  assert.deepEqual(searchTerms(' , ，'), [])
})

test("the words' edges: full-width commas, case, phrases, and zeros only after cents", () => {
  assert.deepEqual(searchTerms('Flat White，BUS'), ['flat white', 'bus'])
  assert.deepEqual(searchTerms('100.00, 10.50, 0.00, 1,000'), ['100', '10.5', '0', '1,000'])
  // Only a figure with both its cents loses its zeros: 10.5 and 100 stay as typed.
  assert.deepEqual(searchTerms('10.5, 100, 20.10, 3.0'), ['10.5', '100', '20.1', '3.0'])
  // A comma next to a digit on one side only still splits.
  assert.deepEqual(searchTerms('rent,5'), ['rent', '5'])
  assert.deepEqual(searchTerms('5,rent'), ['5', 'rent'])
  assert.deepEqual(searchTerms(''), [])
})

test('words hit the category, its parent, the note, the tags and the amount', () => {
  const w = new Wallet({
    version: 3,
    settings: '{}',
    categories: [{ id: 1, type: EXPENSE, name: 'Food' }, { id: 2, type: EXPENSE, name: 'Coffee', parentId: 1 }],
    tags: [{ id: 1, name: 'Work' }],
    bills: [
      { id: 1, ledgerId: 1, type: EXPENSE, categoryId: 2, amountCents: 480, currency: 'AUD', note: 'Flat white', atMillis: 1, offsetSeconds: 0 },
      { id: 2, ledgerId: 1, type: EXPENSE, categoryId: null, amountCents: 123456, currency: 'AUD', note: '', atMillis: 2, offsetSeconds: 0 }
    ],
    billTags: [{ billId: 1, tagId: 1 }]
  })
  const b1 = w.billById.get(1)
  const b2 = w.billById.get(2)
  for (const word of ['coffee', 'food', 'flat', 'work', '4.8', '4,8']) assert.equal(matchesQuery(w, b1, searchTerms(word)), true, word)
  assert.equal(matchesQuery(w, b1, searchTerms('tea')), false)
  assert.equal(matchesQuery(w, b2, searchTerms('uncategorised')), true)
  assert.equal(matchesQuery(w, b2, searchTerms('1234.56')), true)
  assert.equal(matchesQuery(w, b2, searchTerms('1,234')), false, 'amounts are matched without thousands marks')
  assert.equal(matchesQuery(w, b2, []), true)
})

test('the amount presets leave no gap, both ends counted (FilterTest)', () => {
  for (let i = 1; i < AMOUNT_PRESETS.length; i++) assert.equal(AMOUNT_PRESETS[i - 1][1], AMOUNT_PRESETS[i][0])
  const [from, to] = AMOUNT_PRESETS[0]
  assert.deepEqual(found(fiveBills(), query({ minCents: from * 100, maxCents: to * 100 })), ['Shoes', 'Market', 'Bun', 'Coffee', 'Noodles'])
  assert.deepEqual(found(fiveBills(), query({ minCents: 20000, maxCents: 50000 })), ['Shoes'])
  assert.deepEqual(AMOUNT_PRESETS.map(presetLabel), ['0-200', '200-500', '500-1000', '1000-1500', '1500-3000', '3000-10000'])
  assert.equal(presetOf(query({ minCents: 20000, maxCents: 50000 })), 1)
  assert.equal(presetOf(query({ minCents: 20000, maxCents: null })), -1)
  // Only a minimum, or only a maximum.
  assert.deepEqual(found(fiveBills(), query({ minCents: 1250 })), ['Shoes', 'Market', 'Noodles'])
  assert.deepEqual(found(fiveBills(), query({ maxCents: 1200 })), ['Bun', 'Coffee'])
})

test("a filter's amount opens again with its cents, in the owner's mark (FilterTest)", () => {
  assert.equal(typedAmount(1250, '.'), '12.5')
  assert.equal(typedAmount(1250, ','), '12,5')
  assert.equal(typedAmount(20000, ','), '200')
  for (const mark of ['.', ',']) for (const cents of [1, 1250, 20000, 123456789]) assert.equal(parseMoney(typedAmount(cents, mark), mark), cents, `${cents} ${mark}`)
  const comma = new Wallet({ version: 3, settings: JSON.stringify({ separators: 1 }) })
  assert.equal(readAmount('1.250', comma), 125000)
  assert.equal(readAmount('12,5', comma), 1250)
  assert.equal(readAmount('', comma), null)
  assert.equal(readAmount('abc', comma), null)
  const dong = new Wallet({ version: 3, settings: JSON.stringify({ separators: 0, baseCurrency: 'VND' }) })
  assert.equal(readAmount('1.250', dong), 125000, 'a currency without cents reads the mark as thousands')
})

const D = (y, m, d) => dayOf(y, m, d)
function richer() {
  let id = 0
  const bill = (day, cents, extra = {}) => ({ id: ++id, ledgerId: 1, type: EXPENSE, categoryId: 2, accountId: 1, toAccountId: null, amountCents: cents, currency: 'AUD', rate: 1, note: '', atMillis: at(day, 12 * 60, 0), offsetSeconds: 0, ...extra })
  return new Wallet({
    version: 3,
    settings: '{}',
    ledgers: [{ id: 1, name: 'Daily' }, { id: 2, name: 'Trip' }],
    accounts: [{ id: 1, name: 'Card ' }, { id: 2, name: 'Cash' }, { id: 3, name: 'Dong', currency: 'VND' }],
    categories: [
      { id: 1, type: EXPENSE, name: 'Food', sort: 0 }, { id: 2, type: EXPENSE, name: 'Coffee', parentId: 1, sort: 0 },
      { id: 3, type: EXPENSE, name: 'Rent', sort: 1 }, { id: 30, type: INCOME, name: 'Salary', sort: 0 }, { id: 4, type: EXPENSE, name: 'Old', sort: 2, active: false }
    ],
    tags: [{ id: 1, name: 'Work' }, { id: 2, name: 'Family' }],
    bills: [
      bill(D(2026, 11, 1), 480),
      bill(D(2026, 11, 2), 1500, { categoryId: 1, ledgerId: 2, accountId: 2 }),
      bill(D(2026, 11, 3), 129000, { categoryId: 3 }),
      bill(D(2026, 11, 4), 420000, { type: INCOME, categoryId: 30 }),
      bill(D(2026, 11, 5), 20000, { type: TRANSFER, categoryId: null, accountId: 2, toAccountId: 1 }),
      // 2,500,000 dong at 0.0000588: $147 in the base.
      bill(D(2026, 11, 6), 250000000, { categoryId: 1, accountId: 3, currency: 'VND', rate: 0.0000588 }),
      bill(D(2026, 12, 25), 9900, { categoryId: 3 })
    ],
    billTags: [{ billId: 1, tagId: 1 }, { billId: 3, tagId: 2 }, { billId: 6, tagId: 1 }, { billId: 6, tagId: 2 }]
  })
}
const ids = (w, q) => applyQuery(w, q).map(b => b.id)

test('each filter narrows as the phone narrows, and they all hold together', () => {
  const w = richer()
  assert.deepEqual(ids(w, emptyQuery()), [7, 6, 5, 4, 3, 2, 1], 'nothing set: every bill, future ones too, newest first')
  assert.deepEqual(ids(w, query({ types: [INCOME, TRANSFER] })), [5, 4])
  // A category takes its subcategories.
  assert.deepEqual(ids(w, query({ categories: [1] })), [6, 2, 1])
  assert.deepEqual(ids(w, query({ categories: [2] })), [1])
  assert.deepEqual(ids(w, query({ ledgers: [2] })), [2])
  // An account is either side of a transfer.
  assert.deepEqual(ids(w, query({ accounts: [2] })), [5, 2])
  assert.deepEqual(ids(w, query({ accounts: [1] })), [7, 5, 4, 3, 1])
  // Any one of the tags.
  assert.deepEqual(ids(w, query({ tags: [1, 2] })), [6, 3, 1])
  // The amount in the base currency, at the bill's own rate.
  assert.deepEqual(ids(w, query({ minCents: 14700, maxCents: 14700 })), [6])
  // The days, both ends counted.
  assert.deepEqual(ids(w, query({ start: D(2026, 11, 3), end: D(2026, 11, 5) })), [5, 4, 3])
  assert.deepEqual(ids(w, query({ start: D(2026, 12, 1) })), [7])
  // Together.
  assert.deepEqual(ids(w, query({ text: 'rent', types: [EXPENSE], tags: [2], end: D(2026, 11, 30) })), [3])
  assert.deepEqual(ids(w, query({ text: 'food', accounts: [3] })), [6])
})

test("Category's choices are the top-level ones, expenses' first, archived ones too", () => {
  assert.deepEqual(categoryChoices(richer()).map(c => c.name), ['Food', 'Rent', 'Old', 'Salary'])
  assert.deepEqual(BILL_TYPES.map(([, label]) => label), ['Expenses', 'Income', 'Transfer'])
})

test('Reset shows once anything is set, and the narrow pills count what is set', () => {
  assert.equal(isEmptyQuery(emptyQuery()), true)
  for (const extra of [{ text: 'x' }, { types: [0] }, { tags: [1] }, { minCents: 0 }, { end: 5 }]) assert.equal(isEmptyQuery(query(extra)), false, JSON.stringify(extra))
  assert.equal(filtersSet(query({ text: 'x' })), 0)
  assert.equal(filtersSet(query({ types: [0], tags: [1, 2], minCents: 100, maxCents: 200, start: 3 })), 4)
  assert.deepEqual(toggled([1, 2], 2), [1])
  assert.deepEqual(toggled([1], 3), [1, 3])
})

test('another page opens the Filter by its address, as the phone opens it from Reports', () => {
  const q = query({ text: 'flat white, 4/5', types: [0], categories: [4], ledgers: [1, 2], accounts: [3], tags: [2], minCents: 0, maxCents: 20000, start: D(2026, 11, 1), end: D(2026, 11, 30) })
  const hash = filterHash(q)
  assert.equal(hash, '#/filter/q=flat%20white%2C%204%2F5/type=0/category=4/ledger=1/ledger=2/account=3/tag=2/min=0/max=20000/from=2026-11-01/to=2026-11-30')
  // As app.js's router reads it: split at slashes, then decoded.
  const args = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent).slice(1)
  assert.deepEqual(queryOfArgs(args), q)
  assert.equal(queryOfArgs([]), null)
  assert.equal(filterHash(emptyQuery()), '#/filter')
  // Uncategorised (the phone's category 0) is no category filter; what can't be read is left out.
  assert.deepEqual(queryOfArgs(['category=0', 'type=x', 'from=2026-13-40', 'min=-5', 'junk']), emptyQuery())
})
