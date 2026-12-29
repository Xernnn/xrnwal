// Writing bills into the copy, as the phone's Repository.saveBill does: the row, then its tags. Used
// by the bill editor's edits (lib/doc.js) and by every other edit that records bills: a recurring
// rule's passed dates, a template, an import, Add again today.

import { browserOffset } from './periods.js'
import { EditProblem, freshId, rows } from './edits.js'
import { categoryTax } from './edits/tax.js'
import { TRANSFER } from './wallet.js'

/** Puts [tagIds] on bill [billId] in place of its own, leaving out tags the wallet doesn't have. */
export function putTags(doc, billId, tagIds) {
  const kept = rows(doc, 'billTags').filter(t => t.billId !== billId)
  const known = new Set((doc.tags ?? []).map(t => t.id))
  for (const tagId of [...new Set(tagIds)]) if (known.has(tagId)) kept.push({ billId, tagId })
  kept.sort((a, b) => a.billId - b.billId || a.tagId - b.tagId)
  doc.billTags = kept
}

/**
 * A new bill row as the phone saves one from [fields] ({ledgerId, type, categoryId, accountId,
 * toAccountId, amountCents, currency, feeCents, note, inBudget, atMillis, offsetSeconds?, photo?,
 * recurringId?, rate?}): a transfer has no category, the others no second account and no fee; the
 * rate is the currency's now unless given; what lands in an account in another currency is fixed.
 */
export function billRow(wallet, fields, id, doc = null) {
  const transfer = fields.type === TRANSFER
  const row = {
    id,
    ledgerId: fields.ledgerId,
    type: fields.type,
    categoryId: transfer ? null : fields.categoryId ?? null,
    accountId: fields.accountId ?? null,
    toAccountId: transfer ? fields.toAccountId ?? null : null,
    amountCents: fields.amountCents,
    currency: fields.currency,
    rate: fields.rate ?? wallet.rate(fields.currency),
    feeCents: transfer ? fields.feeCents ?? 0 : 0,
    toAmountCents: null,
    note: String(fields.note ?? '').trim(),
    photo: fields.photo ?? null,
    atMillis: fields.atMillis,
    inBudget: fields.inBudget ?? true,
    recurringId: fields.recurringId ?? null,
    offsetSeconds: fields.offsetSeconds ?? browserOffset(fields.atMillis)
  }
  row.toAmountCents = wallet.fixedAmount(row)
  // Its tax label (docs/next.md part 4): the one given, else its category's (own, else its parent's);
  // left out while there is none, as the phone writes Bill.taxId.
  if (!transfer && doc) {
    const labels = new Set((doc.taxKinds ?? []).map(t => t.id))
    const taxId = fields.taxId !== undefined ? fields.taxId : categoryTax(doc, row.categoryId)
    if (taxId !== null && taxId !== undefined && labels.has(taxId)) row.taxId = taxId
  }
  return row
}

/**
 * What the phone's Save refuses, as it words it. With [ledger] (a new bill, or one moved), its ledger
 * must be one in use: a bill moves out of an archived ledger, never into one (docs/archived.md).
 */
export function checkBill(wallet, bill, ledger = true) {
  if (!(bill.amountCents > 0)) throw new EditProblem('amount')
  if (!Number.isSafeInteger(bill.amountCents) || (bill.toAmountCents !== null && bill.toAmountCents !== undefined && !Number.isSafeInteger(bill.toAmountCents))) throw new EditProblem('large')
  if (bill.type === TRANSFER) {
    if (bill.accountId === null || bill.toAccountId === null) throw new EditProblem('accounts')
    if (bill.accountId === bill.toAccountId) throw new EditProblem('same')
  }
  if (ledger && !wallet.ledgerInUse(bill.ledgerId)) throw new EditProblem('ledger')
}

/** Adds a bill made from [fields] with [tagIds] to [doc] under [id], or the next one, checked; returns the id. */
export function addBill(doc, wallet, fields, tagIds = [], { check = true, id = freshId(doc, 'bills') } = {}) {
  const bills = rows(doc, 'bills')
  const row = billRow(wallet, fields, id, doc)
  if (check) checkBill(wallet, row)
  bills.push(row)
  bills.sort((a, b) => a.id - b.id)
  putTags(doc, id, tagIds)
  return id
}
