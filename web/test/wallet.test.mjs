// The page's figures, worked out as the phone works them (data/Snapshot.kt, Stats, ui/): the cases of
// the app's DomainTest, RolloverTest and AccountSideTest, on made-up wallets.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayOf, monthOfYear } from '../lib/periods.js'
import { budgetFace, carriedBalance, EXPENSE, INCOME, TRANSFER, totals, Wallet } from '../lib/wallet.js'
import { at, OFFSET, sampleDoc } from './sample.mjs'

const ym = (y, m) => monthOfYear(y, m)

let nextId = 1
/** A bill at noon on [y-m-d], as DomainTest's bill(). */
function bill(y, m, d, cents, { type = EXPENSE, inBudget = true, account = null, currency = 'AUD', rate = 1.0, ledger = 1, ...rest } = {}) {
  return { id: nextId++, ledgerId: ledger, type, categoryId: null, accountId: account, toAccountId: null, amountCents: cents, currency, rate, feeCents: 0, toAmountCents: null, note: '', photo: null, atMillis: at(dayOf(y, m, d), 12 * 60, 0), inBudget, recurringId: null, offsetSeconds: 0, ...rest }
}

function wallet({ settings = {}, ...lists } = {}) {
  return new Wallet({ version: 3, settings: JSON.stringify(settings), ledgers: [{ id: 1, name: 'General' }, { id: 2, name: 'Trip' }], ...lists })
}

const account = (id, name, currency = 'AUD', extra = {}) => ({ id, name, kind: 0, icon: '💳', color: 0xff3a3a3f, currency, openingCents: 0, includeInTotal: true, archived: false, sort: 0, ...extra })

test('the budget leaves out bills marked outside it', () => {
  const w = wallet({ bills: [bill(2026, 10, 4, 39202), bill(2026, 10, 4, 21000, { inBudget: false })] })
  const s = w.budget(ym(2026, 10), dayOf(2026, 11, 6), 80000)
  assert.equal(s.remainingCents, 40798)
  assert.equal(s.remainingPercent, 50)
  assert.equal(s.dailyAverageCents, 0)
})

test('the daily average counts today', () => {
  assert.equal(wallet().budget(ym(2026, 11), dayOf(2026, 11, 6), 80000).dailyAverageCents, 3200)
})

test('the carried balance is the lifetime net', () => {
  const bills = [bill(2026, 5, 1, 1234567), bill(2026, 6, 1, 1202422, { type: INCOME })]
  assert.equal(carriedBalance(wallet({ bills }).bills, dayOf(2026, 11, 30)), -32145)
})

test('a foreign account keeps its own balance', () => {
  const abroad = account(3, 'Abroad', 'VND', { openingCents: 620_000_000 })
  const w = wallet({ accounts: [abroad], rates: [{ code: 'VND', rate: 0.00005569 }], bills: [bill(2026, 10, 1, 130_000_000, { account: 3, currency: 'VND', rate: 0.00005548 })] })
  assert.equal(w.balance(w.accountById.get(3)), 490_000_000)
  assert.equal(w.balanceInBase(w.accountById.get(3)), 27288)
  assert.equal(totals(w.bills).expense, 7212)
})

test('a new bill starts in the currency of its account', () => {
  const accounts = [account(1, 'Cash'), account(2, 'US card', 'USD')]
  const rates = [{ code: 'USD', rate: 1.53 }]
  assert.deepEqual(wallet({ accounts, rates, bills: [bill(2026, 11, 8, 1500, { account: 2, currency: 'USD', rate: 1.53 })] }).billStart(), { accountId: 2, currency: 'USD' })
  assert.deepEqual(wallet({ accounts, rates }).billStart(), { accountId: 1, currency: 'AUD' })
  assert.deepEqual(wallet({ settings: { baseCurrency: 'EUR' } }).billStart(), { accountId: null, currency: 'EUR' })
  // The account the phone last used comes first, while it is open.
  assert.deepEqual(wallet({ accounts, rates, settings: { lastAccountId: 2 } }).billStart(), { accountId: 2, currency: 'USD' })
  assert.deepEqual(wallet({ accounts: [account(1, 'Cash'), account(2, 'US card', 'USD', { archived: true })], settings: { lastAccountId: 2 } }).billStart(), { accountId: 1, currency: 'AUD' })
})

