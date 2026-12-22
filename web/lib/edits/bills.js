// Bill templates and the other edits around bills beyond the editor's own (lib/doc.js), as the
// phone's Repository and pages save them. See lib/edits.js for how a handler works.

import { addBill } from '../bills.js'
import { sameTemplate, templateRow } from '../editor.js'
import { addProblems, byId, EditProblem, idList, nextId, registerEdit, remove, reorder, rowOf, rows } from '../edits.js'
import { browserOffset } from '../periods.js'
import { putSplits } from '../splits.js'
import { ALL_LEDGERS, billOf } from '../wallet.js'

addProblems({ templateKept: 'Already a template' })

/**
 * Add again today (Snapshot.againToday): the bill [id] copied to now, at today's rate, with its tags,
 * photo, parts and shares, recorded by no rule. {kind: 'bill.again', id, at, shown?}. A new bill never
 * starts in an archived ledger (docs/archived.md): one again from there goes in the ledger a new bill
 * takes, the one Home shows ([shown]) or else the default ledger (docs/default-ledger.md).
 */
registerEdit('bill.again', (doc, edit, ctx) => {
  const wallet = ctx.wallet()
  const bill = billOf(rowOf(rows(doc, 'bills'), edit.id))
  const at = edit.at ?? ctx.now
  const rate = bill.currency === wallet.base ? 1 : wallet.rateByCode.get(bill.currency) ?? bill.rate
  const ledgerId = wallet.archivedIds.has(bill.ledgerId) ? wallet.newBillLedger(edit.shown ?? ALL_LEDGERS) : bill.ledgerId
  const id = addBill(doc, wallet, { ...bill, ledgerId, atMillis: at, offsetSeconds: browserOffset(at), recurringId: null, rate }, wallet.tagIdsOf(bill.id), { check: false })
  const parts = wallet.partsOf(bill.id)
  const shares = wallet.sharesOf(bill.id)
  if (parts.length || shares.length) putSplits(doc, rowOf(rows(doc, 'bills'), id), { parts, shares })
  return id
})

// ---- templates (Repository.saveTemplate, deleteTemplate) ----

/**
 * {kind: 'template.save', template}: a [template] with an id changed in its place; a new one
 * (lib/editor.js's templateOf) kept at the end of the row,
 * its sort one past the largest and its id the next, unless the same bill is a template already
 * (BillTemplate.sameAs): then EditProblem('templateKept'), which the phone words "Already a template".
 * The row is written in BillTemplate's own key order, its tags as text ("1,4").
 */
registerEdit('template.save', (doc, edit) => {
  const list = rows(doc, 'templates')
  const t = templateRow(edit.template)
  if (list.some(r => r.id !== t.id && sameTemplate(r, t))) throw new EditProblem('templateKept')
  const row = t.id ? list.find(r => r.id === t.id) : null
  if (row) {
    return Object.assign(row, { ...t, sort: row.sort ?? 0 }).id
  }
  const sort = list.reduce((m, r) => Math.max(m, r.sort ?? 0), -1) + 1
  const id = nextId(list)
  list.push({ ...t, id, sort })
  byId(list)
  return id
})

/** {kind: 'template.reorder', ids}: the templates in that order (Repository.orderTemplates). */
registerEdit('template.reorder', (doc, edit) => {
  reorder(rows(doc, 'templates'), idList(edit.ids))
})

/** {kind: 'template.delete', id}: gone, as deleting it on the phone does; nothing when it went already. */
registerEdit('template.delete', (doc, edit) => {
  remove(doc, 'templates', edit.id)
  return edit.id
})

/**
 * {kind: 'template.restore', row}: Undo after a delete, the template put back as it was, in its own
 * place, under its own id or the next one if another took it. Nothing when the same bill is a
 * template again by then.
 */
registerEdit('template.restore', (doc, edit) => {
  const list = rows(doc, 'templates')
  const same = list.find(r => sameTemplate(r, edit.row))
  if (same) return same.id
  const id = list.some(r => r.id === edit.row.id) ? nextId(list) : edit.row.id
  list.push({ ...JSON.parse(JSON.stringify(edit.row)), id })
  byId(list)
  return id
})

// ---- a transfer's swap kept (BillEdit.kt's draft and its basis) ----

/**
 * {kind: 'bill.basis', id?, basis}: after an add or update in the same batch, bill [id] (or, with no
 * id, the one just added, which has the highest) saved against [basis], the bill a swap of the
 * accounts left (Snapshot.swapped), as the phone's draft() saves it: the basis's rate while the
 * bill is still in its currency, and what lands in an account in another currency fixed from it
 * (Snapshot.fixedAmount with before = basis), so the swap's exchange stays rather than today's.
 */
registerEdit('bill.basis', (doc, edit, ctx) => {
  const bills = rows(doc, 'bills')
  const raw = edit.id === undefined || edit.id === null ? bills.reduce((m, r) => (!m || r.id > m.id ? r : m), null) : rowOf(bills, edit.id)
  if (!raw) throw new EditProblem('gone')
  const basis = edit.basis
  if (basis.currency === raw.currency && typeof basis.rate === 'number') raw.rate = basis.rate
  const fixed = ctx.wallet().fixedAmount(billOf(raw), { ...basis, toAmountCents: basis.toAmountCents ?? null })
  if (fixed !== null && !Number.isSafeInteger(fixed)) throw new EditProblem('large')
  raw.toAmountCents = fixed
  return raw.id
})
