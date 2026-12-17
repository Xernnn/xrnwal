// The Budget, Savings Plan and Recurring Transactions pages' figures and edits, against the phone's
// rules (ui/Planning.kt, data/Entities.kt, data/Repository.kt, data/Snapshot.kt, domain/Schedule.kt).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit, PROBLEMS } from '../lib/doc.js'
import { EditProblem } from '../lib/edits.js'
import { convert } from '../lib/money.js'
import { browserMillis, dayOf, monthOf, monthOfYear, weekday } from '../lib/periods.js'
import {
  amountAt, amountText, budgetChoices, budgetPage, firstOpenStep, monthKey, needsPayingAccount, nextDeposit, parseAmount, pastCount, pastDates,
  pastQuestion, payingChoices, planFigures, planProgress, planSchedule, recurringProblem, rolloverStart, ruleCard, tagText
} from '../lib/planning.js'
import { due, occurrence } from '../lib/schedule.js'
import { billDay, Wallet } from '../lib/wallet.js'
import { isNewId, richDoc, sampleDoc } from './sample.mjs'

const today = dayOf(2026, 12, 17)
const noon = browserMillis(today, 12 * 60)
const now = { day: today, minutes: 12 * 60 }
const apply = (doc, edit) => applyEdit(doc, edit, noon)
const refused = code => e => e instanceof EditProblem && e.code === code
const wallet = doc => new Wallet(doc)
const withSettings = (doc, extra) => ({ ...doc, settings: JSON.stringify({ ...JSON.parse(doc.settings), ...extra }) })

// ---- the budget --------------------------------------------------------------------------------

test('the Budget page shows the month’s budget and each category’s, as the phone counts them', () => {
  const w = wallet(sampleDoc(today))
  const ym = monthOf(today, w.rules)
  const page = budgetPage(w, ym, today)
  assert.deepEqual(page.status, w.overall(ym, today))
  assert.equal(page.set, 200000)
  assert.equal(page.categories.length, 1)
  const food = page.categories[0]
  assert.equal(food.category.name, 'Food')
  // Food counts its subcategories (Coffee, Noodles) and only bills counted in the budget.
  const spent = w.bills.filter(b => b.type === 0 && b.inBudget && [1, 2, 6].includes(b.categoryId) && monthOf(billDay(b), w.rules) === ym).reduce((s, b) => s + Math.round(b.amountCents * b.rate), 0)
  assert.equal(food.status.spentCents, spent)
  assert.equal(food.status.remainingCents, 40000 - spent)
  assert.equal(food.status.remainingPercent, Math.trunc(((40000 - spent) * 100) / 40000))
})

test('with no monthly budget the page still shows its figures from nothing, and a removed category says so', () => {
  const doc = sampleDoc(today)
  doc.budgets = [{ id: 4, categoryId: 99, amountCents: 1000 }]
  const w = wallet(doc)
  const page = budgetPage(w, monthOf(today, w.rules), today)
  assert.equal(w.overall(monthOf(today, w.rules), today), null)
  assert.equal(page.status.budgetCents, 0)
  assert.equal(page.status.remainingPercent, 0)
  assert.equal(page.set, 0)
  assert.equal(page.categories[0].category, null)
})

test('a category budget can be added only for an expense category at the top, in use, without one', () => {
  const w = wallet(sampleDoc(today))
  // Food has one; Coffee and Noodles are subcategories; Old isn't in use; Salary is income.
  assert.deepEqual(budgetChoices(w).map(c => c.name), ['Trans', 'Rent', 'Gaming', 'Gift'])
})

test('saving a budget changes the one there, one per category; deleting takes it off', () => {
  const doc = sampleDoc(today)
  const overall = apply(doc, { kind: 'budget.save', categoryId: null, amountCents: 250000 })
  assert.equal(overall.id, 1)
  assert.deepEqual(overall.doc.budgets, [{ id: 1, categoryId: null, amountCents: 250000 }, { id: 2, categoryId: 1, amountCents: 40000 }])
  const added = apply(overall.doc, { kind: 'budget.save', categoryId: 3, amountCents: 8000 })
  assert.ok(isNewId(added.id))
  const again = apply(added.doc, { kind: 'budget.save', categoryId: 3, amountCents: 9000 })
  assert.equal(again.id, added.id)
  assert.equal(again.doc.budgets.filter(b => b.categoryId === 3).length, 1)
  assert.equal(again.doc.budgets.find(b => b.categoryId === 3).amountCents, 9000)
  const gone = apply(again.doc, { kind: 'budget.delete', categoryId: 3 })
  assert.equal(gone.doc.budgets.some(b => b.categoryId === 3), false)
  assert.throws(() => apply(gone.doc, { kind: 'budget.delete', categoryId: 3 }), refused('gone'))
  assert.throws(() => apply(doc, { kind: 'budget.save', categoryId: 77, amountCents: 100 }), refused('gone'))
  assert.throws(() => apply(doc, { kind: 'budget.save', categoryId: null, amountCents: -1 }), refused('budget.amount'))
  assert.throws(() => apply(doc, { kind: 'budget.save', categoryId: null, amountCents: 2 ** 60 }), refused('large'))
  // With no monthly budget, saving one makes it.
  const none = { ...doc, budgets: [] }
  const made = apply(none, { kind: 'budget.save', categoryId: null, amountCents: 100 })
  assert.deepEqual(made.doc.budgets, [{ categoryId: null, amountCents: 100, id: made.id }])
  assert.ok(isNewId(made.id))
})