test('money is only kept in currencies with a rate', () => {
  assert.deepEqual(wallet({ rates: [{ code: 'USD', rate: 1.53, sort: 0 }, { code: 'EUR', rate: 1.78, sort: 1 }] }).currencyChoices(), ['AUD', 'USD', 'EUR'])
  // In the phone's order: by the owner's sort, then by code, as its database lists them.
  assert.deepEqual(wallet({ rates: [{ code: 'USD', rate: 1.53, sort: 0 }, { code: 'EUR', rate: 1.78, sort: 0 }] }).currencyChoices(), ['AUD', 'EUR', 'USD'])
})

test('ranking shares add up', () => {
  const w = wallet({ bills: [bill(2026, 10, 1, 21000), bill(2026, 10, 2, 18975)] })
  const ranks = w.ranking(w.bills, EXPENSE, true)
  assert.equal(ranks.length, 1)
  assert.equal(ranks[0].count, 2)
  assert.equal(ranks[0].share, 100)
})

test('ranking folds subcategories into their parent, or keeps them apart', () => {
  const categories = [
    { id: 1, type: 0, name: 'Food', icon: '🍗' },
    { id: 2, type: 0, name: 'Coffee', icon: '☕', parentId: 1 },
    { id: 3, type: 0, name: 'Trans', icon: '🚌' }
  ]
  const w = wallet({ categories, bills: [bill(2026, 10, 1, 3000, { categoryId: 1 }), bill(2026, 10, 2, 1000, { categoryId: 2 }), bill(2026, 10, 3, 4000, { categoryId: 3 })] })
  // Equal sums keep the order of their newest bills, as the phone's groupBy over its newest-first list.
  assert.deepEqual(w.ranking(w.bills, EXPENSE, true).map(r => [r.category.name, r.cents, r.share]), [['Trans', 4000, 50], ['Food', 4000, 50]])
  assert.deepEqual(w.ranking(w.bills, EXPENSE, false).map(r => [r.category.name, r.cents]), [['Trans', 4000], ['Food', 3000], ['Coffee', 1000]])
})

test('a corrected balance holds against earlier bills, and without it every bill counts', () => {
  const savings = account(1, 'Savings', 'AUD', { openingCents: 10_000 })
  const cash = account(2, 'Cash')
  const b = (id, at, cents, type = EXPENSE, to = null) => ({ id, ledgerId: 1, type, accountId: 1, toAccountId: to, amountCents: cents, currency: 'AUD', atMillis: at, offsetSeconds: 0 })
  const correction = { id: 1, accountId: 1, atMillis: 2_000, beforeCents: 5_000, afterCents: 25_000, offsetSeconds: 0 }
  const bills = [b(1, 1_000, 6_000), b(4, 1_500, 900), b(5, 2_000, 700), b(2, 3_000, 1_000), b(3, 4_000, 4_000, TRANSFER, 2)]
  const w = wallet({ accounts: [savings, cash], bills, adjustments: [correction] })
  assert.equal(w.balance(w.accountById.get(1)), 25_000 - 1_000 - 4_000)
  assert.equal(w.balance(w.accountById.get(2)), 4_000)
  const again = { id: 2, accountId: 1, atMillis: 3_500, beforeCents: 24_000, afterCents: 30_000, offsetSeconds: 0 }
  const w2 = wallet({ accounts: [savings, cash], bills, adjustments: [again, correction] })
  assert.equal(w2.balance(w2.accountById.get(1)), 30_000 - 4_000)
  assert.deepEqual(wallet({ accounts: [savings], adjustments: [correction, again] }).adjustmentsOf(1).map(a => a.id), [2, 1])
  const w3 = wallet({ accounts: [savings, cash], bills })
  assert.equal(w3.balance(w3.accountById.get(1)), 10_000 - 6_000 - 900 - 700 - 1_000 - 4_000)
  // A deposit counts only after it.
  const plans = [{ id: 7, name: 'Trip', targetCents: 100_000, currency: 'AUD', startEpochDay: 0, accountId: 1 }]
  const deposits = [{ id: 1, planId: 7, amountCents: 300, atMillis: 1_800 }, { id: 2, planId: 7, amountCents: 200, atMillis: 2_500 }]
  const w4 = wallet({ accounts: [savings], bills: [b(1, 1_000, 5_000)], adjustments: [correction], plans, deposits })
  assert.equal(w4.balance(w4.accountById.get(1)), 25_200)
})

