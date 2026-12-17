// The budget, savings plans with their deposits, and recurring rules, as the phone's Repository and
// pages save them (ui/Planning.kt, data/Repository.kt). See lib/edits.js for how a handler works.

import { addBill } from '../bills.js'
import { addProblems, EditProblem, insert, registerEdit, remove, rowOf, rows, safeCents } from '../edits.js'
import { browserMillis } from '../periods.js'
import { firstOpenStep, MAX_EVERY, MAX_REPETITIONS, MAX_TIMES, nowAt, pastDates, recurringProblem } from '../planning.js'
import { repeatProblem, ruleBillFields, ruleTags, SAVINGS_TYPES } from '../schedule.js'
import { TRANSFER } from '../wallet.js'

addProblems({
  'plan.fields': 'Please enter a name and an amount',
  'plan.paying': 'Choose the account it comes out of',
  'rule.amount': 'Please enter amount',
  'rule.category': 'Please select a category',
  'rule.repeat': "That repeat can't be saved",
  'budget.amount': 'Please enter the amount'
})

const isId = v => v === null || (Number.isSafeInteger(v) && v > 0)

// ---- the budget (BudgetScreen) ------------------------------------------------------------------

/**
 * {kind: 'budget.save', categoryId, amountCents}: the month's budget (categoryId null) or a category's,
 * one per category (Budget's unique categoryId): the row there is changed, else one is made.
 */
registerEdit('budget.save', (doc, edit) => {
  const categoryId = edit.categoryId ?? null
  const cents = safeCents(edit.amountCents)
  if (cents < 0) throw new EditProblem('budget.amount')
  if (categoryId !== null && !rows(doc, 'categories').some(c => c.id === categoryId)) throw new EditProblem('gone')
  const row = rows(doc, 'budgets').find(b => (b.categoryId ?? null) === categoryId)
  if (row) {
    row.amountCents = cents
    return row.id
  }
  return insert(doc, 'budgets', { categoryId, amountCents: cents })
})

/** {kind: 'budget.delete', categoryId}: a category's budget (or the month's, for null) taken off. */
registerEdit('budget.delete', (doc, edit) => {
  const categoryId = edit.categoryId ?? null
  const budgets = rows(doc, 'budgets')
  const at = budgets.findIndex(b => (b.categoryId ?? null) === categoryId)
  if (at < 0) throw new EditProblem('gone')
  const [row] = budgets.splice(at, 1)
  return row.id
})

// ---- savings plans (SavingsEditScreen, SavingsDetailScreen, Repository.deletePlan) ------------------

/**
 * {kind: 'plan.save', id?, plan: {type, name, icon, targetCents, startCents, currency, startEpochDay,
 * repeatKind, repeatValue, repetitions, accountId, fromAccountId, note}}: a plan made, as the phone's
 * editor saves one, or changed. Once a plan has deposits its currency and receive account stay as they
 * are: the deposits are counted in them, so changing either would move money already saved.
 */
registerEdit('plan.save', (doc, edit) => {
  const p = edit.plan
  const name = String(p.name ?? '').trim()
  if (!name || !(p.startCents > 0) || !(p.targetCents > 0)) throw new EditProblem('plan.fields')
  safeCents(p.startCents)
  safeCents(p.targetCents)
  if (!SAVINGS_TYPES.includes(p.type) || typeof p.currency !== 'string' || !p.currency) throw new EditProblem('plan.fields')
  if (repeatProblem(p.repeatKind, p.repeatValue) !== null || !Number.isInteger(p.startEpochDay) || !Number.isFinite(p.repetitions)) throw new EditProblem('rule.repeat')
  const accountId = p.accountId ?? null
  const fromAccountId = p.fromAccountId ?? null
  if (!isId(accountId) || !isId(fromAccountId)) throw new EditProblem('accounts')
  if (fromAccountId !== null && fromAccountId === accountId) throw new EditProblem('same')
  const known = new Set(rows(doc, 'accounts').map(a => a.id))
  const fields = {
    type: p.type,
    name,
    icon: String(p.icon || '🐷'),
    targetCents: p.targetCents,
    startCents: p.startCents,
    currency: p.currency,
    startEpochDay: p.startEpochDay,
    repeatKind: p.repeatKind,
    repeatValue: p.repeatValue,
    repetitions: Math.min(Math.max(Math.trunc(p.repetitions), 1), MAX_REPETITIONS),
    accountId,
    note: String(p.note ?? '').trim(),
    fromAccountId
  }
  const plan = edit.id === undefined || edit.id === null ? null : rowOf(rows(doc, 'plans'), edit.id)
  if (plan && rows(doc, 'deposits').some(d => d.planId === plan.id)) {
    fields.currency = plan.currency
    fields.accountId = plan.accountId ?? null
    if (fields.fromAccountId !== null && fields.fromAccountId === fields.accountId) throw new EditProblem('same')
  }
  // An account deleted since the editor opened: one it already had may stay, as the phone keeps it.
  const unknown = (id, had) => id !== null && id !== had && !known.has(id)
  if (unknown(fields.accountId, plan?.accountId ?? null) || unknown(fields.fromAccountId, plan?.fromAccountId ?? null)) throw new EditProblem('accounts')
  if (!plan) return insert(doc, 'plans', fields)
  Object.assign(plan, fields)
  return plan.id
})

