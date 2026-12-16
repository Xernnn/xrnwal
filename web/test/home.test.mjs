// Home's and the Calendar's figures (lib/home.js) against the phone's rules: ui/Home.kt's HomePage,
// SummaryCard and CalendarPage, data/Upcoming.kt (the cases of UpcomingTest), Pickers.kt's rangeCells
// and PeriodDialog (InsightsTest's calendar case), on made-up wallets.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarPage, dayBills, fitClass, hasBills, homePage, homeStart, moveDay, namesMonth, nextExpense, openLists, periodHolding, rangeWeeks, spansMonths, turnMonth, upcomingBill } from '../lib/home.js'
import { dayOf, monthOfYear, monthRange } from '../lib/periods.js'
import { upcomingName, whenFrom } from '../lib/schedule.js'
import { ALL_LEDGERS, EXPENSE, INCOME, TRANSFER, Wallet } from '../lib/wallet.js'
import { at, richDoc } from './sample.mjs'

const ym = (y, m) => monthOfYear(y, m)
const D = (y, m, d) => dayOf(y, m, d)

let nextId = 1
/** A bill at noon UTC on [day], of [cents] in AUD unless said otherwise. */
function bill(day, cents, { type = EXPENSE, ledger = 1, account = 1, ...rest } = {}) {
  return { id: nextId++, ledgerId: ledger, type, categoryId: type === INCOME ? 2 : 1, accountId: account, toAccountId: null, amountCents: cents, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, note: '', photo: null, atMillis: at(day, 12 * 60, 0), inBudget: true, recurringId: null, offsetSeconds: 0, ...rest }
}

function wallet({ settings = {}, ...lists } = {}) {
  return new Wallet({
    version: 3,
    settings: JSON.stringify({ carryover: true, includeFuture: true, ...settings }),
    ledgers: [{ id: 1, name: 'General' }, { id: 2, name: 'Trip' }],
    accounts: [{ id: 1, name: 'Card', currency: 'AUD' }, { id: 2, name: 'Dong wallet', currency: 'VND' }],
    categories: [{ id: 1, type: EXPENSE, name: 'Food', icon: '🍔' }, { id: 2, type: INCOME, name: 'Salary', icon: '💰' }],
    rates: [{ code: 'VND', rate: 0.00006 }],
    ...lists
  })
}

// Friday 4 December 2026, as UpcomingTest has it.
const today = D(2026, 12, 4)
const noon = { day: today, minutes: 12 * 60 }

const spread = () => [
  bill(D(2026, 10, 20), 10000), // October
  bill(D(2026, 11, 2), 300000, { type: INCOME }), // November
  bill(D(2026, 11, 30), 2000), // Monday 30 Nov: this week (Mon 30 Nov - Sun 6 Dec)
  bill(D(2026, 12, 1), 4500), // this week, this month
  bill(D(2026, 12, 4), 1250), // today
  bill(D(2026, 12, 4), 50000, { type: INCOME }), // today
  bill(D(2026, 12, 6), 900), // Sunday: this week, in the future
  bill(D(2026, 12, 20), 7000), // this month, in the future
  bill(D(2026, 12, 2), 800, { ledger: 2 }), // another ledger
  bill(D(2026, 12, 3), 20000, { type: TRANSFER, categoryId: null, toAccountId: 2 }) // neither spending nor income
]