test('a deposit raises its receive account only, and moves money out of the paying one', () => {
  const plan = { id: 7, name: 'Trip', targetCents: 100000, currency: 'AUD', startEpochDay: 0, accountId: 1 }
  const w = wallet({
    accounts: [account(1, 'Savings'), account(2, 'Cash'), account(3, 'Abroad', 'USD', { openingCents: 100 })],
    plans: [plan, { ...plan, id: 8, accountId: 3 }, { ...plan, id: 9, accountId: null }],
    deposits: [{ planId: 7, amountCents: 2500, atMillis: 0 }, { planId: 7, amountCents: 500, atMillis: 0 }, { planId: 8, amountCents: 2000, atMillis: 0 }, { planId: 9, amountCents: 9900, atMillis: 0 }],
    rates: [{ code: 'USD', rate: 2.0, sort: 0 }]
  })
  assert.deepEqual([1, 2, 3].map(id => w.balance(w.accountById.get(id))), [3000, 0, 1100])

  const paying = { id: 1, name: 'Holiday', targetCents: 100_000, currency: 'AUD', startEpochDay: 0, accountId: 2, fromAccountId: 1 }
  const deposits = [{ id: 1, planId: 1, amountCents: 10_000, atMillis: 1_000 }, { id: 2, planId: 1, amountCents: 5_000, atMillis: 2_000, fromAccountId: 1 }]
  const s = wallet({ accounts: [account(1, 'Everyday'), account(2, 'Saver')], plans: [paying], deposits })
  assert.equal(s.balance(s.accountById.get(2)), 15_000)
  assert.equal(s.balance(s.accountById.get(1)), -5_000)
  assert.equal(s.netAssets().net, 10_000)
  const dollars = wallet({ accounts: [account(1, 'Everyday'), account(2, 'Saver')], plans: [{ ...paying, currency: 'USD' }], deposits, rates: [{ code: 'USD', rate: 1.5 }] })
  assert.equal(dollars.balance(dollars.accountById.get(1)), -7_500)
})

test('a bill into an account in another currency keeps what it put there when rates change', () => {
  const accounts = [account(1, 'Cash'), account(2, 'Vietcombank', 'VND'), account(3, 'US card', 'USD')]
  const then = wallet({ accounts, rates: [{ code: 'VND', rate: 0.00006 }, { code: 'USD', rate: 1.5 }] })
  const sent = { id: 1, ledgerId: 1, type: TRANSFER, accountId: 1, toAccountId: 2, amountCents: 10_000, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, atMillis: 0, offsetSeconds: 0 }
  const spent = { id: 2, ledgerId: 1, type: EXPENSE, accountId: 2, toAccountId: null, amountCents: 3_000, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, atMillis: 0, offsetSeconds: 0 }
  const saved = [sent, spent].map(b => ({ ...b, toAmountCents: then.fixedAmount(b) }))
  assert.deepEqual(saved.map(b => b.toAmountCents), [166_666_667, 50_000_000])
  const now = wallet({ accounts, bills: saved, rates: [{ code: 'VND', rate: 0.00005 }, { code: 'USD', rate: 1.5 }] })
  assert.equal(now.balance(now.accountById.get(2)), 116_666_667)
  assert.equal(now.balance(now.accountById.get(1)), -10_000)
  assert.equal(now.fixedAmount({ ...spent, accountId: 1 }), null)
  assert.equal(now.fixedAmount({ ...saved[0], note: 'Mum' }, saved[0]), 166_666_667)
  assert.equal(now.fixedAmount({ ...saved[0], amountCents: 20_000 }, saved[0]), 333_333_334)
  assert.equal(now.fixedAmount({ ...saved[1], accountId: 3 }, saved[1]), 2_000)
  assert.equal(now.fixedAmount({ ...saved[1], accountId: 1 }, saved[1]), null)
})

test("a transfer on an account's page is in that account's currency, the fee on the paying side", () => {
  const w = wallet({ accounts: [account(1, 'Everyday'), account(2, 'Saver'), account(3, 'Dong wallet', 'VND')], rates: [{ code: 'VND', rate: 0.00006 }] })
  const t = (from, to, cents, extra = {}) => ({ id: 1, ledgerId: 1, type: TRANSFER, accountId: from, toAccountId: to, amountCents: cents, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, atMillis: 0, offsetSeconds: 0, ...extra })
  const side = (bill, id) => w.effectOn(bill, w.accountById.get(id))
  const fee = (bill, id) => (bill.accountId === id ? w.inAccountCurrency(bill, w.accountById.get(id), bill.feeCents) : 0)
  let b = t(1, 2, 10_000, { feeCents: 250 })
  assert.deepEqual([side(b, 1), fee(b, 1), side(b, 2), fee(b, 2)], [-10_250, 250, 10_000, 0])
  b = t(1, 3, 10_000, { feeCents: 100, toAmountCents: 170_000_000 })
  assert.deepEqual([side(b, 1), fee(b, 1), side(b, 3)], [-10_100, 100, 170_000_000])
  b = t(3, 1, 50_000_000, { currency: 'VND', feeCents: 1_000_000, toAmountCents: 3_000, rate: 0.00006 })
  assert.deepEqual([side(b, 3), fee(b, 3), side(b, 1)], [-51_000_000, 1_000_000, 3_000])
})

