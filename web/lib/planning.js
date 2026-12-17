// The Budget, Savings Plan and Recurring Transactions pages' own reckoning, as the phone's pages do
// it (ui/Planning.kt, data/Entities.kt, domain/Schedule.kt): the budget's rows and Rollover's first
// month, a plan's figures, schedule and progress, a recurring rule's card, what stops one being saved,
// and the question a rule with passed dates asks. Pure: the views and lib/edits/planning.js use it.

import { centsText, parseMoney, wholeUnits } from './money.js'
import { browserOffset, localDay, localMinutes, monthNumber, monthOf, weekday, yearOf, ymd } from './periods.js'
import { datesOf, existingBills, fixedDeposit, incrementDeposit, incrementTarget, occurrence, remainingOf, repeatOf, shortLabel } from './schedule.js'
import { billCount, billDay, EXPENSE, TRANSFER } from './wallet.js'

export { fixedDeposit, incrementDeposit, incrementTarget }

// ---- amounts as the owner types them ------------------------------------------------------------

/** An amount typed in [code], read the way the owner's number format writes one (Theme.kt's parse). */
export const parseAmount = (wallet, text, code = wallet.base) => parseMoney(text, wallet.format.decimal, wholeUnits(code))

/**
 * [cents] as a field starts with it (Calculator.format): "1234.5", with the owner's decimal mark, so
 * it reads back as it was. Nothing for no amount.
 */
export function amountText(wallet, cents) {
  if (cents === null || cents === undefined) return ''
  const text = centsText(cents)
  return wallet.format.decimal === '.' ? text : text.replace('.', wallet.format.decimal)
}

// ---- the budget (BudgetScreen) ------------------------------------------------------------------

/** "2026-12", as YearMonth.toString writes a month: how rolloverFrom is kept. */
export const monthKey = ym => `${String(yearOf(ym)).padStart(4, '0')}-${String(monthNumber(ym)).padStart(2, '0')}`

/**
 * The month Rollover starts from when it is switched on: the accounting month today is in, whatever
 * month the page shows (`rules.monthOf(today).toString()`).
 */
export const rolloverStart = (wallet, today) => monthKey(monthOf(today, wallet.rules))

/** The overall budget's row (categoryId null), or null. */
export const overallBudget = wallet => wallet.budgets.find(b => (b.categoryId ?? null) === null) ?? null

/**
 * The Budget page for month [ym]: the overall status (the budget with what rolled over, or a zero
 * budget's figures when none is set, as the phone shows them), and each category budget against its
 * month, in the order they were made.
 */
export function budgetPage(wallet, ym, today) {
  const status = wallet.overall(ym, today) ?? wallet.budget(ym, today, 0)
  const categories = wallet.budgets
    .filter(b => (b.categoryId ?? null) !== null)
    .sort((a, b) => a.id - b.id)
    .map(budget => ({ budget, category: wallet.categoryById.get(budget.categoryId) ?? null, status: wallet.budget(ym, today, budget.amountCents, budget.categoryId) }))
  return { status, set: overallBudget(wallet)?.amountCents ?? 0, categories }
}

/** The categories a new category budget may be for: expense, top-level, in use, none budgeted yet. */
export function budgetChoices(wallet) {
  const taken = new Set(wallet.budgets.map(b => b.categoryId ?? null).filter(id => id !== null))
  return wallet.categories.filter(c => c.type === EXPENSE && (c.parentId ?? null) === null && c.active && !taken.has(c.id))
}

// ---- savings plans (SavingsScreen, SavingsEditScreen, SavingsDetailScreen) ------------------------

/** The periods a plan's editor offers, in the phone's order. */
export const PLAN_KINDS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
export const MAX_REPETITIONS = 520

/** A plan's repeat from its period and start: weekly on the start's weekday, monthly on its day. */
export function planRepeat(kind, start) {
  const value = kind === 'WEEKLY' ? weekday(start) : kind === 'MONTHLY' ? ymd(start).d : 1
  return { kind, value, every: 1 }
}

/** A plan's repeat as stored: SavingsPlan.rule takes no step but one. */
export const planRule = plan => ({ kind: plan.repeatKind ?? 'MONTHLY', value: plan.repeatValue ?? 1, every: 1 })

/**
 * What the editor shows for [draft] ({type, cents, kind, start, repetitions}): the target saved, the
 * amount each deposit is, and the last date.
 */
export function planFigures({ type, cents, kind, start, repetitions }) {
  const rule = planRepeat(kind, start)
  return {
    target: type === 'INCREMENT' ? incrementTarget(cents, repetitions) : cents,
    perDeposit: type === 'FIXED' ? fixedDeposit(cents, repetitions) : type === 'INCREMENT' ? cents : null,
    end: repetitions > 0 ? occurrence(rule, start, repetitions - 1) : start,
    rule
  }
}

