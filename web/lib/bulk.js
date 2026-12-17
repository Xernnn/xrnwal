// Changing many bills at once, and likely duplicates (docs/next.md, part 7). A change is one edit
// over every bill picked, each bill changed exactly as the bill editor's Save would change it
// (lib/doc.js's 'update', BillEditScreen's draft and checks), and a bill the change can't apply to is
// left as it is and counted. Pure: lib/edits/analysis.js does it to the copy, views draw the counts.

import { checkBill, putTags } from './bills.js'
import { EditProblem, rows } from './edits.js'
import { PERSON } from './allocation.js'
import { browserMillis, browserOffset } from './periods.js'
import { billDay, billMinutes, billOf, TRANSFER } from './wallet.js'

/**
 * Whether [change] can be made to [bill] (lib/wallet.js's billOf), as the editor would let it: the
 * reason it can't, or null.
 *
 * {categoryId}: one of the bill's own type (a transfer has none; a split bill keeps its parts).
 * {accountId}: an open account of your own, and for a transfer not the one it goes to.
 * {ledgerId}: one in use (docs/archived.md): a bill moves out of an archived ledger, never into one. {taxId}: a label that exists, or null; not on a transfer.
 * {inBudget}: not on a transfer, which has no such choice. {addTags, removeTags}: any bill.
 * {shiftDays}: not past today, or past the bill's own day when that is later (the date picker's
 * latest). {delete}: any bill.
 */
export function cannot(w, extras, bill, change, today) {
  const transfer = bill.type === TRANSFER
  if ('categoryId' in change) {
    const c = w.categoryById.get(change.categoryId)
    if (!c || transfer || c.type !== bill.type) return 'category'
    if (extras.alloc.hasParts(bill.id)) return 'split'
  }
  if ('accountId' in change) {
    const a = w.accountById.get(change.accountId)
    if (!a || a.archived || a.kind === PERSON) return 'account'
    if (transfer && bill.toAccountId === a.id) return 'same'
  }
  if ('ledgerId' in change && !w.ledgerInUse(change.ledgerId)) return 'ledger'
  if ('taxId' in change && (transfer || (change.taxId !== null && !extras.taxById.has(change.taxId)))) return 'tax'
  if ('inBudget' in change && transfer) return 'budget'
  if (change.shiftDays) {
    const day = billDay(bill)
    if (day + change.shiftDays > Math.max(today, day)) return 'date'
  }
  return null
}

/** The bills of [ids] [change] applies to and those it skips: {apply, skipped} as ids, in [ids]' order; gone ones skipped. */
export function bulkPlan(w, extras, ids, change, today) {
  const apply = []
  const skipped = []
  for (const id of ids) {
    const bill = w.billById.get(id)
    if (bill && cannot(w, extras, bill, change, today) === null) apply.push(id)
    else skipped.push(id)
  }
  return { apply, skipped }
}

const FIELDS = ['categoryId', 'accountId', 'ledgerId', 'inBudget']

/**
 * Bill [raw] (as stored) with [change] made, as lib/doc.js's 'update' saves an edited bill: a
 * transfer has no category, the others no second account and no fee; a bill moved to another day is
 * at its own minute of that day in this laptop's zone; what lands in an account in another currency
 * is fixed again when the account changed. Throws EditProblem for what Save would refuse.
 */
export function changedRow(w, raw, change) {
  const before = billOf(raw)
  const row = { ...raw }
  for (const k of FIELDS) if (k in change) row[k] = change[k]
  if ('taxId' in change) row.taxId = change.taxId
  if (row.type === TRANSFER) {
    row.categoryId = null
  } else {
    row.toAccountId = null
    row.feeCents = 0
  }
  if (change.shiftDays) {
    row.atMillis = browserMillis(billDay(before) + change.shiftDays, billMinutes(before))
    row.offsetSeconds = browserOffset(row.atMillis)
  }
  row.toAmountCents = w.fixedAmount(billOf(row), before)
  checkBill(w, billOf(row), 'ledgerId' in change)
  return row
}

/** The tables that name a bill by billId, each kept in its own order. */
export const LINKS = {
  billTags: (a, b) => a.billId - b.billId || a.tagId - b.tagId,
  billParts: (a, b) => a.billId - b.billId || (a.categoryId ?? 0) - (b.categoryId ?? 0),
  billShares: (a, b) => a.billId - b.billId || a.accountId - b.accountId
}

/** What it takes to put bills [ids] back as they are in [doc]: their rows and every row naming them. */
export function snapshotOf(doc, ids) {
  const set = new Set(ids)
  const copy = x => JSON.parse(JSON.stringify(x))
  const links = {}
  for (const key of Object.keys(LINKS)) if (Array.isArray(doc[key])) links[key] = copy(doc[key].filter(r => set.has(r.billId)))
  return { rows: copy((doc.bills ?? []).filter(r => set.has(r.id))), links }
}

/** Takes bill [id] and every row naming it out of [doc]. */
export function dropBill(doc, id) {
  const bills = rows(doc, 'bills')
  const at = bills.findIndex(r => r.id === id)
  if (at < 0) throw new EditProblem('gone')
  bills.splice(at, 1)
  for (const key of Object.keys(LINKS)) if (Array.isArray(doc[key])) doc[key] = doc[key].filter(r => r.billId !== id)
}