test('a week, a month and a year each add up their own bills', () => {
  const w = wallet({ bills: spread() })
  const week = homePage(w, { kind: 'week', day: today }, ALL_LEDGERS, today, noon)
  assert.deepEqual([week.range.start, week.range.end], [D(2026, 11, 30), D(2026, 12, 6)])
  assert.deepEqual([week.expense, week.income], [2000 + 4500 + 1250 + 900 + 800, 50000])
  const month = homePage(w, { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, today, noon)
  assert.deepEqual([month.expense, month.income], [4500 + 1250 + 900 + 7000 + 800, 50000])
  const year = homePage(w, { kind: 'year', year: 2026 }, ALL_LEDGERS, today, noon)
  assert.deepEqual([year.range.start, year.range.end], [D(2026, 1, 1), D(2026, 12, 31)])
  assert.deepEqual([year.expense, year.income], [10000 + 2000 + 4500 + 1250 + 900 + 7000 + 800, 350000])
  // One ledger leaves the other's out.
  assert.equal(homePage(w, { kind: 'week', day: today }, 1, today, noon).expense, 2000 + 4500 + 1250 + 900)
})

test('Balance Carryover carries every earlier bill into each kind of period, and off it is the period alone', () => {
  const w = wallet({ bills: spread() })
  const all = [-10000, 300000, -2000, -4500, -1250, 50000, -900, -7000, -800]
  const upTo = end => [D(2026, 10, 20), D(2026, 11, 2), D(2026, 11, 30), D(2026, 12, 1), D(2026, 12, 4), D(2026, 12, 4), D(2026, 12, 6), D(2026, 12, 20), D(2026, 12, 2)]
    .reduce((s, day, i) => (day <= end ? s + all[i] : s), 0)
  for (const [period, end] of [[{ kind: 'week', day: today }, D(2026, 12, 6)], [{ kind: 'month', ym: ym(2026, 11) }, D(2026, 11, 30)], [{ kind: 'year', year: 2026 }, D(2026, 12, 31)]]) {
    assert.equal(homePage(w, period, ALL_LEDGERS, today, noon).balance, upTo(end), period.kind)
  }
  const off = wallet({ bills: spread(), settings: { carryover: false } })
  const week = homePage(off, { kind: 'week', day: today }, ALL_LEDGERS, today, noon)
  assert.equal(week.balance, week.income - week.expense)
  const year = homePage(off, { kind: 'year', year: 2026 }, ALL_LEDGERS, today, noon)
  assert.equal(year.balance, 350000 - 26450)
})

test('with Include future bills off, nothing after today counts, carried or not', () => {
  const w = wallet({ bills: spread(), settings: { includeFuture: false } })
  const month = homePage(w, { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, today, noon)
  assert.deepEqual([month.expense, month.income], [4500 + 1250 + 800, 50000])
  assert.equal(month.balance, -10000 + 300000 - 2000 - 4500 - 1250 + 50000 - 800)
  assert.equal(month.days.some(d => d.day > today), false)
  const year = homePage(w, { kind: 'year', year: 2026 }, ALL_LEDGERS, today, noon)
  assert.equal(year.expense, 10000 + 2000 + 4500 + 1250 + 800)
})

test('the days run newest first, Today kept when empty, split around it for Upcoming', () => {
  const w = wallet({ bills: spread().filter(b => !(b.atMillis === at(today, 12 * 60, 0))) })
  const month = homePage(w, { kind: 'month', ym: ym(2026, 12) }, 1, today, noon)
  // The transfer's day is listed too, though its bill counts in neither figure.
  assert.deepEqual(month.days.map(d => d.day), [D(2026, 12, 20), D(2026, 12, 6), today, D(2026, 12, 3), D(2026, 12, 1)])
  assert.deepEqual(month.days.find(d => d.day === today).bills, [])
  assert.deepEqual(month.fromToday.map(d => d.day), [D(2026, 12, 20), D(2026, 12, 6), today])
  assert.deepEqual(month.beforeToday.map(d => d.day), [D(2026, 12, 3), D(2026, 12, 1)])
  assert.equal(month.holdsToday, true)
  // A period not holding today has no Today of its own.
  const november = homePage(w, { kind: 'month', ym: ym(2026, 11) }, 1, today, noon)
  assert.deepEqual(november.days.map(d => d.day), [D(2026, 11, 30), D(2026, 11, 2)])
  assert.equal(november.holdsToday, false)
  assert.equal(homePage(w, { kind: 'month', ym: ym(2027, 3) }, 1, today, noon).days.length, 0)
  // A day's bills are newest first, as the list has them.
  const two = wallet({ bills: [bill(today, 100, { atMillis: at(today, 9 * 60, 0) }), bill(today, 200, { atMillis: at(today, 18 * 60, 0) })] })
  assert.deepEqual(homePage(two, { kind: 'week', day: today }, 1, today, noon).days[0].bills.map(b => b.amountCents), [200, 100])
})

const start = D(2026, 12, 1)
function rule(id, cents, { repeat = 'MONTHLY', value = 1, generated = 0, ...rest } = {}) {
  return { id, ledgerId: 1, type: EXPENSE, categoryId: 1, accountId: 1, toAccountId: null, amountCents: cents, currency: 'AUD', note: '', startEpochDay: start, repeatKind: repeat, repeatValue: value, minuteOfDay: 9 * 60, times: 0, generated, every: 1, inBudget: true, tagIds: '', ...rest }
}

test("Upcoming lists the rules' bills of the next seven days with their totals, only on the period holding today", () => {
  const rent = rule(1, 165000, { value: 7 })
  const gym = rule(2, 1500, { repeat: 'WEEKLY', value: 5, generated: 1 })
  const salary = rule(3, 50000000, { value: 10, type: INCOME, categoryId: 2, accountId: 2, currency: 'VND' })
  const phone = rule(4, 3000, { value: 20 })
  const w = wallet({ recurring: [phone, salary, gym, rent] })
  for (const period of [{ kind: 'week', day: today }, { kind: 'month', ym: ym(2026, 12) }, { kind: 'year', year: 2026 }]) {
    const up = homePage(w, period, ALL_LEDGERS, today, noon).upcoming
    assert.deepEqual(up.bills.map(u => [u.day, u.minutes, u.rule.id]), [[D(2026, 12, 7), 540, 1], [D(2026, 12, 10), 540, 3], [D(2026, 12, 11), 540, 2]], period.kind)
    assert.equal(up.expenseCents, 166500)
    assert.equal(up.incomeCents, 3000)
  }
  assert.equal(homePage(w, { kind: 'month', ym: ym(2026, 11) }, ALL_LEDGERS, today, noon).upcoming, null)
  assert.equal(homePage(w, { kind: 'week', day: today + 7 }, ALL_LEDGERS, today, noon).upcoming, null)
  // Nothing to come: no card at all.
  assert.equal(homePage(wallet({ recurring: [phone] }), { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, today, noon).upcoming, null)
})

test('Upcoming leaves out what no rule will record, and what is due but not yet recorded', () => {
  const daily = rule(1, 500, { repeat: 'DAILY', generated: 3 })
  const month = { kind: 'month', ym: ym(2026, 12) }
  const days = (recurring, ledger = ALL_LEDGERS, now = noon) => homePage(wallet({ recurring }), month, ledger, today, now).upcoming?.bills.map(u => u.day) ?? []
  assert.deepEqual(days([daily]), [5, 6, 7, 8, 9, 10, 11].map(d => D(2026, 12, d)))
  assert.deepEqual(days([{ ...daily, times: 3 }, { ...daily, id: 2, accountId: 99 }, { ...daily, id: 3, ledgerId: 9 }]), [])
  assert.deepEqual(days([{ ...daily, times: 5 }]), [D(2026, 12, 5)])
  assert.deepEqual(days([{ ...daily, id: 4, ledgerId: 2 }], 1), [])
  assert.equal(days([{ ...daily, id: 4, ledgerId: 2 }], 2).length, 7)
  // Later today counts.
  assert.equal(days([daily], ALL_LEDGERS, { day: today, minutes: 8 * 60 })[0], today)
  // A rule this page can't work out shows nothing rather than breaking Home.
  assert.deepEqual(days([{ ...daily, repeatKind: 'FORTNIGHTLY' }]), [])
})

test("the budget card names the soonest expense to come, only under a month's budget", () => {
  const salary = rule(1, 300000, { value: 5, type: INCOME, categoryId: 2 })
  const rent = rule(2, 165000, { value: 7, note: ' Rent ' })
  const gym = rule(3, 1500, { value: 9 })
  const budgets = [{ id: 1, categoryId: null, amountCents: 200000 }]
  const w = wallet({ recurring: [gym, rent, salary], budgets })
  const page = homePage(w, { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, today, noon)
  assert.equal(page.next.rule.id, 2)
  assert.equal(upcomingName(w, page.next), 'Rent')
  assert.equal(whenFrom(today, page.next.day), 'in 3 days')
  assert.equal(upcomingName(w, page.upcoming.bills.find(u => u.rule.id === 3)), 'Food')
  assert.ok(page.status)
  // A week or a year has no budget card, so no line under it.
  assert.equal(homePage(w, { kind: 'week', day: today }, ALL_LEDGERS, today, noon).next, null)
  assert.equal(homePage(w, { kind: 'week', day: today }, ALL_LEDGERS, today, noon).status, null)
  assert.equal(homePage(w, { kind: 'year', year: 2026 }, ALL_LEDGERS, today, noon).next, null)
  // Budget off, or none set: no card, no line.
  assert.equal(homePage(wallet({ recurring: [rent], budgets, settings: { budgetEnabled: false } }), { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, today, noon).next, null)
  assert.equal(homePage(wallet({ recurring: [rent] }), { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, today, noon).next, null)
  // Only income to come: the card has no line.
  const income = homePage(wallet({ recurring: [salary], budgets }), { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, today, noon)
  assert.ok(income.upcoming)
  assert.equal(income.next, null)
  assert.equal(nextExpense(null), null)
  // Later today and tomorrow read as words.
  const morning = { day: D(2026, 12, 7), minutes: 6 * 60 }
  const soon = homePage(wallet({ recurring: [rule(1, 165000, { value: 7 }), rule(2, 1500, { value: 8 })], budgets }), { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, morning.day, morning)
  assert.deepEqual(soon.upcoming.bills.map(u => whenFrom(morning.day, u.day)), ['today', 'tomorrow'])
})

test("an upcoming row is the bill its rule will record, at today's rate", () => {
  const w = wallet({ recurring: [rule(3, 50000000, { value: 10, type: INCOME, categoryId: 2, accountId: 2, currency: 'VND', note: 'Pay' })] })
  const u = homePage(w, { kind: 'month', ym: ym(2026, 12) }, ALL_LEDGERS, today, noon).upcoming.bills[0]
  assert.deepEqual(upcomingBill(w, u), { id: 0, ledgerId: 1, type: INCOME, categoryId: 2, accountId: 2, toAccountId: null, amountCents: 50000000, currency: 'VND', rate: 0.00006, feeCents: 0, note: 'Pay', inBudget: true, recurringId: 3 })
  assert.equal(u.baseCents, 3000)
})

test('the checklist cards show each list with open items, in order, while the setting is on', () => {
  const checklists = [{ id: 2, name: 'Trip', sort: 1 }, { id: 1, name: 'Groceries', sort: 0 }, { id: 3, name: 'Done', sort: 2 }]
  const checklistItems = [
    { id: 1, checklistId: 1, text: 'Milk', done: false, sort: 1 },
    { id: 2, checklistId: 1, text: 'Bread', done: true, sort: 0 },
    { id: 3, checklistId: 1, text: 'Eggs', done: false, sort: 0 },
    { id: 4, checklistId: 2, text: 'Adapter' },
    { id: 5, checklistId: 3, text: 'Passport', done: true }
  ]
  const lists = openLists(wallet({ checklists, checklistItems }))
  assert.deepEqual(lists.map(l => [l.list.name, l.open.map(i => i.text)]), [['Groceries', ['Eggs', 'Milk']], ['Trip', ['Adapter']]])
  assert.deepEqual(openLists(wallet({ checklists, checklistItems, settings: { checklistOnHome: false } })), [])
  assert.equal(openLists(wallet({ checklists, checklistItems, settings: { checklistOnHome: true } })).length, 2)
  assert.deepEqual(homePage(wallet({ checklists, checklistItems }), { kind: 'week', day: today }, 1, today, noon).lists.length, 2)
})

test("the picker's months and years are faint without bills, whatever the ledger", () => {
  const w = wallet({ bills: [bill(D(2026, 11, 2), 100, { ledger: 2 }), bill(D(2025, 3, 30), 100)], settings: { startDay: 25 } })
  // 2 November with months from the 25th is October's month; 30 March is March's.
  assert.equal(hasBills(w, { kind: 'month', ym: ym(2026, 10) }), true)
  assert.equal(hasBills(w, { kind: 'month', ym: ym(2026, 11) }), false)
  assert.equal(hasBills(w, { kind: 'month', ym: ym(2025, 3) }), true)
  assert.equal(hasBills(w, { kind: 'month', ym: ym(2025, 4) }), false)
  assert.equal(hasBills(w, { kind: 'year', year: 2025 }), true)
  assert.equal(hasBills(w, { kind: 'year', year: 2024 }), false)
  assert.equal(hasBills(w, { kind: 'week', day: today }), true)
})

test('T goes to the period of the same kind holding today, and Home opens on the month holding it', () => {
  const rules = wallet({ settings: { startDay: 15 } }).rules
  assert.deepEqual(homeStart(D(2026, 11, 9), rules), { kind: 'month', ym: ym(2026, 10) })
  assert.deepEqual(periodHolding({ kind: 'week', day: D(2026, 1, 1) }, today, rules), { kind: 'week', day: D(2026, 11, 30) })
  assert.deepEqual(periodHolding({ kind: 'month', ym: ym(2025, 1) }, today, rules), { kind: 'month', ym: ym(2026, 11) })
  assert.deepEqual(periodHolding({ kind: 'year', year: 2020 }, D(2026, 12, 20), wallet({ settings: { startDay: 15, belonging: 1 } }).rules), { kind: 'year', year: 2027 })
})

// ---- the Calendar ----

test('a Calendar page from the 25th runs from a 25th to the next 24th, laid out in weeks', () => {
  // December from the 25th, counted in the month it ends in: 25 November (a Wednesday) to 24 December.
  const settings = { startDay: 25, belonging: 1 }
  const bills = [
    bill(D(2026, 11, 24), 999), // November's
    bill(D(2026, 11, 25), 1000),
    bill(D(2026, 11, 25), 300, { type: INCOME }),
    bill(D(2026, 12, 1), 2500),
    bill(D(2026, 12, 24), 4000),
    bill(D(2026, 12, 24), 50000, { type: INCOME }),
    bill(D(2026, 12, 25), 777), // January's
    bill(D(2026, 12, 3), 6000, { ledger: 2 })
  ]
  const w = wallet({ bills, settings })
  const page = calendarPage(w, ym(2026, 12), ALL_LEDGERS, D(2026, 12, 31))
  const days = page.weeks.flat().filter(d => d !== null)
  assert.equal(days[0], D(2026, 11, 25))
  assert.equal(days.at(-1), D(2026, 12, 24))
  assert.equal(days.length, 30)
  assert.deepEqual(page.weeks[0].slice(0, 3), [null, null, D(2026, 11, 25)])
  assert.deepEqual(page.weeks.at(-1).slice(3), [D(2026, 12, 24), null, null, null])
  assert.ok(page.weeks.every(week => week.length === 7))
  assert.deepEqual([page.expense, page.income, page.balance], [1000 + 2500 + 4000 + 6000, 50300, 50300 - 13500])
  assert.deepEqual([page.days.get(D(2026, 11, 25)).expense, page.days.get(D(2026, 11, 25)).income], [1000, 300])
  assert.deepEqual([page.days.get(D(2026, 12, 24)).expense, page.days.get(D(2026, 12, 24)).income], [4000, 50000])
  assert.equal(page.days.has(D(2026, 11, 24)), false)
  // One ledger: the Trip's bill leaves.
  assert.equal(calendarPage(w, ym(2026, 12), 1, D(2026, 12, 31)).expense, 7500)
  // Sunday first: the 25th, a Wednesday, is the fourth cell.
  const sunday = wallet({ bills, settings: { ...settings, firstDayOfWeek: 7 } })
  assert.deepEqual(calendarPage(sunday, ym(2026, 12), ALL_LEDGERS, D(2026, 12, 31)).weeks[0].slice(0, 4), [null, null, null, D(2026, 11, 25)])
})

test("the Calendar's Balance is the month's alone, and future bills show only when included", () => {
  const bills = [bill(D(2026, 11, 2), 300000, { type: INCOME }), bill(D(2026, 12, 2), 1000), bill(D(2026, 12, 9), 5000)]
  const w = wallet({ bills })
  const page = calendarPage(w, ym(2026, 12), ALL_LEDGERS, today)
  assert.equal(page.balance, -6000, 'never carried, even with Balance Carryover on')
  assert.equal(page.days.has(D(2026, 12, 9)), true)
  const off = wallet({ bills, settings: { includeFuture: false } })
  const now = calendarPage(off, ym(2026, 12), ALL_LEDGERS, today)
  assert.equal(now.days.has(D(2026, 12, 9)), false)
  assert.equal(now.expense, 1000)
  assert.deepEqual(dayBills(off, D(2026, 12, 9), ALL_LEDGERS, today), [])
  assert.equal(dayBills(w, D(2026, 12, 9), ALL_LEDGERS, today).length, 1)
})

test('under a weekend rule the Calendar starts where Start of Month moved the month', () => {
  // 1 November 2026 is a Sunday: Forward starts November on Friday 30 October, Backward on Monday 2 November.
  const bills = [bill(D(2026, 10, 30), 1000), bill(D(2026, 11, 1), 2000), bill(D(2026, 11, 30), 3000)]
  const earlier = calendarPage(wallet({ bills, settings: { weekendRule: 1 } }), ym(2026, 11), ALL_LEDGERS, today)
  assert.deepEqual([earlier.range.start, earlier.range.end], [D(2026, 10, 30), D(2026, 11, 30)])
  assert.deepEqual(earlier.weeks[0], [null, null, null, null, D(2026, 10, 30), D(2026, 10, 31), D(2026, 11, 1)])
  assert.equal(earlier.expense, 6000)
  // December starts on Tuesday 1 December, so November ends on the 30th.
  const later = calendarPage(wallet({ bills, settings: { weekendRule: 2 } }), ym(2026, 11), ALL_LEDGERS, today)
  assert.deepEqual([later.range.start, later.range.end], [D(2026, 11, 2), D(2026, 11, 30)])
  assert.deepEqual(later.weeks[0], [D(2026, 11, 2), D(2026, 11, 3), D(2026, 11, 4), D(2026, 11, 5), D(2026, 11, 6), D(2026, 11, 7), D(2026, 11, 8)])
  assert.equal(later.expense, 3000)
  // The two days before went to October's page.
  assert.equal(calendarPage(wallet({ bills, settings: { weekendRule: 2 } }), ym(2026, 10), ALL_LEDGERS, today).expense, 3000)
})

test('the keys move the picked day and the month together', () => {
  const rules = wallet({ settings: { startDay: 25 } }).rules
  // Months from the 25th, in the month they start in: November's is 25 Nov - 24 Dec.
  assert.deepEqual(monthRange(ym(2026, 11), rules), { start: D(2026, 11, 25), end: D(2026, 12, 24) })
  assert.deepEqual(moveDay(D(2026, 12, 24), 1, rules), { ym: ym(2026, 12), day: D(2026, 12, 25) })
  assert.deepEqual(moveDay(D(2026, 11, 26), -7, rules), { ym: ym(2026, 10), day: D(2026, 11, 19) })
  // A month on keeps as far into it; one too short ends on its last day.
  assert.deepEqual(turnMonth(ym(2026, 11), D(2026, 11, 27), 1, rules), { ym: ym(2026, 12), day: D(2026, 12, 27) })
  const plain = wallet().rules
  assert.deepEqual(turnMonth(ym(2026, 1), D(2026, 1, 31), 1, plain), { ym: ym(2026, 2), day: D(2026, 2, 28) })
  assert.deepEqual(turnMonth(ym(2026, 3), D(2026, 3, 31), -1, plain), { ym: ym(2026, 2), day: D(2026, 2, 28) })
  // A cell names its month on the page's first day and on each 1st, when the page runs across two.
  const range = monthRange(ym(2026, 11), rules)
  assert.equal(namesMonth(D(2026, 11, 25), range), true)
  assert.equal(namesMonth(D(2026, 11, 26), range), false)
  assert.equal(namesMonth(D(2026, 12, 1), range), true)
  assert.equal(spansMonths(range), true)
  const december = monthRange(ym(2026, 12), plain)
  assert.equal(namesMonth(D(2026, 12, 1), december), false)
  assert.equal(spansMonths(december), false)
  // A weekend rule's month, 30 October to 30 November, spans two even from the 1st.
  assert.equal(spansMonths(monthRange(ym(2026, 11), wallet({ settings: { weekendRule: 1 } }).rules)), true)
  // A weekend rule's month starting late on the 2nd still isn't a whole calendar month.
  assert.equal(spansMonths(monthRange(ym(2026, 11), wallet({ settings: { weekendRule: 2 } }).rules)), true)
  assert.deepEqual([fitClass(['$4.8', '$0']), fitClass(['$1,418.76', '$4,250']), fitClass(['$1,234,567.89'])], ['', ' long', ' longer'])
  assert.deepEqual(rangeWeeks({ start: D(2026, 11, 30), end: D(2026, 12, 6) }, 1), [[30, 1, 2, 3, 4, 5, 6].map((d, i) => (i ? D(2026, 12, d) : D(2026, 11, 30)))])
})

test("the made-up rich wallet's Home adds up as the phone's would", () => {
  const t = Math.floor(Date.UTC(2026, 11, 17) / 86400000)
  const w = new Wallet(richDoc(t))
  const page = homePage(w, homeStart(t, w.rules), ALL_LEDGERS, t, { day: t, minutes: 12 * 60 })
  const legacy = w.home(homeStart(t, w.rules).ym, ALL_LEDGERS, t)
  assert.deepEqual([page.expense, page.income, page.balance], [legacy.expense, legacy.income, legacy.balance])
  assert.deepEqual(page.days.map(d => d.day), legacy.days.map(d => d.day))
  assert.ok(page.upcoming.bills.length > 0)
  assert.deepEqual(page.lists.map(l => l.list.name), ['Groceries', 'Before the trip'])
})