test("Home's figures follow the phone's header, with future bills and carry-over as set", () => {
  const today = dayOf(2026, 11, 6)
  const b = (id, day, type, cents) => ({ id, ledgerId: 1, type, amountCents: cents, currency: 'AUD', atMillis: at(day, 9 * 60, 0), offsetSeconds: 0 })
  const bills = [b(1, today, EXPENSE, 1000), b(2, today - 1, EXPENSE, 2000), b(3, dayOf(2026, 10, 6), INCOME, 50000), b(4, today + 1, EXPENSE, 700)]
  const off = wallet({ bills, settings: { includeFuture: false, carryover: true } }).home(ym(2026, 11), 1, today)
  assert.deepEqual([off.expense, off.balance], [3000, 47000])
  assert.equal(off.days[0].day, today)
  assert.equal(off.days[0].expense, 1000)
  const on = wallet({ bills, settings: { includeFuture: true, carryover: false } }).home(ym(2026, 11), 1, today)
  assert.deepEqual([on.expense, on.balance], [3700, -3700])
  // Another ledger's bills stay on that ledger; All ledgers counts them all.
  const w = wallet({ bills: [...bills, { ...b(5, today, EXPENSE, 400), ledgerId: 2 }] })
  assert.equal(w.home(ym(2026, 11), 1, today).expense, 3700)
  assert.equal(w.home(ym(2026, 11), 0, today).expense, 4100)
})

test('an empty today still shows on Home, to add its first bill', () => {
  const today = dayOf(2026, 11, 6)
  const page = wallet({ bills: [bill(2026, 11, 2, 500)] }).home(ym(2026, 11), 0, today)
  assert.deepEqual(page.days.map(d => [d.day, d.bills.length]), [[today, 0], [dayOf(2026, 11, 2), 1]])
  assert.deepEqual(wallet().home(ym(2026, 10), 0, today).days, [])
})

// RolloverTest: a $1.000 budget; October spent $800 of it (and $300 outside it), November $1.100,
// December $200 so far.
function rollover(settings = {}, more = []) {
  nextId = 1
  return wallet({
    settings,
    budgets: [{ id: 1, amountCents: 100_000 }, { id: 2, categoryId: 7, amountCents: 5_000 }],
    bills: [
      bill(2026, 9, 20, 150_000),
      bill(2026, 10, 3, 50_000),
      bill(2026, 10, 18, 30_000, { ledger: 2 }),
      bill(2026, 10, 1, 30_000, { inBudget: false }),
      bill(2026, 10, 20, 400_000, { type: INCOME }),
      bill(2026, 11, 9, 110_000),
      bill(2026, 12, 2, 20_000),
      ...more
    ]
  })
}
const DEC10 = dayOf(2026, 12, 10)

test('each month carries what the months before it left or overspent', () => {
  const w = rollover({ rolloverFrom: '2026-10' })
  const carried = m => w.carried(m, DEC10, 100_000)
  assert.deepEqual([ym(2026, 9), ym(2026, 10), ym(2026, 11), ym(2026, 12), ym(2027, 1)].map(carried), [0, 0, 20_000, 10_000, 90_000])
})

test("the month's budget is the set one plus what was carried", () => {
  const d = rollover({ rolloverFrom: '2026-10' }).overall(ym(2026, 12), DEC10)
  assert.deepEqual([d.budgetCents, d.setCents, d.carriedCents, d.spentCents, d.remainingCents, d.dailyAverageCents], [110_000, 100_000, 10_000, 20_000, 90_000, Math.trunc(90_000 / 22)])
  const alone = rollover().overall(ym(2026, 12), DEC10)
  assert.deepEqual([alone.budgetCents, alone.carriedCents, alone.remainingCents], [100_000, 0, 80_000])
  assert.equal(rollover({ rolloverFrom: '2026-10', budgetEnabled: false }).overall(ym(2026, 12), DEC10), null)
  assert.equal(rollover({ rolloverFrom: 'December' }).overall(ym(2026, 12), DEC10).carriedCents, 0)
})