test('Rollover switches on from the accounting month today is in, whatever month is shown', () => {
  const w = wallet(sampleDoc(today))
  assert.equal(rolloverStart(w, today), '2026-12')
  // Months from the 25th: the 20th is still in November's, the 26th in December's.
  const from25 = wallet(withSettings(sampleDoc(today), { startDay: 25 }))
  assert.equal(rolloverStart(from25, dayOf(2026, 12, 20)), '2026-11')
  assert.equal(rolloverStart(from25, dayOf(2026, 12, 26)), '2026-12')
  // A month named after the month it ends in.
  const after = wallet(withSettings(sampleDoc(today), { startDay: 25, belonging: 1 }))
  assert.equal(rolloverStart(after, dayOf(2026, 12, 26)), '2027-01')
  assert.equal(monthKey(monthOfYear(987, 3)), '0987-03')
  // As kept, the budget carries from that month.
  const doc = apply(sampleDoc(today), { kind: 'settings', changed: { rolloverFrom: monthKey(monthOf(today, w.rules) - 1) } }).doc
  const rolled = wallet(doc)
  const ym = monthOf(today, rolled.rules)
  const page = budgetPage(rolled, ym, today)
  assert.equal(page.status.carriedCents, rolled.carried(ym, today, 200000))
  assert.ok(page.status.carriedCents !== 0)
  assert.equal(page.status.setCents, 200000)
})

test('amounts are typed and shown in the owner’s number format', () => {
  const dots = wallet(sampleDoc(today))
  const commas = wallet(withSettings(sampleDoc(today), { separators: 1 }))
  assert.equal(amountText(dots, 123450), '1234.5')
  assert.equal(amountText(commas, 123450), '1234,5')
  assert.equal(amountText(commas, 5000), '50')
  assert.equal(parseAmount(commas, '1234,5'), 123450)
  assert.equal(parseAmount(commas, '1.234'), 123400)
  assert.equal(parseAmount(dots, '1.234'), 123)
  assert.equal(parseAmount(dots, '1,234.56'), 123456)
  assert.equal(parseAmount(dots, '25.000', 'VND'), 2500000)
  assert.equal(parseAmount(dots, 'abc'), null)
})

// ---- savings plans ------------------------------------------------------------------------------

test('a plan’s figures: Fixed rounds each deposit up, Increment’s target is start × n(n+1)/2', () => {
  const thursday = dayOf(2026, 12, 17)
  assert.equal(weekday(thursday), 4)
  const fixed = planFigures({ type: 'FIXED', cents: 300000, kind: 'MONTHLY', start: dayOf(2026, 1, 31), repetitions: 7 })
  assert.equal(fixed.target, 300000)
  assert.equal(fixed.perDeposit, 42858)
  assert.deepEqual(fixed.rule, { kind: 'MONTHLY', value: 31, every: 1 })
  assert.equal(fixed.end, dayOf(2026, 7, 31))
  // Weekly 52 from 10 gives 13780.
  const inc = planFigures({ type: 'INCREMENT', cents: 1000, kind: 'WEEKLY', start: thursday, repetitions: 52 })
  assert.equal(inc.target, 1378000)
  assert.equal(inc.perDeposit, 1000)
  assert.equal(inc.end, thursday + 51 * 7)
  assert.deepEqual(inc.rule, { kind: 'WEEKLY', value: 4, every: 1 })
  assert.equal(planFigures({ type: 'FLEXIBLE', cents: 50000, kind: 'WEEKLY', start: thursday, repetitions: 52 }).target, 50000)
  assert.equal(planFigures({ type: 'FIXED', cents: 1000, kind: 'DAILY', start: thursday, repetitions: 3 }).end, thursday + 2)
  assert.equal(planFigures({ type: 'FIXED', cents: 1000, kind: 'YEARLY', start: dayOf(2028, 2, 29), repetitions: 2 }).end, dayOf(2029, 2, 28))
})