/** The deposit due at step [index] of a Fixed or Increment plan (amountAt). */
export const amountAt = (plan, index) => (plan.type === 'INCREMENT' ? incrementDeposit(plan.startCents ?? 0, index) : fixedDeposit(plan.targetCents, plan.repetitions ?? 12))

/** A plan's deposits, newest first, as the phone's list has them (ORDER BY atMillis DESC). */
export const depositsOf = (wallet, planId) => wallet.deposits.filter(d => d.planId === planId).sort((a, b) => b.atMillis - a.atMillis || b.id - a.id)

/** Saved against the target: the ring's share (whole percent, at most 100), Saved and Left. */
export function planProgress(wallet, plan) {
  const saved = wallet.deposits.filter(d => d.planId === plan.id).reduce((s, d) => s + d.amountCents, 0)
  const fraction = plan.targetCents > 0 ? saved / plan.targetCents : 0
  return { saved, target: plan.targetCents, left: Math.max(plan.targetCents - saved, 0), fraction, percent: Math.min(Math.trunc(fraction * 100), 100) }
}

/**
 * A Fixed or Increment plan's schedule: each step's date and deposit, ticked as deposits are made
 * (the first n steps for n deposits, as the phone ticks them). [next] is the step a deposit makes.
 */
export function planSchedule(wallet, plan) {
  const done = wallet.deposits.filter(d => d.planId === plan.id).length
  const rule = planRule(plan)
  const n = plan.repetitions ?? 12
  return Array.from({ length: Math.max(n, 0) }, (_, index) => ({ index, day: occurrence(rule, plan.startEpochDay, index), cents: amountAt(plan, index), done: index < done, next: index === done }))
}

/** The next scheduled deposit, or null when every step has been made or the plan is Flexible. */
export function nextDeposit(wallet, plan) {
  if (plan.type === 'FLEXIBLE') return null
  const done = wallet.deposits.filter(d => d.planId === plan.id).length
  return done < (plan.repetitions ?? 12) ? amountAt(plan, done) : null
}

/** A deposit into an account has to come out of another, or it makes that money from nothing. */
export const needsPayingAccount = plan => (plan.accountId ?? null) !== null && (plan.fromAccountId ?? null) === null

/** The accounts a deposit may come out of: open ones, never the receive account itself. */
export const payingChoices = (wallet, plan) => wallet.accounts.filter(a => !a.archived && a.id !== (plan.accountId ?? null))

// ---- recurring rules (RecurringCard, RecurringEditScreen) -----------------------------------------

/** An account's name as a rule's card reads it: none, its name, or Deleted (Snapshot.accountName). */
export function accountName(wallet, id) {
  if (id === null || id === undefined) return null
  return wallet.accountOrPerson(id)?.name?.trim() ?? 'Deleted'
}

/** [count] of the rule's bills as one figure: an expense with its minus, income and transfers without. */
export function ruleTotal(wallet, row, count) {
  const sign = row.type === EXPENSE ? -1 : 1
  const cents = row.amountCents * count * sign
  return row.type === TRANSFER ? wallet.money(cents, row.currency) : wallet.signed(cents, row.currency).replace(/^\+/, '')
}

/**
 * A rule's card (RecurringCard): its title, note, icon, the amount per period, and the lines under it.
 * [next] is the next step's day, or null once every one is recorded.
 */
export function ruleCard(wallet, row) {
  const transfer = row.type === TRANSFER
  const remaining = remainingOf(row)
  const generated = row.generated ?? 0
  const rule = repeatOf(row)
  return {
    title: transfer ? `${accountName(wallet, row.accountId) ?? '?'} » ${accountName(wallet, row.toAccountId) ?? '?'}` : wallet.categoryLabel(row.categoryId ?? null),
    note: row.note ?? '',
    icon: transfer ? '🪙' : wallet.categoryById.get(row.categoryId)?.icon ?? '⭐',
    perPeriod: `${ruleTotal(wallet, row, 1)}/${shortLabel(rule)}`,
    recorded: `${billCount(generated)}, ${ruleTotal(wallet, row, generated)}`,
    remaining: remaining === null ? 'No end date' : `${billCount(remaining)}, ${ruleTotal(wallet, row, remaining)}`,
    account: accountName(wallet, row.accountId) ?? 'None',
    accountGone: goneFrom(wallet, row),
    next: remaining === 0 ? null : occurrence(rule, row.startEpochDay, generated)
  }
}

const goneFrom = (wallet, row) =>
  ((row.accountId ?? null) !== null && !wallet.accountById.has(row.accountId)) || ((row.toAccountId ?? null) !== null && !wallet.accountById.has(row.toAccountId))

