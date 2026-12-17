// The Analysis page's edits: saved views (the views table: id, name, spec, sort), changing many bills
// at once with its Undo, and merging duplicates (lib/bulk.js holds the rules). See lib/edits.js for
// how a handler works; each works out its ids on the copy it is given, so it can be done again on a
// newer one.

import { extrasOf } from '../analysis.js'
import { applyBulk, mergeBills, restoreSnapshot } from '../bulk.js'
import { addProblems, EditProblem, insert, nameOf, nextSort, registerEdit, remove, reorder, rowOf, rows } from '../edits.js'
import { today as dayOfNow } from '../periods.js'

addProblems({ nothing: 'None of these can be changed so' })

// ---- saved views ----

/**
 * {kind: 'view.save', id?, name, spec}: a new view (no id), last in the list, or view [id] renamed
 * and given [spec] (text, lib/analysis.js's specText). An empty name is refused.
 */
registerEdit('view.save', (doc, edit) => {
  const name = nameOf(edit.name)
  const spec = String(edit.spec ?? '{}')
  const list = rows(doc, 'views')
  if (edit.id !== undefined && edit.id !== null) {
    const row = rowOf(list, edit.id)
    row.name = name
    row.spec = spec
    return row.id
  }
  return insert(doc, 'views', { name, spec, sort: nextSort(list) })
})

/** {kind: 'view.delete', id}: gone; nothing when it went already. */
registerEdit('view.delete', (doc, edit) => {
  remove(doc, 'views', edit.id)
  return edit.id
})

/** {kind: 'view.restore', row}: Undo after a delete, under its own id unless another view took it. */
registerEdit('view.restore', (doc, edit) => {
  const list = rows(doc, 'views')
  if (list.some(r => r.id === edit.row.id)) return insert(doc, 'views', { ...edit.row, id: undefined })
  list.push(JSON.parse(JSON.stringify(edit.row)))
  list.sort((a, b) => a.id - b.id)
  return edit.row.id
})

/** {kind: 'view.reorder', ids}: the views in that order. */
registerEdit('view.reorder', (doc, edit) => {
  reorder(rows(doc, 'views'), edit.ids)
})

// ---- many bills at once ----

/**
 * {kind: 'bills.bulk', ids, change}: [change] (lib/bulk.js's cannot names what it may hold) made to
 * every bill of [ids] it applies to, as one step. Refused when it applies to none of them. Returns
 * the first bill changed.
 */
registerEdit('bills.bulk', (doc, edit, ctx) => {
  const w = ctx.wallet()
  const { changed } = applyBulk(doc, w, extrasOf(doc), edit.ids, edit.change, dayOfNow(ctx.now))
  if (!changed) throw new EditProblem('nothing')
  return edit.ids[0]
})

/**
 * {kind: 'bills.restore', snapshot, gone}: Undo after a bulk change or a merge: the bills of
 * [snapshot] (lib/bulk.js's snapshotOf) back as they were. Those of [gone] were deleted and come back
 * under their own ids, if no other bill took one since.
 */
registerEdit('bills.restore', (doc, edit) => {
  restoreSnapshot(doc, edit.snapshot, edit.gone ?? [])
  return edit.snapshot.rows[0]?.id
})

/** {kind: 'bills.merge', keep, drop}: two bills entered twice made one (lib/bulk.js's mergeBills). */
registerEdit('bills.merge', (doc, edit, ctx) => mergeBills(doc, ctx.wallet(), edit.keep, edit.drop))