test('a plan’s progress, schedule and next deposit, as its page shows them', () => {
  const w = wallet(richDoc(today))
  const holiday = w.planById.get(1)
  assert.deepEqual(planProgress(w, holiday), { saved: 50000, target: 300000, left: 250000, fraction: 50000 / 300000, percent: 16 })
  const steps = planSchedule(w, holiday)
  assert.equal(steps.length, 12)
  assert.deepEqual(steps.slice(0, 3).map(s => [s.done, s.next, s.cents]), [[true, false, 25000], [true, false, 25000], [false, true, 25000]])
  assert.equal(steps[1].day, occurrence({ kind: 'MONTHLY', value: 1, every: 1 }, holiday.startEpochDay, 1))
  assert.equal(nextDeposit(w, holiday), 25000)
  const weeks = w.planById.get(2)
  assert.deepEqual(planSchedule(w, weeks).slice(0, 4).map(s => s.cents), [1000, 2000, 3000, 4000])
  assert.equal(amountAt(weeks, 51), 52000)
  assert.equal(nextDeposit(w, weeks), 3000)
  assert.equal(nextDeposit(w, w.planById.get(3)), null, 'Flexible has no schedule')
  // Past the target the ring stops at 100.
  const over = wallet({ ...richDoc(today), deposits: [{ id: 1, planId: 3, amountCents: 250000, atMillis: noon, fromAccountId: null }] })
  assert.equal(planProgress(over, over.planById.get(3)).percent, 100)
  assert.equal(planProgress(over, over.planById.get(3)).left, 0)
})

test('a plan into an account needs one to pay from, never the receive account itself', () => {
  const w = wallet(richDoc(today))
  assert.equal(needsPayingAccount(w.planById.get(1)), false)
  assert.equal(needsPayingAccount({ ...w.planById.get(1), fromAccountId: null }), true)
  assert.equal(needsPayingAccount(w.planById.get(2)), false, 'no receive account: nothing to pay into')
  assert.deepEqual(payingChoices(w, w.planById.get(1)).map(a => a.id), [1, 2, 3, 4])
})

const NEW_PLAN = { type: 'FIXED', name: '  Car  ', icon: '🚗', targetCents: 600000, startCents: 600000, currency: 'AUD', startEpochDay: today, repeatKind: 'MONTHLY', repeatValue: 17, repetitions: 12, accountId: 6, fromAccountId: 2, note: ' soon ' }

test('a plan is saved as the phone’s editor saves it, and refused as it refuses', () => {
  const doc = richDoc(today)
  const { doc: out, id } = apply(doc, { kind: 'plan.save', plan: NEW_PLAN })
  assert.ok(isNewId(id))
  const row = out.plans.find(p => p.id === id)
  assert.equal(row.name, 'Car')
  assert.equal(row.note, 'soon')
  assert.equal(row.startCents, 600000)
  assert.equal(row.fromAccountId, 2)
  assert.deepEqual(out.plans.map(p => p.id), [1, 2, 3, id])
  assert.throws(() => apply(doc, { kind: 'plan.save', plan: { ...NEW_PLAN, name: ' ' } }), refused('plan.fields'))
  assert.throws(() => apply(doc, { kind: 'plan.save', plan: { ...NEW_PLAN, startCents: 0 } }), refused('plan.fields'))
  assert.throws(() => apply(doc, { kind: 'plan.save', plan: { ...NEW_PLAN, fromAccountId: 6 } }), refused('same'))
  assert.throws(() => apply(doc, { kind: 'plan.save', plan: { ...NEW_PLAN, accountId: 42 } }), refused('accounts'))
  assert.equal(PROBLEMS['plan.fields'], 'Please enter a name and an amount')
  assert.equal(PROBLEMS.same, 'Choose two different accounts')
})

