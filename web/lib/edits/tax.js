// Tax labels and subscriptions (docs/next.md parts 4 and 5), as the phone saves them: the labels
// themselves (Repository.saveTaxKind, deleteTaxKind), the label a category gives its new bills, and
// the decisions about subscriptions (Repository.saveSubscription), with "Make recurring", which makes
// the rule and links it in one step. See lib/edits.js for how a handler works.
//
// A label is left out of a new bill or category while there is none, as the phone writes them. One
// taken off is written null, which every reader (the phone's Bill.taxId and Category.taxId too) reads
// as none: a change can't take a field out of a row, so the edit still goes as changes.

import { addProblems, EditProblem, handlerOf, insert, nameOf, nextSort, registerEdit, remove, reorder, rowOf, rows } from '../edits.js'
import { MONTHLY, NOT_ONE, TRACKED, WEEKLY, YEARLY } from '../subscriptions.js'
import { weekday, ymd } from '../periods.js'

addProblems({ taxName: 'A tax label of that name is there already' })

/** Puts label [taxId] on [row], or takes it off for null: null where the row had the field, else none. */
export function setTax(row, taxId) {
  if (taxId !== null && taxId !== undefined) row.taxId = taxId
  else if (Object.hasOwn(row, 'taxId')) row.taxId = null
}

/** The label a new bill in [categoryId] takes: the category's own, else its parent's; null for none. */
export function categoryTax(doc, categoryId) {
  const categories = Array.isArray(doc.categories) ? doc.categories : []
  const labels = new Set((Array.isArray(doc.taxKinds) ? doc.taxKinds : []).map(t => t.id))
  const c = categories.find(x => x.id === categoryId)
  if (!c) return null
  if (c.taxId != null && labels.has(c.taxId)) return c.taxId
  const parent = c.parentId == null ? null : categories.find(x => x.id === c.parentId)
  return parent?.taxId != null && labels.has(parent.taxId) ? parent.taxId : null
}

const known = (doc, taxId) => taxId === null || taxId === undefined || rows(doc, 'taxKinds').some(t => t.id === taxId)

// ---- labels (Mine's Tax labels) ----

/** {kind: 'taxKind.save', id?, name}: a label made, last, or renamed. Two of one name would read as one. */
registerEdit('taxKind.save', (doc, edit) => {
  const name = nameOf(edit.name)
  const list = rows(doc, 'taxKinds')
  if (list.some(t => t.id !== edit.id && t.name.trim().toLowerCase() === name.toLowerCase())) throw new EditProblem('taxName')
  if (edit.id === undefined || edit.id === null) return insert(doc, 'taxKinds', { name, sort: nextSort(list) })
  return Object.assign(rowOf(list, edit.id), { name }).id
})

/** {kind: 'taxKind.delete', id}: the label; its bills and categories lose it (TaxDao.detachBills, detachCategories). */
registerEdit('taxKind.delete', (doc, edit) => {
  rowOf(rows(doc, 'taxKinds'), edit.id)
  for (const key of ['bills', 'categories']) for (const r of rows(doc, key)) if (r.taxId === edit.id) r.taxId = null
  remove(doc, 'taxKinds', edit.id)
  return edit.id
})

/** {kind: 'taxKind.reorder', ids}. */
registerEdit('taxKind.reorder', (doc, edit) => {
  if (!Array.isArray(edit.ids) || !edit.ids.every(Number.isSafeInteger)) throw new EditProblem('kind')
  reorder(rows(doc, 'taxKinds'), edit.ids)
})

/** {kind: 'category.tax', id, taxId}: the label category [id] gives its new bills, or none. */
registerEdit('category.tax', (doc, edit) => {
  const row = rowOf(rows(doc, 'categories'), edit.id)
  if (!known(doc, edit.taxId)) throw new EditProblem('gone')
  setTax(row, edit.taxId)
  return row.id
})

// ---- subscriptions (the Subscriptions page's choices) ----

const CADENCES = [WEEKLY, MONTHLY, YEARLY]

/** The fields a decision keeps of a subscription found: {key, name, categoryId, cadence}. */
function described(s) {
  const key = String(s?.key ?? '')
  if (!key || !CADENCES.includes(s.cadence)) throw new EditProblem('kind')
  return { key, name: String(s.name ?? '').trim() || key, categoryId: s.categoryId ?? null, cadence: s.cadence }
}

/** Saves the decision for [s]'s key: the row there is (the lowest id), or a new one. Returns its id. */
function decide(doc, s, changed) {
  const list = rows(doc, 'subscriptions')
  const row = list.filter(d => d.key === s.key).sort((a, b) => a.id - b.id)[0] ?? null
  if (row) return Object.assign(row, described(s), changed).id
  return insert(doc, 'subscriptions', { ...described(s), status: TRACKED, recurringId: null, ...changed })
}

/**
 * {kind: 'subscription.decide', subscription: {key, name, categoryId, cadence}, status}: Track (0) or
 * Not a subscription (1). The recurring rule it was linked to stays linked.
 */
registerEdit('subscription.decide', (doc, edit) => {
  if (edit.status !== TRACKED && edit.status !== NOT_ONE) throw new EditProblem('kind')
  return decide(doc, edit.subscription, { status: edit.status })
})

/** {kind: 'subscription.undecide', key}: what was decided about [key] taken back, so it is offered again. */
registerEdit('subscription.undecide', (doc, edit) => {
  const list = rows(doc, 'subscriptions')
  doc.subscriptions = list.filter(d => d.key !== edit.key)
})

/**
 * The recurring rule "Make recurring" fills from subscription [s] (as found: lastCents, currency,
 * nextDue, lastDay, cadence) and its newest bill [bill]: an expense in its category, ledger and
 * account, at its amount and minute, repeating at its cadence from the next due day, for ever.
 */
export function ruleFrom(s, bill, minuteOfDay = 480) {
  const kind = s.cadence
  const value = kind === WEEKLY ? weekday(s.nextDue) : kind === MONTHLY ? ymd(s.lastDay).d : 1
  return {
    ledgerId: bill.ledgerId,
    type: 0,
    categoryId: s.categoryId,
    accountId: bill.accountId ?? null,
    toAccountId: null,
    amountCents: s.lastCents,
    currency: s.currency,
    note: s.name,
    startEpochDay: s.nextDue,
    repeatKind: kind,
    repeatValue: value,
    every: 1,
    minuteOfDay,
    times: 0,
    inBudget: bill.inBudget ?? true,
    tagIds: ''
  }
}

/**
 * {kind: 'subscription.recurring', subscription, rule}: "Make recurring": the rule (recurring.save,
 * nothing recorded for days gone by: it starts on the next due day) and the decision, tracked and
 * linked to it, in one step. Returns the rule's id, for its page to open on.
 */
registerEdit('subscription.recurring', (doc, edit, ctx) => {
  const id = handlerOf('recurring.save')(doc, { kind: 'recurring.save', rule: edit.rule }, ctx)
  decide(doc, edit.subscription, { status: TRACKED, recurringId: id })
  return id
})