/**
 * {kind: 'plan.payFrom', id, fromAccountId}: the account later deposits come out of. Each deposit
 * keeps the one it came out of, so none made before moves. Never the receive account itself.
 */
registerEdit('plan.payFrom', (doc, edit) => {
  const plan = rowOf(rows(doc, 'plans'), edit.id)
  const from = edit.fromAccountId ?? null
  if (from === null || !rows(doc, 'accounts').some(a => a.id === from)) throw new EditProblem('accounts')
  if (from === (plan.accountId ?? null)) throw new EditProblem('same')
  plan.fromAccountId = from
  return plan.id
})

/** {kind: 'plan.delete', id}: the plan and every deposit made into it (Repository.deletePlan). */
registerEdit('plan.delete', (doc, edit) => {
  rowOf(rows(doc, 'plans'), edit.id)
  doc.deposits = rows(doc, 'deposits').filter(d => d.planId !== edit.id)
  remove(doc, 'plans', edit.id)
  return edit.id
})

/**
 * {kind: 'deposit.add', planId, amountCents, atMillis}: a deposit out of the plan's paying account as
 * it is now (SavingsPlan.deposit). One into an account with nothing to come out of is refused: the
 * page asks for that account first.
 */
registerEdit('deposit.add', (doc, edit, ctx) => {
  const plan = rowOf(rows(doc, 'plans'), edit.planId)
  const cents = safeCents(edit.amountCents)
  if (!(cents > 0)) throw new EditProblem('amount')
  if ((plan.accountId ?? null) !== null && (plan.fromAccountId ?? null) === null) throw new EditProblem('plan.paying')
  return insert(doc, 'deposits', { planId: plan.id, amountCents: cents, atMillis: edit.atMillis ?? ctx.now, fromAccountId: plan.fromAccountId ?? null })
})

/** {kind: 'deposit.delete', id}: one deposit taken back; what it moved goes back to the accounts. */
registerEdit('deposit.delete', (doc, edit) => {
  rowOf(rows(doc, 'deposits'), edit.id)
  remove(doc, 'deposits', edit.id)
  return edit.id
})

/** {kind: 'deposit.restore', row}: Undo after a delete: the deposit as it was, under its own id. */
registerEdit('deposit.restore', (doc, edit) => {
  const deposits = rows(doc, 'deposits')
  if (deposits.some(d => d.id === edit.row.id)) throw new EditProblem('taken')
  rowOf(rows(doc, 'plans'), edit.row.planId)
  deposits.push({ ...edit.row })
  deposits.sort((a, b) => a.id - b.id)
  return edit.row.id
})

// ---- recurring rules (RecurringEditScreen, RecurringDetailScreen, Repository.recordDates) ---------

/**
 * {kind: 'recurring.save', id?, rule: {ledgerId, type, categoryId, accountId, toAccountId, amountCents,
 * currency, note, startEpochDay, repeatKind, repeatValue, every, minuteOfDay, times, inBudget, tagIds},
 * answer, at}: a rule made or changed, as the phone's editor saves it. [at] is the moment Save was
 * pressed, so a second try on a newer copy looks at the same dates.
 *
 * When the rule has passed dates no bill of its own covers, [answer] is what the owner chose when
 * asked: 'add' records the dates with no bill in the records, 'link' records nothing; either way the
 * bills already there for those dates are linked to it, and it counts on from now. With no answer
 * (nothing was asked), it counts on from where it got to and the phone records what is due: the
 * laptop never records due bills by itself, so the two never record the same step.
 */