test('a plan’s changes keep what the page doesn’t know, and once it has deposits its currency and receive account', () => {
  const doc = richDoc(today)
  doc.plans[2].later = 'kept'
  const flexible = apply(doc, { kind: 'plan.save', id: 3, plan: { ...doc.plans[2], name: 'Laptop', targetCents: 250000, startCents: 250000, currency: 'USD', accountId: 1 } }).doc.plans[2]
  assert.equal(flexible.name, 'Laptop')
  assert.equal(flexible.later, 'kept')
  assert.equal(flexible.currency, 'AUD', 'a deposit was made in AUD')
  assert.equal(flexible.accountId, null, 'its deposits were counted with no receive account')
  const empty = richDoc(today)
  empty.deposits = empty.deposits.filter(d => d.planId !== 3)
  const moved = apply(empty, { kind: 'plan.save', id: 3, plan: { ...empty.plans[2], startCents: 200000, currency: 'USD', accountId: 1, fromAccountId: 2 } }).doc.plans[2]
  assert.deepEqual([moved.currency, moved.accountId, moved.fromAccountId], ['USD', 1, 2])
  assert.throws(() => apply(doc, { kind: 'plan.save', id: 9, plan: NEW_PLAN }), refused('gone'))
})

test('a deposit moves its amount out of the paying account into the receive account, as Snapshot counts it', () => {
  const doc = richDoc(today)
  const before = wallet(doc)
  const balances = w => [w.balance(w.accountById.get(6)), w.balance(w.accountById.get(2))]
  const [savings, everyday] = balances(before)
  const { doc: out, id } = apply(doc, { kind: 'deposit.add', planId: 1, amountCents: 25000, atMillis: noon })
  assert.ok(isNewId(id))
  assert.deepEqual(out.deposits.find(d => d.id === id), { planId: 1, amountCents: 25000, atMillis: noon, fromAccountId: 2, id })
  assert.deepEqual(balances(wallet(out)), [savings + 25000, everyday - 25000])
  const after = wallet(out)
  assert.deepEqual(planSchedule(after, after.planById.get(1)).slice(0, 4).map(s => s.done), [true, true, true, false])
  // Taken back, the accounts are as they were; Undo puts it back under its own id.
  const back = apply(out, { kind: 'deposit.delete', id })
  assert.deepEqual(balances(wallet(back.doc)), [savings, everyday])
  const undone = apply(back.doc, { kind: 'deposit.restore', row: out.deposits.find(d => d.id === id) })
  assert.deepEqual(balances(wallet(undone.doc)), [savings + 25000, everyday - 25000])
  assert.throws(() => apply(undone.doc, { kind: 'deposit.restore', row: out.deposits.find(d => d.id === id) }), refused('taken'))
  assert.throws(() => apply(doc, { kind: 'deposit.add', planId: 1, amountCents: 0, atMillis: noon }), refused('amount'))
  assert.throws(() => apply(doc, { kind: 'deposit.add', planId: 9, amountCents: 100, atMillis: noon }), refused('gone'))
})

test('a deposit in another currency moves what it is worth in each account’s, at today’s rates', () => {
  const doc = richDoc(today)
  doc.plans.push({ id: 4, type: 'FLEXIBLE', name: 'Trip', icon: '✈', targetCents: 100000, startCents: 100000, currency: 'USD', startEpochDay: today, repeatKind: 'WEEKLY', repeatValue: 4, repetitions: 52, accountId: 6, note: '', fromAccountId: 4 })
  const before = wallet(doc)
  const out = wallet(apply(doc, { kind: 'deposit.add', planId: 4, amountCents: 10000, atMillis: noon }).doc)
  assert.equal(out.balance(out.accountById.get(6)) - before.balance(before.accountById.get(6)), convert(convert(10000, 1.52), 1.0 / 1))
  assert.equal(before.balance(before.accountById.get(4)) - out.balance(out.accountById.get(4)), convert(convert(10000, 1.52), 1.0 / 0.0000588))
})

test('a deposit into an account asks for the account it comes out of first; the plan keeps it for later ones', () => {
  const doc = richDoc(today)
  doc.plans[0].fromAccountId = null
  assert.throws(() => apply(doc, { kind: 'deposit.add', planId: 1, amountCents: 25000, atMillis: noon }), refused('plan.paying'))
  const { doc: out, id } = apply(doc, { kind: 'batch', edits: [{ kind: 'plan.payFrom', id: 1, fromAccountId: 1 }, { kind: 'deposit.add', planId: 1, amountCents: 25000, atMillis: noon }] })
  assert.equal(out.plans[0].fromAccountId, 1)
  assert.equal(out.deposits.find(d => d.id === id).fromAccountId, 1)
  // A later change of account moves no deposit made before it.
  const changed = apply(out, { kind: 'plan.payFrom', id: 1, fromAccountId: 2 }).doc
  assert.equal(changed.deposits.find(d => d.id === id).fromAccountId, 1)
  assert.throws(() => apply(out, { kind: 'plan.payFrom', id: 1, fromAccountId: 6 }), refused('same'))
  assert.throws(() => apply(out, { kind: 'plan.payFrom', id: 1, fromAccountId: null }), refused('accounts'))
  // A plan with no receive account deposits nothing anywhere: no account is asked for.
  assert.equal(apply(doc, { kind: 'deposit.add', planId: 3, amountCents: 500, atMillis: noon }).doc.deposits.at(-1).fromAccountId, null)
})

