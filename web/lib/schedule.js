// Repeats, recurring rules and savings plans' arithmetic, as the phone has them (domain/Schedule.kt,
// data/Entities.kt's Recurring and SavingsPlan, data/Upcoming.kt). Days are epoch days and times
// minutes into the day, as in lib/periods.js.

import { dayOf, monthLength, monthNumber, monthOfYear, weekday, yearOf, ymd, WEEKDAY_NAMES } from './periods.js'
import { convert } from './money.js'
import { ALL_LEDGERS, EXPENSE, INCOME, TRANSFER } from './wallet.js'

export const REPEAT_KINDS = ['DAILY', 'WEEKLY', 'EVERY_N_DAYS', 'MONTHLY', 'YEARLY']
export const REPEAT_LABELS = { DAILY: 'Daily', WEEKLY: 'Weekly', EVERY_N_DAYS: 'Every N Days', MONTHLY: 'Monthly', YEARLY: 'Yearly' }
export const REPEAT_UNITS = ['DAYS', 'WEEKS', 'MONTHS', 'YEARS']
export const UNIT_LABELS = { DAYS: 'Days', WEEKS: 'Weeks', MONTHS: 'Months', YEARS: 'Years' }
export const SAVINGS_TYPES = ['FIXED', 'INCREMENT', 'FLEXIBLE']
export const SAVINGS_LABELS = { FIXED: 'Fixed', INCREMENT: 'Increment', FLEXIBLE: 'Flexible' }

const CALENDAR = { start: dayOf(1, 1, 1), end: dayOf(9999, 12, 31) }

/** A repeat: {kind, value, every}. [value] is the weekday (1-7) for WEEKLY, the day count for EVERY_N_DAYS, the day of month for MONTHLY. */
export const repeatOf = row => ({ kind: row.repeatKind ?? 'MONTHLY', value: row.repeatValue ?? 1, every: row.every ?? 1 })

/** Why a repeat can't be worked out, or null (Entities.kt's repeatProblem). */
export function repeatProblem(kind, value) {
  if (!REPEAT_KINDS.includes(kind)) return `repeats "${kind}", which this app doesn't know`
  if (kind === 'MONTHLY' && value < 1) return `repeats monthly on day ${value}`
  if (kind === 'WEEKLY' && !(value >= 1 && value <= 7)) return `repeats weekly on weekday ${value}, not 1 to 7`
  return null
}

function plusYears(day, years) {
  const { y, m, d } = ymd(day)
  const ym = monthOfYear(y + years, m)
  return dayOf(y + years, m, Math.min(d, monthLength(ym)))
}

/** The [index]th date of [rule] counting from zero at [start] (RepeatRule.occurrence). */
export function occurrence(rule, start, index) {
  const step = Math.max(rule.every ?? 1, 1)
  switch (rule.kind) {
    case 'DAILY':
      return start + index * step
    case 'WEEKLY': {
      const first = start + ((rule.value - weekday(start) + 7) % 7)
      return first + 7 * index * step
    }
    case 'EVERY_N_DAYS':
      return start + index * Math.max(rule.value, 1)
    case 'MONTHLY': {
      const { y, m, d } = ymd(start)
      const base = monthOfYear(y, m)
      const firstMonth = rule.value < d ? base + 1 : base
      const month = firstMonth + index * step
      return dayOf(yearOf(month), monthNumber(month), Math.min(rule.value, monthLength(month)))
    }
    case 'YEARLY':
      return plusYears(start, index * step)
    default:
      throw new Error(`unknown repeat ${rule.kind}`)
  }
}

export const occurrences = (rule, start, count) => Array.from({ length: count }, (_, i) => occurrence(rule, start, i))

/** How a rule reads on the "Every N" wheel: its count and unit. */
export const wheelCount = rule => (rule.kind === 'EVERY_N_DAYS' ? rule.value : rule.every ?? 1)
export function wheelUnit(rule) {
  if (rule.kind === 'DAILY' || rule.kind === 'EVERY_N_DAYS') return 'DAYS'
  if (rule.kind === 'WEEKLY') return 'WEEKS'
  if (rule.kind === 'MONTHLY') return 'MONTHS'
  return 'YEARS'
}

/** "Monthly", "Every 2 Weeks", "Every 3 Days". */
export function shortLabel(rule) {
  if (rule.kind === 'EVERY_N_DAYS') return `Every ${rule.value} Days`
  if ((rule.every ?? 1) > 1) return `Every ${rule.every} ${UNIT_LABELS[wheelUnit(rule)]}`
  return REPEAT_LABELS[rule.kind] ?? rule.kind
}

