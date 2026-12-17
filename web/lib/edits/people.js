// People (docs/next.md part 3): names in the wallet, each an account of kind 2 whose balance is what
// they owe you or you owe them. Added, renamed, archived and deleted from the Accounts page and a
// person's own page. See lib/edits.js for how a handler works.

import { EditProblem, freshId, nameOf, registerEdit, remove, rowOf, rows } from '../edits.js'
import { PERSON } from '../wallet.js'

/** A person's circle, as every new one has it. */
export const PERSON_ICON = '👤'
export const PERSON_COLOUR = 0xff5c6bc0

/** Row [id] of the accounts when it is a person, or EditProblem('gone'). */
function personRow(doc, id) {
  const row = rowOf(rows(doc, 'accounts'), id)
  if (row.kind !== PERSON) throw new EditProblem('gone')
  return row
}

/**
 * {kind: 'person.save', id?, name}: a new person, in the base currency, going last with every field an
 * account has, in the phone's order; or one renamed.
 */
registerEdit('person.save', (doc, edit, ctx) => {
  const name = nameOf(edit.name)
  const accounts = rows(doc, 'accounts')
  if (edit.id !== undefined && edit.id !== null) {
    personRow(doc, edit.id).name = name
    return edit.id
  }
  const id = freshId(doc, 'accounts')
  accounts.push({ id, name, kind: PERSON, icon: PERSON_ICON, color: PERSON_COLOUR, currency: ctx.wallet().base, openingCents: 0, note: '', includeInTotal: true, archived: false, sort: accounts.length })
  accounts.sort((a, b) => a.id - b.id)
  return id
})

/** {kind: 'person.archive', id, archived}: Archive and Unarchive. */
registerEdit('person.archive', (doc, edit) => {
  const row = personRow(doc, edit.id)
  row.archived = !!edit.archived
  return row.id
})

/**
 * {kind: 'person.delete', id}: as an account is deleted (Repository.deleteAccount), the bills they paid
 * or that moved money with them stay, unlinked, and their corrections go; and what they owed of bills
 * you paid (their shares) goes with them, so those bills are all yours again.
 */
registerEdit('person.delete', (doc, edit) => {
  personRow(doc, edit.id)
  for (const b of rows(doc, 'bills')) {
    if (b.accountId === edit.id) b.accountId = null
    if (b.toAccountId === edit.id) b.toAccountId = null
  }
  doc.adjustments = rows(doc, 'adjustments').filter(a => a.accountId !== edit.id)
  if (Array.isArray(doc.billShares)) doc.billShares = doc.billShares.filter(s => s.accountId !== edit.id)
  remove(doc, 'accounts', edit.id)
  return edit.id
})