test('a deposit from before deposits came out of an account adds to the receive account alone', () => {
  const doc = richDoc(today)
  doc.deposits.push({ id: 6, planId: 1, amountCents: 1000, atMillis: noon - 1000, fromAccountId: null })
  const a = wallet(richDoc(today))
  const b = wallet(doc)
  assert.equal(b.balance(b.accountById.get(6)) - a.balance(a.accountById.get(6)), 1000)
  assert.equal(b.balance(b.accountById.get(2)), a.balance(a.accountById.get(2)))
})

test('deleting a plan takes its deposits with it, and they leave the accounts’ balances', () => {
  const doc = richDoc(today)
  const before = wallet(doc)
  const out = apply(doc, { kind: 'plan.delete', id: 1 }).doc
  assert.equal(out.plans.some(p => p.id === 1), false)
  assert.deepEqual(out.deposits.map(d => d.planId), [2, 2, 3])
  const after = wallet(out)
  assert.equal(after.balance(after.accountById.get(6)), before.balance(before.accountById.get(6)) - 50000)
  assert.equal(after.balance(after.accountById.get(2)), before.balance(before.accountById.get(2)) + 50000)
  assert.throws(() => apply(out, { kind: 'plan.delete', id: 1 }), refused('gone'))
})

// ---- recurring rules ----------------------------------------------------------------------------

test('a rule’s card reads as the phone’s: per period, start, repeat, recorded, remaining and account', () => {
  const w = wallet(richDoc(today))
  const phone = ruleCard(w, w.ruleById.get(1))
  assert.equal(phone.title, 'Bills')
  assert.equal(phone.note, 'Phone plan')
  assert.equal(phone.perPeriod, '-$45/Monthly')
  assert.equal(phone.recorded, '3 bills, -$135')
  assert.equal(phone.remaining, 'No end date')
  assert.equal(phone.account, 'Everyday')
  assert.equal(phone.accountGone, false)
  assert.equal(phone.next, dayOf(2026, 12, 19))
  const transfer = ruleCard(w, w.ruleById.get(2))
  assert.equal(transfer.title, 'Everyday » Savings')
  assert.equal(transfer.icon, '🪙')
  assert.equal(transfer.perPeriod, '$50/Weekly')
  assert.equal(transfer.recorded, '0 bills, $0')
  assert.equal(transfer.remaining, '12 bills, $600')
  const income = ruleCard(w, { ...w.ruleById.get(1), type: 1, categoryId: 30, times: 4, generated: 1 })
  assert.equal(income.perPeriod, '$45/Monthly')
  assert.equal(income.remaining, '3 bills, $135')
  assert.equal(ruleCard(w, { ...w.ruleById.get(1), times: 3 }).next, null, 'all recorded')
  // Its account deleted: Deleted, and nothing more is recorded until another is chosen.
  const doc = richDoc(today)
  doc.accounts = doc.accounts.filter(a => a.id !== 6)
  const gone = wallet(doc)
  const card = ruleCard(gone, gone.ruleById.get(2))
  assert.equal(card.title, 'Everyday » Deleted')
  assert.equal(card.account, 'Everyday')
  assert.equal(card.accountGone, true)
  assert.equal(ruleCard(gone, { ...gone.ruleById.get(1), accountId: null }).account, 'None')
})

test('a rule is refused as the phone refuses it', () => {
  const p = { transfer: false, cents: 100, categoryId: 1, accountId: null, toAccountId: null }
  assert.equal(recurringProblem(p), null)
  assert.equal(recurringProblem({ ...p, cents: 0 }), 'Please enter amount')
  assert.equal(recurringProblem({ ...p, categoryId: null }), 'Please select a category')
  assert.equal(recurringProblem({ ...p, transfer: true, accountId: 1 }), 'Please select an account')
  assert.equal(recurringProblem({ ...p, accountGone: true }), 'Please select an account')
  assert.equal(recurringProblem({ ...p, transfer: true, accountId: 1, toAccountId: 1 }), 'Choose two different accounts')
  const doc = richDoc(today)
  const rule = ruleOf(doc, 1)
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 1, rule: { ...rule, amountCents: 0 }, at: noon }), refused('rule.amount'))
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 1, rule: { ...rule, categoryId: null }, at: noon }), refused('rule.category'))
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 1, rule: { ...rule, accountId: 42 }, at: noon }), refused('accounts'))
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 2, rule: { ...ruleOf(doc, 2), toAccountId: 2 }, at: noon }), refused('same'))
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 1, rule: { ...rule, ledgerId: 9 }, at: noon }), refused('ledger'))
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 1, rule: { ...rule, repeatKind: 'WEEKLY', repeatValue: 8 }, at: noon }), refused('rule.repeat'))
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 7, rule, at: noon }), refused('gone'))
})

