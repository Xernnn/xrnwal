// Bill templates and the other edits around bills beyond the editor's own (lib/doc.js), as the
// phone's Repository and pages save them. See lib/edits.js for how a handler works.

import { addBill } from '../bills.js'
import { registerEdit, rowOf, rows } from '../edits.js'
import { browserOffset } from '../periods.js'
import { billOf } from '../wallet.js'

/**
 * Add again today (Snapshot.againToday): the bill [id] copied to now, at today's rate, with its tags
 * and photo, recorded by no rule. {kind: 'bill.again', id, at}
 */
registerEdit('bill.again', (doc, edit, ctx) => {
  const wallet = ctx.wallet()
  const bill = billOf(rowOf(rows(doc, 'bills'), edit.id))
  const at = edit.at ?? ctx.now
  const rate = bill.currency === wallet.base ? 1 : wallet.rateByCode.get(bill.currency) ?? bill.rate
  return addBill(doc, wallet, { ...bill, atMillis: at, offsetSeconds: browserOffset(at), recurringId: null, rate }, wallet.tagIdsOf(bill.id), { check: false })
})
