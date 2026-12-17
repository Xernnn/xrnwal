// Home's and the Calendar's figures, worked out as the phone works them (ui/Home.kt's HomeScreen,
// HomePage, SummaryCard, NextExpenseRow, CalendarScreen and CalendarPage, ui/Pickers.kt's
// rangeCells and PeriodDialog, data/Upcoming.kt). No page here: the views draw what these return.

import { browserOffset, calendarMonth, inRange, localDay, localMinutes, monthOf, monthRange, periodOf, periodRange, weekday, yearOf } from './periods.js'
import { upcoming } from './schedule.js'
import { billDay, carriedBalance, EXPENSE, totals } from './wallet.js'

/** Now on this laptop's clock: the day and the minutes into it, as LocalDateTime.now() reads. */
export function nowHere(ms = Date.now()) {
  const offset = browserOffset(ms)
  return { day: localDay(ms, offset), minutes: localMinutes(ms, offset) }
}

/** The period Home opens on: the accounting month holding [today] (AppUi.homePeriod). */
export const homeStart = (today, rules) => ({ kind: 'month', ym: monthOf(today, rules) })

/** The bills Home and the Calendar count in [ledgerId]: future ones only with Include future bills on. */
export const countedIn = (w, ledgerId, today) => w.counted(w.inLedger(ledgerId), today)

/** [bills] by their day, each day's list in the order given (newest first). */
export function byDay(bills) {
  const map = new Map()
  for (const b of bills) {
    const d = billDay(b)
    if (!map.has(d)) map.set(d, [])
    map.get(d).push(b)
  }
  return map
}

/**
 * The incomplete checklists Home shows (HomePage's openLists): each list with its open items, in
 * the lists' order, when Show incomplete lists on homepage is on (the phone's default).
 */
export function openLists(w) {
  if (w.settings.checklistOnHome === false) return []
  const out = []
  for (const list of w.checklists) {
    const open = w.checklistItems.filter(i => i.checklistId === list.id && !i.done)
    if (open.length) out.push({ list, open })
  }
  return out
}

/** The open items a list's card names before "+2 more" (HomePage: three). */
export const LIST_ITEMS_SHOWN = 3

/**
 * One period's Home page (HomePage): Expenses, Income and Balance over the bills [ledgerId] counts in
 * [period] (a week, an accounting month or a year of them), Balance carried from every earlier bill
 * with Balance Carryover on; the days newest first, Today among them on the period holding it even
 * with nothing in it, split into those from today on and those before, as Upcoming sits between them;
 * Upcoming itself on the period holding today, when any rule records something in the next week; the
 * month's budget on a month (never on a week or a year); and the soonest expense to come, which the
 * budget card names under the budget, so only when there is one.
 */
export function homePage(w, period, ledgerId, today, now = { day: today, minutes: 0 }) {
  const range = periodRange(period, w.rules)
  const counted = countedIn(w, ledgerId, today)
  const visible = counted.filter(b => inRange(billDay(b), range))
  const t = totals(visible)
  const balance = w.settings.carryover ? carriedBalance(counted, range.end) : t.income - t.expense
  const days = byDay(visible)
  const holdsToday = inRange(today, range)
  const keys = [...days.keys()]
  if (holdsToday && !days.has(today)) keys.push(today)
  keys.sort((a, b) => b - a)
  const list = keys.map(day => ({ day, bills: days.get(day) ?? [] }))
  const soon = holdsToday ? upcoming(w, now, ledgerId) : null
  const shownUpcoming = soon && soon.bills.length ? soon : null
  const status = period.kind === 'month' ? w.overall(period.ym, today) : null
  return {
    range,
    expense: t.expense,
    income: t.income,
    balance,
    holdsToday,
    days: list,
    fromToday: list.filter(d => d.day >= today),
    beforeToday: list.filter(d => d.day < today),
    upcoming: shownUpcoming,
    status,
    next: status && shownUpcoming ? nextExpense(shownUpcoming) : null,
    lists: openLists(w)
  }
}

/** The soonest expense to come, for "Rent in 3 days" on the budget card (Upcoming.nextExpense). */
export const nextExpense = up => up?.bills.find(u => u.rule.type === EXPENSE) ?? null

/** The bill an upcoming step will record, as a row shows it (Recurring.billAt, without an id). */
export function upcomingBill(w, u) {
  const r = u.rule
  return {
    id: 0,
    ledgerId: r.ledgerId,
    type: r.type,
    categoryId: r.categoryId ?? null,
    accountId: r.accountId ?? null,
    toAccountId: r.toAccountId ?? null,
    amountCents: r.amountCents,
    currency: r.currency,
    rate: w.rate(r.currency),
    feeCents: 0,
    note: r.note ?? '',
    inBudget: r.inBudget ?? true,
    recurringId: r.id
  }
}