/** A rule's fields as the editor sends them. */
function ruleOf(doc, id) {
  const { id: _, generated, ...rule } = doc.recurring.find(r => r.id === id)
  return rule
}

test('pastCount counts the dates at or before now; a rule is looked at from where it got to unless its dates moved', () => {
  const doc = richDoc(today)
  const phone = doc.recurring[0]
  assert.equal(pastCount(phone, now), 3)
  // Its next date at its own time: before 9:00 not yet, at 9:00 it is.
  const next = dayOf(2026, 12, 19)
  assert.equal(pastCount(phone, { day: next, minutes: 539 }), 3)
  assert.equal(pastCount(phone, { day: next, minutes: 540 }), 4)
  assert.equal(pastCount({ ...phone, times: 2 }, now), 2)
  assert.equal(firstOpenStep(null, phone), 0)
  assert.equal(firstOpenStep(phone, { ...phone, note: 'other', amountCents: 1 }), 3)
  assert.equal(firstOpenStep(phone, { ...phone, startEpochDay: phone.startEpochDay - 1 }), 0)
  assert.equal(firstOpenStep(phone, { ...phone, every: 2 }), 0)
  assert.equal(firstOpenStep(phone, { ...phone, repeatValue: 20 }), 0)
})

/** richDoc with the phone plan's rule gone and its three bills in the records, as if imported. */
function importedPhonePlan() {
  const doc = richDoc(today)
  const rule = ruleOf(doc, 1)
  doc.recurring = doc.recurring.filter(r => r.id !== 1)
  for (const b of doc.bills) if (b.recurringId === 1) b.recurringId = null
  return { doc, rule, bills: doc.bills.filter(b => b.note === 'Phone plan').map(b => b.id) }
}

test('a new rule whose passed dates are all in the records links those bills and adds nothing', () => {
  const { doc, rule, bills } = importedPhonePlan()
  const w = wallet(doc)
  const past = pastDates(w, rule, null, now)
  assert.equal(past.count, 3)
  assert.equal(past.missing.length, 0)
  assert.deepEqual([...past.recorded.values()].map(b => b.id).sort((a, b) => a - b), bills)
  const q = pastQuestion(past)
  assert.deepEqual([q.title, q.confirm, q.answer, q.dismiss], ['3 past dates', 'Link', 'link', null])
  assert.equal(q.text, 'All 3 bills are already in your records, so they will be linked to this rule. Nothing new is added.')
  const { doc: out, id } = apply(doc, { kind: 'recurring.save', rule, answer: 'link', at: noon })
  assert.ok(isNewId(id))
  assert.equal(out.bills.length, doc.bills.length)
  assert.deepEqual(out.bills.filter(b => b.recurringId === id).map(b => b.id), bills)
  const saved = out.recurring.find(r => r.id === id)
  assert.equal(saved.generated, 3)
  // Nothing left due for the phone to record a second time.
  assert.deepEqual(due(saved, now, new Set([1, 2]), new Set(out.accounts.map(a => a.id))), [])
})