/** "Weekly Mon", "Every 2 Weeks on Tue", "Monthly on day 15". */
export function longLabel(rule) {
  if (rule.kind === 'WEEKLY') {
    const day = WEEKDAY_NAMES[rule.value - 1] ?? '?'
    return (rule.every ?? 1) > 1 ? `${shortLabel(rule)} on ${day}` : `Weekly ${day}`
  }
  if (rule.kind === 'MONTHLY') return `${(rule.every ?? 1) > 1 ? shortLabel(rule) : 'Monthly'} on day ${rule.value}`
  return shortLabel(rule)
}

/** The rule for "Every [count] [unit]", taking its weekday or day of month from [start]. */
export function ofWheel(count, unit, start) {
  if (unit === 'DAYS') return count === 1 ? { kind: 'DAILY', value: 1, every: 1 } : { kind: 'EVERY_N_DAYS', value: count, every: 1 }
  if (unit === 'WEEKS') return { kind: 'WEEKLY', value: weekday(start), every: count }
  if (unit === 'MONTHS') return { kind: 'MONTHLY', value: ymd(start).d, every: count }
  return { kind: 'YEARLY', value: 1, every: count }
}

// ---- recurring rules --------------------------------------------------------------------------

/** What in a rule this app couldn't work out, or null (Recurring.problem). */
export function ruleProblem(row) {
  const r = repeatProblem(row.repeatKind ?? 'MONTHLY', row.repeatValue ?? 1)
  if (r) return `a recurring item ${r}`
  const minute = row.minuteOfDay ?? 480
  if (!(minute >= 0 && minute < 1440)) return `a recurring item is due at minute ${minute} of the day`
  if (!(row.startEpochDay >= CALENDAR.start && row.startEpochDay <= CALENDAR.end)) return 'a recurring item starts on no date the calendar has'
  return null
}

/** Bills still to come, or null for a rule that repeats forever. */
export const remainingOf = row => ((row.times ?? 12) === 0 ? null : Math.max((row.times ?? 12) - (row.generated ?? 0), 0))

/** The tag ids a rule gives its bills. */
export const ruleTags = row => String(row.tagIds ?? '').split(',').map(t => Number(t.trim())).filter(n => Number.isSafeInteger(n) && String(n) !== '' && n > 0)

/** Whether an account the rule names isn't among [accounts] (a Set of ids) any more. */
export const accountGone = (row, accounts) =>
  (row.accountId != null && !accounts.has(row.accountId)) || (row.toAccountId != null && !accounts.has(row.toAccountId))

const before = (a, b) => a.day < b.day || (a.day === b.day && a.minutes < b.minutes)

/**
 * When the steps due by [now] ({day, minutes}) and not yet recorded fall, as [{day, minutes}]. None
 * while its ledger or an account it names is gone (Recurring.due). [ledgers] are those rules record
 * into: the ledgers in use ([recordingRules]).
 */
export function due(row, now, ledgers, accounts) {
  if (!ledgers.has(row.ledgerId) || accountGone(row, accounts)) return []
  const rule = repeatOf(row)
  const times = row.times ?? 12
  const generated = row.generated ?? 0
  const minutes = row.minuteOfDay ?? 480
  const out = []
  while (times === 0 || generated + out.length < times) {
    const at = { day: occurrence(rule, row.startEpochDay, generated + out.length), minutes }
    if (before(now, at)) break
    out.push(at)
    if (out.length > 100_000) break
  }
  return out
}

/**
 * The rules that record bills: those of the ledgers in use. An archived ledger's rules record none
 * (docs/archived.md), here or when one is saved with dates gone by (lib/planning.js's pastDates).
 */
export const recordingRules = wallet => wallet.recurring.filter(r => wallet.ledgerInUse(r.ledgerId))

/** The dates of steps [from] up to, not including, [until]. */
export const datesOf = (row, from, until) => Array.from({ length: Math.max(until - from, 0) }, (_, i) => occurrence(repeatOf(row), row.startEpochDay, from + i))

/**
 * The bill already recorded for each of [dates], by date (Recurring.existingBills): it must match what
 * the rule would write, may sit a day off, and may be on another account unless a transfer. An exact
 * date wins and each bill counts once; a bill still belonging to one of [otherRules] (a Set) is taken.
 * [dayOf] gives a bill's day.
 */