/**
 * Does [change] to bills [ids] of [doc]: each it applies to changed, tagged, moved or deleted; the
 * others left. Returns {changed, skipped} counts.
 */
export function applyBulk(doc, w, extras, ids, change, today) {
  const { apply, skipped } = bulkPlan(w, extras, ids, change, today)
  const bills = rows(doc, 'bills')
  const add = new Set(change.addTags ?? [])
  const removeTags = new Set(change.removeTags ?? [])
  for (const id of apply) {
    if (change.delete) {
      dropBill(doc, id)
      continue
    }
    const at = bills.findIndex(r => r.id === id)
    bills[at] = changedRow(w, bills[at], change)
    if (add.size || removeTags.size) {
      const tags = w.tagIdsOf(id).filter(t => !removeTags.has(t))
      for (const t of add) if (!tags.includes(t)) tags.push(t)
      putTags(doc, id, tags)
    }
  }
  return { changed: apply.length, skipped: skipped.length }
}

/**
 * Puts back what snapshotOf kept: each bill as it was, with its tags, parts and shares. Those of
 * [gone] were deleted by the change: each comes back under its own id, unless another bill has taken
 * it since, when it stays gone. Returns how many came back.
 */
export function restoreSnapshot(doc, snap, gone = []) {
  const bills = rows(doc, 'bills')
  const deleted = new Set(gone)
  const back = []
  for (const row of snap.rows) {
    const at = bills.findIndex(r => r.id === row.id)
    if (at >= 0 && deleted.has(row.id)) continue
    if (at >= 0) bills[at] = JSON.parse(JSON.stringify(row))
    else bills.push(JSON.parse(JSON.stringify(row)))
    back.push(row.id)
  }
  bills.sort((a, b) => a.id - b.id)
  const set = new Set(back)
  for (const [key, order] of Object.entries(LINKS)) {
    const kept = snap.links?.[key]
    if (!kept && !Array.isArray(doc[key])) continue
    doc[key] = [...rows(doc, key).filter(r => !set.has(r.billId)), ...(kept ?? []).filter(r => set.has(r.billId))].sort(order)
  }
  return back.length
}

// ---- duplicates -------------------------------------------------------------------------------------

const DAY_MS = 86_400_000

/** "12-40": a pair's name, the lower id first, as "Not duplicates" keeps it. */
export const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`)

/**
 * Bills that look entered twice: the same type, account (and, for a transfer, the same account it
 * goes to), currency and amount, within a day of each other, and not both recorded by the same
 * recurring rule, among the ledgers in use. [dismissed] holds the pairs marked "Not duplicates" (pairKey). Newest first:
 * [{a, b}], [a] the later.
 */
export function duplicatePairs(w, dismissed = new Set()) {
  const groups = new Map()
  for (const b of w.billsInUse) {
    const key = [b.type, b.accountId, b.type === TRANSFER ? b.toAccountId : '', b.currency, b.amountCents].join('|')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(b)
  }
  const pairs = []
  for (const list of groups.values()) {
    if (list.length < 2) continue
    // Newest first already (Wallet's order): each against the older ones within a day of it.
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && list[i].atMillis - list[j].atMillis <= DAY_MS; j++) {
        const [a, b] = [list[i], list[j]]
        if (a.recurringId !== null && a.recurringId === b.recurringId) continue
        if (dismissed.has(pairKey(a.id, b.id))) continue
        pairs.push({ a, b })
      }
    }
  }
  return pairs.sort((x, y) => y.a.atMillis - x.a.atMillis || y.a.id - x.a.id)
}

/** How much a bill holds worth keeping: a photo, a note, tags. */
const worth = (w, b) => (b.photo ? 4 : 0) + (b.note ? 2 : 0) + (w.tagIdsOf(b.id).length ? 1 : 0)

/** Which of a pair Merge keeps: the one with the photo and the note, else the one entered first. */
export function keeperOf(w, a, b) {
  const wa = worth(w, a)
  const wb = worth(w, b)
  if (wa !== wb) return wa > wb ? [a, b] : [b, a]
  return a.id < b.id ? [a, b] : [b, a]
}

/**
 * Merges bill [drop] into [keep] in [doc]: the kept one takes the other's photo and note when it has
 * none, and its tags too; the other goes, with every row naming it.
 */
export function mergeBills(doc, w, keepId, dropId) {
  const bills = rows(doc, 'bills')
  const keep = bills.find(r => r.id === keepId)
  const drop = bills.find(r => r.id === dropId)
  if (!keep || !drop || keepId === dropId) throw new EditProblem('gone')
  if (!keep.photo && drop.photo) keep.photo = drop.photo
  if (!String(keep.note ?? '').trim() && String(drop.note ?? '').trim()) keep.note = drop.note
  const tags = [...new Set([...w.tagIdsOf(keepId), ...w.tagIdsOf(dropId)])]
  putTags(doc, keepId, tags)
  dropBill(doc, dropId)
  return keepId
}