test('a bill a day off still counts; two days off it doesn’t, and the question offers to add just that one', () => {
  const { doc, rule, bills } = importedPhonePlan()
  doc.bills.find(b => b.id === bills[1]).atMillis += 86_400_000
  const dayOff = pastDates(wallet(doc), rule, null, now)
  assert.equal(dayOff.missing.length, 0)
  assert.equal(dayOff.recorded.get(dayOff.dates[1]).id, bills[1])
  doc.bills.find(b => b.id === bills[1]).atMillis += 86_400_000
  const w = wallet(doc)
  const past = pastDates(w, rule, null, now)
  assert.deepEqual(past.missing, [past.dates[1]])
  const q = pastQuestion(past)
  assert.deepEqual([q.title, q.confirm, q.dismiss], ['3 past dates', 'Add 1', 'Link only'])
  assert.equal(q.text, '2 of these are already in your records, so they will be linked to this rule. Add the other one too?')
  // Add 1: the missing date is recorded as the rule records, the others linked.
  const added = apply(doc, { kind: 'recurring.save', rule: { ...rule, tagIds: '2,99' }, answer: 'add', at: noon })
  const mine = added.doc.bills.filter(b => b.recurringId === added.id)
  assert.equal(mine.length, 3)
  const made = mine.find(b => !bills.includes(b.id))
  assert.equal(billDay(wallet(added.doc).billById.get(made.id)), past.dates[1])
  assert.equal(new Date(made.atMillis).getHours() * 60 + new Date(made.atMillis).getMinutes(), 540)
  assert.deepEqual([made.categoryId, made.accountId, made.amountCents, made.note, made.rate, made.inBudget], [9, 2, 4500, 'Phone plan', 1, true])
  assert.deepEqual(added.doc.billTags.filter(t => t.billId === made.id).map(t => t.tagId), [2], 'its tags, those the wallet has')
  assert.equal(added.doc.recurring.find(r => r.id === added.id).generated, 3)
  // Link only: nothing recorded, the bill two days off stays its own.
  const linked = apply(doc, { kind: 'recurring.save', rule, answer: 'link', at: noon })
  assert.equal(linked.doc.bills.length, doc.bills.length)
  assert.equal(linked.doc.bills.filter(b => b.recurringId === linked.id).length, 2)
  assert.equal(linked.doc.recurring.find(r => r.id === linked.id).generated, 3)
})

test('a rule starting in the past with no bills asks to record them or skip; each does as the phone does', () => {
  const doc = richDoc(today)
  const rule = { ledgerId: 1, type: 0, categoryId: 7, accountId: 2, toAccountId: null, amountCents: 2000, currency: 'USD', note: 'Gift box', startEpochDay: dayOf(2026, 10, 1), repeatKind: 'MONTHLY', repeatValue: 1, minuteOfDay: 600, times: 12, every: 1, inBudget: false, tagIds: '1' }
  const past = pastDates(wallet(doc), rule, null, now)
  assert.deepEqual(past.dates, [dayOf(2026, 10, 1), dayOf(2026, 11, 1), dayOf(2026, 12, 1)])
  const q = pastQuestion(past)
  assert.deepEqual([q.title, q.confirm, q.answer, q.dismiss], ['3 past dates', 'Record', 'add', 'Skip'])
  assert.equal(q.text, 'This starts in the past. Record those 3 bills now? Choose Skip if they are already in your records, so nothing is counted twice.')
  assert.equal(pastQuestion({ ...past, dates: past.dates.slice(0, 1), missing: past.missing.slice(0, 1) }).text, 'This starts in the past. Record that bill now? Choose Skip if they are already in your records, so nothing is counted twice.')
  const record = apply(doc, { kind: 'recurring.save', rule, answer: 'add', at: noon })
  const bills = record.doc.bills.filter(b => b.recurringId === record.id)
  assert.equal(bills.length, 3)
  const w = wallet(record.doc)
  assert.deepEqual(bills.map(b => billDay(w.billById.get(b.id))), past.dates)
  for (const b of bills) {
    assert.equal(b.rate, 1.52, 'at the rate the currency has now')
    assert.equal(b.toAmountCents, convert(convert(2000, 1.52), 1), 'what lands in the AUD account, fixed')
    assert.equal(b.inBudget, false)
  }
  assert.deepEqual(record.doc.billTags.filter(t => bills.some(b => b.id === t.billId)).map(t => t.tagId), [1, 1, 1])
  assert.equal(record.doc.recurring.find(r => r.id === record.id).generated, 3)
  const skip = apply(doc, { kind: 'recurring.save', rule, answer: 'link', at: noon })
  assert.equal(skip.doc.bills.length, doc.bills.length)
  assert.equal(skip.doc.recurring.find(r => r.id === skip.id).generated, 3)
  // Nothing asked: it counts from its start, and the phone records what is due.
  const plain = apply(doc, { kind: 'recurring.save', rule, at: noon })
  assert.equal(plain.doc.bills.length, doc.bills.length)
  assert.equal(plain.doc.recurring.find(r => r.id === plain.id).generated, 0)
})

test('the saved answer does the same again on a newer copy, at the moment Save was pressed', () => {
  const doc = richDoc(today)
  const rule = { ledgerId: 1, type: 0, categoryId: 7, accountId: 2, toAccountId: null, amountCents: 2000, currency: 'AUD', note: '', startEpochDay: dayOf(2026, 10, 1), repeatKind: 'MONTHLY', repeatValue: 1, minuteOfDay: 600, times: 0, every: 1, inBudget: true, tagIds: '' }
  const edit = { kind: 'recurring.save', rule, answer: 'add', at: noon }
  // The phone added a bill meanwhile, and the page tries again a month later by the clock.
  const newer = apply(doc, { kind: 'bill.again', id: 1, at: noon }).doc
  const later = applyEdit(newer, edit, noon + 31 * 86_400_000)
  assert.equal(later.doc.bills.filter(b => b.recurringId === later.id).length, 3)
  assert.equal(later.doc.recurring.find(r => r.id === later.id).generated, 3)
})