export function existingBills(row, bills, dates, otherRules, billDay) {
  const free = bills.filter(b =>
    !otherRules.has(b.recurringId) && b.ledgerId === row.ledgerId && b.type === row.type &&
    (b.categoryId ?? null) === (row.categoryId ?? null) && (b.toAccountId ?? null) === (row.toAccountId ?? null) &&
    (row.type !== TRANSFER || (b.accountId ?? null) === (row.accountId ?? null)) &&
    b.amountCents === row.amountCents && b.currency === row.currency && (b.note ?? '') === (row.note ?? ''))
  const found = new Map()
  for (const offset of [0, -1, 1]) {
    for (const date of dates) {
      if (found.has(date)) continue
      const at = free.findIndex(b => billDay(b) === date + offset)
      if (at < 0) continue
      found.set(date, free[at])
      free.splice(at, 1)
    }
  }
  return found
}

/** The fields of the bill a rule records at [day] [minutes] (Recurring.billAt), for lib/bills.js's addBill. */
export function ruleBillFields(row, wallet, atMillis) {
  return {
    ledgerId: row.ledgerId,
    type: row.type,
    categoryId: row.categoryId ?? null,
    accountId: row.accountId ?? null,
    toAccountId: row.toAccountId ?? null,
    amountCents: row.amountCents,
    currency: row.currency,
    rate: row.currency === wallet.base ? 1 : wallet.rateByCode.get(row.currency) ?? 1,
    feeCents: 0,
    note: row.note ?? '',
    atMillis,
    inBudget: row.inBudget ?? true,
    recurringId: row.id
  }
}

// ---- Home's Upcoming --------------------------------------------------------------------------

const MAX_STEPS = 2000

/**
 * The bills recurring rules will record after [now] ({day, minutes}) up to the end of the [days]th
 * day from it, soonest first, in [ledgerId] (or every ledger in use), with their expense and income
 * totals in the base at today's rates (data/Upcoming.kt). Each is {rule, day, minutes, baseCents}.
 * An archived ledger's rules record nothing, so none of theirs come.
 */
export function upcoming(wallet, now, ledgerId, days = 7) {
  const last = now.day + days
  const ledgers = new Set(wallet.ledgersInUse.map(l => l.id))
  const accounts = new Set(wallet.accountById.keys())
  const found = []
  for (const row of wallet.recurring) {
    if (ledgerId !== ALL_LEDGERS && row.ledgerId !== ledgerId) continue
    if (!ledgers.has(row.ledgerId) || accountGone(row, accounts) || ruleProblem(row) !== null) continue
    const rule = repeatOf(row)
    const times = row.times ?? 12
    const minutes = row.minuteOfDay ?? 480
    for (let i = row.generated ?? 0, n = 0; (times === 0 || i < times) && n < MAX_STEPS; i++, n++) {
      const day = occurrence(rule, row.startEpochDay, i)
      if (day > last) break
      const at = { day, minutes }
      if (before(now, at)) found.push({ rule: row, day, minutes, baseCents: convert(row.amountCents, wallet.rate(row.currency)) })
    }
  }
  found.sort((a, b) => a.day - b.day || a.minutes - b.minutes || a.rule.id - b.rule.id)
  return {
    bills: found,
    expenseCents: found.filter(u => u.rule.type === EXPENSE).reduce((s, u) => s + u.baseCents, 0),
    incomeCents: found.filter(u => u.rule.type === INCOME).reduce((s, u) => s + u.baseCents, 0)
  }
}

/** What the budget card names an upcoming bill by: its note, else its category. */
export const upcomingName = (wallet, u) => String(u.rule.note ?? '').trim() || wallet.categoryLabel(u.rule.categoryId)

/** "today", "tomorrow" or "in 3 days". */
export function whenFrom(today, day) {
  const days = day - today
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`
}

// ---- savings plans ----------------------------------------------------------------------------

/** Evenly split, rounded up so the plan reaches the target. */
export const fixedDeposit = (targetCents, repetitions) => (repetitions <= 0 ? 0 : Math.ceil(targetCents / repetitions))

/** Deposits of start, 2 × start, 3 × start... total start × n(n+1)/2. */
export const incrementTarget = (startCents, repetitions) => (startCents * repetitions * (repetitions + 1)) / 2

export const incrementDeposit = (startCents, index) => startCents * (index + 1)

/** What in a plan this app couldn't work out, or null (SavingsPlan.problem). */
export function planProblem(row) {
  if (!SAVINGS_TYPES.includes(row.type ?? 'FIXED')) return `a savings plan is of the kind "${row.type}", which this app doesn't know`
  const r = repeatProblem(row.repeatKind ?? 'MONTHLY', row.repeatValue ?? 1)
  if (r) return `a savings plan ${r}`
  if (!(row.startEpochDay >= CALENDAR.start && row.startEpochDay <= CALENDAR.end)) return 'a savings plan starts on no date the calendar has'
  return null
}