// ---- the period picker's faint periods ----------------------------------------------------------

const seen = new WeakMap()

/**
 * Whether any bill falls in [period], for the picker's faint months (PeriodDialog: the months of
 * every bill, whatever the ledger in use) and, better than the phone, its faint years. Weeks are never faint.
 */
export function hasBills(w, period) {
  let months = seen.get(w)
  if (!months) {
    months = new Set(w.billsInUse.map(b => monthOf(billDay(b), w.rules)))
    seen.set(w, months)
  }
  if (period.kind === 'month') return months.has(period.ym)
  if (period.kind === 'year') {
    for (let m = 1; m <= 12; m++) if (months.has(period.year * 12 + m - 1)) return true
    return false
  }
  // A financial year (tax-subs) goes by the calendar: any bill on its days.
  if (period.kind === 'fy') {
    const r = periodRange(period, w.rules)
    return w.billsInUse.some(b => billDay(b) >= r.start && billDay(b) <= r.end)
  }
  return true
}

/** The period of [period]'s kind holding [today]: what T jumps back to. */
export const periodHolding = (period, today, rules) => periodOf(period.kind === 'custom' ? 'month' : period.kind, today, rules)

// ---- the Calendar ---------------------------------------------------------------------------------

/**
 * Weeks of [range] as seven-slot rows from [firstDay] (1 Monday ... 7 Sunday), nulls before the
 * first day and after the last (Pickers.kt's rangeCells).
 */
export function rangeWeeks(range, firstDay) {
  const lead = (weekday(range.start) - firstDay + 7) % 7
  const cells = Array.from({ length: lead }, () => null)
  for (let d = range.start; d <= range.end; d++) cells.push(d)
  const weeks = []
  for (let i = 0; i < cells.length; i += 7) {
    const week = cells.slice(i, i + 7)
    while (week.length < 7) week.push(null)
    weeks.push(week)
  }
  return weeks
}

/**
 * The Calendar's page for accounting month [ym] (CalendarPage): its weeks, each day's bills with
 * their totals, and the month's Expenses, Income and Balance. The Balance is the month's alone, never
 * carried; the bills are those Home counts for [ledgerId].
 */
export function calendarPage(w, ym, ledgerId, today) {
  const range = monthRange(ym, w.rules)
  const counted = countedIn(w, ledgerId, today)
  const month = counted.filter(b => inRange(billDay(b), range))
  const t = totals(month)
  const days = new Map()
  for (const [day, bills] of byDay(month)) days.set(day, { bills, ...totals(bills) })
  return {
    range,
    weeks: rangeWeeks(range, w.rules.firstDayOfWeek),
    days,
    expense: t.expense,
    income: t.income,
    balance: t.income - t.expense,
    count: month.length
  }
}

/** The bills of one [day] as the Calendar shows them under its grid, whatever month is on show. */
export const dayBills = (w, day, ledgerId, today) => countedIn(w, ledgerId, today).filter(b => billDay(b) === day)

/**
 * The day picked after turning [steps] months from [ym] with [day] picked: as far into the new month
 * as [day] was into its own, or its last day.
 */
export function turnMonth(ym, day, steps, rules) {
  const from = monthRange(ym, rules)
  const to = monthRange(ym + steps, rules)
  const into = Math.max(0, Math.min(day - from.start, to.end - to.start))
  return { ym: ym + steps, day: to.start + into }
}

/** The day [by] days from [day], with the month that holds it. */
export const moveDay = (day, by, rules) => ({ ym: monthOf(day + by, rules), day: day + by })

/**
 * Whether the cell for [day] names its month too: on a page running across two calendar months
 * (from a 25th, say), its first day and the 1st; on a plain month, never.
 */
export function namesMonth(day, range) {
  if (!spansMonths(range)) return false
  return day === range.start || calendarMonth(day) !== calendarMonth(day - 1)
}

/** Whether [range] is other than one whole calendar month, so its dates are worth naming. */
export function spansMonths(range) {
  return calendarMonth(range.start) !== calendarMonth(range.end) || calendarMonth(range.start - 1) === calendarMonth(range.start) || calendarMonth(range.end + 1) === calendarMonth(range.end)
}

/** '', ' long' or ' longer': how much [texts], figures side by side, must shrink to stay on one line. */
export function fitClass(texts) {
  const n = Math.max(...texts.map(t => String(t).length))
  return n > 12 ? ' longer' : n > 8 ? ' long' : ''
}

export { yearOf }