test('an edited rule asks about the dates it passed only when they moved', () => {
  const doc = richDoc(today)
  const rule = ruleOf(doc, 1)
  const w = wallet(doc)
  const before = doc.recurring[0]
  // Only the note: it carries on from its three.
  assert.equal(pastDates(w, { ...rule, note: 'Mobile' }, before, now), null)
  const noted = apply(doc, { kind: 'recurring.save', id: 1, rule: { ...rule, note: 'Mobile' }, at: noon }).doc.recurring[0]
  assert.equal(noted.generated, 3)
  assert.equal(noted.note, 'Mobile')
  // A month earlier: four dates looked at from the start; its own three bills are there for three.
  const earlier = { ...rule, startEpochDay: occurrence({ kind: 'MONTHLY', value: rule.repeatValue, every: 1 }, rule.startEpochDay - 31, 0) }
  const past = pastDates(w, { ...earlier, id: 1 }, before, now)
  assert.equal(past.first, 0)
  assert.equal(past.dates.length, 4)
  assert.equal(past.recorded.size, 3)
  assert.deepEqual(past.missing, [earlier.startEpochDay])
  assert.equal(pastQuestion(past).confirm, 'Add 1')
  const out = apply(doc, { kind: 'recurring.save', id: 1, rule: earlier, answer: 'add', at: noon })
  assert.equal(out.doc.bills.filter(b => b.recurringId === 1).length, 4)
  assert.equal(out.doc.recurring[0].generated, 4)
  // Another rule's bills are taken: a rule like it finds nothing of its own to link.
  const twin = pastDates(w, rule, null, now)
  assert.equal(twin.recorded.size, 0)
})

test('a rule keeps the keys the page doesn’t know, and its tags as the phone writes them', () => {
  const doc = richDoc(today)
  doc.recurring[1].later = 7
  const out = apply(doc, { kind: 'recurring.save', id: 2, rule: { ...ruleOf(doc, 2), note: ' Weekly save ', tagIds: tagText([2, 1, 2]) }, at: noon }).doc.recurring[1]
  assert.equal(out.later, 7)
  assert.equal(out.note, 'Weekly save')
  assert.equal(out.tagIds, '1,2')
  assert.equal(out.categoryId, null)
  assert.equal(out.generated, 0)
})

test('saving a rule whose account was deleted asks for another first', () => {
  const doc = richDoc(today)
  doc.accounts = doc.accounts.filter(a => a.id !== 2)
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 1, rule: ruleOf(doc, 1), at: noon }), refused('accounts'))
  const fixed = apply(doc, { kind: 'recurring.save', id: 1, rule: { ...ruleOf(doc, 1), accountId: 1 }, at: noon }).doc.recurring[0]
  assert.equal(fixed.accountId, 1)
  assert.equal(fixed.generated, 3)
})

test('a rule keeps a category deleted since while it is changed; a new rule can’t take one', () => {
  const doc = richDoc(today)
  doc.categories = doc.categories.filter(c => c.id !== 9)
  const out = apply(doc, { kind: 'recurring.save', id: 1, rule: { ...ruleOf(doc, 1), note: 'Phone' }, at: noon }).doc.recurring[0]
  assert.equal(out.categoryId, 9)
  assert.equal(out.note, 'Phone')
  assert.throws(() => apply(doc, { kind: 'recurring.save', rule: ruleOf(doc, 1), at: noon }), refused('rule.category'))
  assert.throws(() => apply(doc, { kind: 'recurring.save', id: 2, rule: { ...ruleOf(doc, 1), id: undefined }, at: noon }), refused('rule.category'))
})

test('deleting a rule leaves the bills it recorded, free for another rule to take', () => {
  const doc = richDoc(today)
  const rule = ruleOf(doc, 1)
  const out = apply(doc, { kind: 'recurring.delete', id: 1 }).doc
  assert.deepEqual(out.recurring.map(r => r.id), [2])
  assert.equal(out.bills.length, doc.bills.length)
  assert.equal(out.bills.filter(b => b.recurringId === 1).length, 3)
  const past = pastDates(wallet(out), rule, null, now)
  assert.equal(past.recorded.size, 3, 'left behind by a deleted rule: free again')
  assert.throws(() => apply(out, { kind: 'recurring.delete', id: 1 }), refused('gone'))
})