/**
 * Why a rule can't be saved as entered, or null (recurringProblem): a transfer needs two different
 * accounts, and one naming a deleted account would record its past dates there.
 */
export function recurringProblem({ transfer, cents, categoryId, accountId, toAccountId, accountGone = false }) {
  if (!(cents > 0)) return 'Please enter amount'
  if (!transfer && (categoryId ?? null) === null) return 'Please select a category'
  if (transfer && ((accountId ?? null) === null || (toAccountId ?? null) === null)) return 'Please select an account'
  if (accountGone) return 'Please select an account'
  if (transfer && accountId === toAccountId) return 'Choose two different accounts'
  return null
}

/** The moment [atMillis] on this laptop's clock, as a rule's dates are compared with it. */
export const nowAt = atMillis => {
  const offset = browserOffset(atMillis)
  return { day: localDay(atMillis, offset), minutes: localMinutes(atMillis, offset) }
}

/** How many of a rule's dates fall at or before [now] ({day, minutes}) (pastCount). */
export function pastCount(row, now, limit = 100_000) {
  const rule = repeatOf(row)
  const times = row.times ?? 12
  const minutes = row.minuteOfDay ?? 480
  let count = 0
  while ((times === 0 || count < times) && count < limit) {
    const day = occurrence(rule, row.startEpochDay, count)
    if (day > now.day || (day === now.day && minutes > now.minutes)) break
    count++
  }
  return count
}

/**
 * The step a rule is looked at from as it is saved (firstOpenStep): one whose dates moved, or a new
 * one, from the start; otherwise from where it got to.
 */
export function firstOpenStep(before, row) {
  if (!before) return 0
  const a = repeatOf(before)
  const b = repeatOf(row)
  const moved = before.startEpochDay !== row.startEpochDay || a.kind !== b.kind || a.value !== b.value || a.every !== b.every
  return moved ? 0 : before.generated ?? 0
}

/**
 * What saving [row] does with the dates it has already passed, as the phone's editor asks: null when
 * none are open, else {first, count, dates, recorded (Map day -> bill already in the records), missing
 * (days without one)}. [before] is the rule as stored, null for a new one; [wallet] the wallet it is
 * saved into. A rule in an archived ledger has none.
 */
export function pastDates(wallet, row, before, now) {
  // An archived ledger's rule records nothing (docs/archived.md): it is saved from where it got to.
  if (!wallet.ledgerInUse(row.ledgerId)) return null
  const first = firstOpenStep(before, row)
  const count = pastCount(row, now)
  if (count <= first) return null
  const dates = datesOf(row, first, count)
  const others = new Set(wallet.recurring.map(r => r.id).filter(id => id !== (before?.id ?? row.id ?? null)))
  const recorded = existingBills(row, wallet.bills, dates, others, billDay)
  return { first, count, dates, recorded, missing: dates.filter(d => !recorded.has(d)) }
}

/**
 * The question for [past] as the phone words it: {title, text, confirm, dismiss}. [confirm] answers
 * 'add' (record what has no bill) or 'link' (every date has one); [dismiss], where there is one,
 * answers 'link' too: link what is there, record nothing. Closing it saves nothing.
 */
export function pastQuestion(past) {
  const n = past.dates.length
  const title = n === 1 ? '1 past date' : `${n} past dates`
  if (!past.missing.length) {
    return {
      title,
      text: n === 1 ? 'That bill is already in your records, so it will be linked to this rule. Nothing new is added.'
        : `All ${n} bills are already in your records, so they will be linked to this rule. Nothing new is added.`,
      confirm: 'Link',
      answer: 'link',
      dismiss: null
    }
  }
  if (!past.recorded.size) {
    return {
      title,
      text: `This starts in the past. Record ${n === 1 ? 'that bill' : `those ${n} bills`} now? Choose Skip if they are already in your records, so nothing is counted twice.`,
      confirm: 'Record',
      answer: 'add',
      dismiss: 'Skip'
    }
  }
  const r = past.recorded.size
  const m = past.missing.length
  return {
    title: `${n} past dates`,
    text: `${r} of these ${r === 1 ? 'is' : 'are'} already in your records, so ${r === 1 ? 'it' : 'they'} will be linked to this rule. Add ${m === 1 ? 'the other one' : `the other ${m}`} too?`,
    confirm: `Add ${m}`,
    answer: 'add',
    dismiss: 'Link only'
  }
}

/** The tag ids as a rule keeps them: "1,3". */
export const tagText = ids => [...new Set(ids)].sort((a, b) => a - b).join(',')

/** Repeat times as the row reads it: Forever, or "12 Times". */
export const timesLabel = times => (times === 0 ? 'Forever' : `${times} Times`)

export const MAX_TIMES = 9999
export const MAX_EVERY = 365