test('no overall budget, no status', () => {
  const w = wallet({ budgets: [{ id: 2, categoryId: 7, amountCents: 5_000 }] })
  assert.equal(w.overall(ym(2026, 12), DEC10), null)
})

test('accounting months carry as the start day places them', () => {
  nextId = 1
  const w = wallet({ settings: { startDay: 25, rolloverFrom: '2026-10' }, bills: [bill(2026, 10, 24, 99_000), bill(2026, 11, 20, 30_000), bill(2026, 11, 26, 50_000)] })
  assert.equal(w.carried(ym(2026, 11), DEC10, 100_000), 70_000)
})

test('future bills carry only with Include future bills on', () => {
  const early = dayOf(2026, 11, 5)
  assert.equal(rollover({ rolloverFrom: '2026-10', includeFuture: true }).carried(ym(2026, 12), early, 100_000), 10_000)
  assert.equal(rollover({ rolloverFrom: '2026-10', includeFuture: false }).carried(ym(2026, 12), early, 100_000), 120_000)
})

test('category budgets count the category and its subcategories', () => {
  const categories = [{ id: 7, type: 0, name: 'Food', icon: '🍗' }, { id: 8, type: 0, name: 'Coffee', icon: '☕', parentId: 7 }, { id: 9, type: 0, name: 'Trans', icon: '🚌' }]
  nextId = 1
  const w = wallet({ categories, budgets: [{ id: 2, categoryId: 7, amountCents: 5_000 }, { id: 3, categoryId: 99, amountCents: 1_000 }], bills: [bill(2026, 12, 1, 2_000, { categoryId: 7 }), bill(2026, 12, 2, 500, { categoryId: 8 }), bill(2026, 12, 3, 9_000, { categoryId: 9 })] })
  const lines = w.categoryBudgets(ym(2026, 12), DEC10)
  assert.deepEqual(lines.map(l => [l.category?.name ?? null, l.status.spentCents, l.status.remainingCents, l.status.remainingPercent]), [['Food', 2_500, 2_500, 50], [null, 0, 1_000, 100]])
})

test("the budget's face says how much is left", () => {
  assert.deepEqual([[100, 60], [50, 30], [10, 1], [0, 0], [-1, 0]].map(([c, p]) => budgetFace(c, p)), ['😄', '🙂', '😐', '😟', '😱'])
})

test('search finds category, parent, note, tag and amount, any of the words', () => {
  const w = new Wallet(sampleDoc(dayOf(2026, 12, 16)))
  const notes = text => w.search(text).map(b => b.note || w.categoryLabel(b.categoryId)).sort()
  assert.deepEqual(notes('flat'), ['Flat white'])
  assert.deepEqual(notes('coffee'), ['Flat white', 'Lunch with team'])
  assert.deepEqual(notes('work'), ['Lunch with team'])
  assert.deepEqual(notes('pho, game'), ['Game', 'Pho'])
  assert.deepEqual(notes('14.50'), ['Lunch with team'])
  assert.deepEqual(notes('14,5'), ['Lunch with team'])
  assert.deepEqual(notes('nothing like it'), [])
})

test('the made-up wallet adds up', () => {
  const today = dayOf(2026, 12, 16)
  const w = new Wallet(sampleDoc(today))
  const page = w.home(ym(2026, 12), 0, today)
  assert.equal(page.income, 420000 + 5000)
  // Coffee, food, the bus, rent, the game, pho in dong (A$147) and the flat white: the transfer is neither.
  assert.equal(page.expense, 1450 + 3260 + 540 + 129000 + 6999 + 147 + 480)
  const cash = w.accountById.get(1)
  // The correction (180) holds; after it: the transfer in (200), the birthday (50) and the flat white.
  assert.equal(w.balance(cash), 18000 + 20000 + 5000 - 480)
  assert.equal(w.balance(w.accountById.get(4)), 100000000 - 2500000)
  assert.equal(w.balanceInBase(w.accountById.get(4)), Math.round(97500000 * 0.0000588))
  const status = w.overall(ym(2026, 12), today)
  // Out of the budget: the game.
  assert.equal(status.spentCents, page.expense - 6999)
  assert.equal(new Date(at(today, 0)).getUTCHours(), 24 - OFFSET / 3600)
})