registerEdit('recurring.save', (doc, edit, ctx) => {
  const r = edit.rule
  const transfer = r.type === TRANSFER
  const accounts = new Set(rows(doc, 'accounts').map(a => a.id))
  const accountId = r.accountId ?? null
  const toAccountId = transfer ? r.toAccountId ?? null : null
  const gone = [accountId, toAccountId].some(id => id !== null && !accounts.has(id))
  const problem = recurringProblem({ transfer, cents: r.amountCents, categoryId: r.categoryId, accountId, toAccountId, accountGone: gone })
  if (problem === 'Please enter amount') throw new EditProblem('rule.amount')
  if (problem === 'Please select a category') throw new EditProblem('rule.category')
  if (problem === 'Choose two different accounts') throw new EditProblem('same')
  if (problem) throw new EditProblem('accounts')
  safeCents(r.amountCents)
  const ledger = rows(doc, 'ledgers').find(l => l.id === r.ledgerId)
  if (!ledger) throw new EditProblem('ledger')
  const list = rows(doc, 'recurring')
  const before = edit.id === undefined || edit.id === null ? null : rowOf(list, edit.id)
  // A rule stays in an archived ledger, where it records nothing, but none is made or moved into one.
  if (ledger.archived === true && before?.ledgerId !== r.ledgerId) throw new EditProblem('ledger')
  // A category deleted since may stay on the rule that has it, as the phone keeps it; never a new one.
  const kept = before !== null && before.categoryId === r.categoryId
  if (!transfer && !kept && !rows(doc, 'categories').some(c => c.id === r.categoryId)) throw new EditProblem('rule.category')
  const every = r.every ?? 1
  if (repeatProblem(r.repeatKind, r.repeatValue) !== null || !Number.isInteger(every) || every < 1 || every > MAX_EVERY) throw new EditProblem('rule.repeat')
  if (r.repeatKind === 'EVERY_N_DAYS' && !(r.repeatValue >= 1 && r.repeatValue <= MAX_EVERY)) throw new EditProblem('rule.repeat')
  if (!(Number.isInteger(r.minuteOfDay) && r.minuteOfDay >= 0 && r.minuteOfDay < 1440) || !Number.isInteger(r.startEpochDay) || !Number.isFinite(r.times)) throw new EditProblem('rule.repeat')

  // The rule as it will be, keys this page doesn't know kept.
  const row = {
    ...(before ?? {}),
    ledgerId: r.ledgerId,
    type: r.type,
    categoryId: transfer ? null : r.categoryId,
    accountId,
    toAccountId,
    amountCents: r.amountCents,
    currency: r.currency,
    note: String(r.note ?? '').trim(),
    startEpochDay: r.startEpochDay,
    repeatKind: r.repeatKind,
    repeatValue: r.repeatValue,
    minuteOfDay: r.minuteOfDay,
    times: Math.min(Math.max(Math.trunc(r.times), 0), MAX_TIMES),
    generated: before?.generated ?? 0,
    every,
    inBudget: r.inBudget !== false,
    tagIds: String(r.tagIds ?? '')
  }
  const past = edit.answer ? pastDates(ctx.wallet(), { ...row, id: before?.id ?? null }, before, nowAt(edit.at ?? ctx.now)) : null
  row.generated = past ? past.count : firstOpenStep(before, row)

  let id
  if (before) {
    Object.assign(before, row)
    id = before.id
  } else {
    id = insert(doc, 'recurring', row)
  }
  if (past) {
    // Bills already in the records for its dates are its own from now on, never recorded again.
    const linked = new Set([...past.recorded.values()].map(b => b.id))
    for (const bill of rows(doc, 'bills')) if (linked.has(bill.id)) bill.recurringId = id
    if (edit.answer === 'add') {
      // Repository.recordDates: each date at the rule's time, valued at today's rate, with its tags.
      const saved = rowOf(list, id)
      const wallet = ctx.wallet()
      for (const day of past.missing) {
        addBill(doc, wallet, ruleBillFields(saved, wallet, browserMillis(day, saved.minuteOfDay)), ruleTags(saved), { check: false })
      }
    }
  }
  return id
})

/**
 * {kind: 'recurring.delete', id}: the rule only. Bills it already recorded stay; one left behind by a
 * deleted rule is free again for another rule to take.
 */
registerEdit('recurring.delete', (doc, edit) => {
  rowOf(rows(doc, 'recurring'), edit.id)
  remove(doc, 'recurring', edit.id)
  return edit.id
})
