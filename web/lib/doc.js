// The server's copy of the wallet, as the page reads and changes it. The copy is the phone's own
// backup format (app/.../data/Repository.kt, Backup); the page changes it a row at a time, as the
// phone's own pages do, and keeps everything else, keys it doesn't know included, as it came.

import { addBill, checkBill, putTags } from './bills.js'
import { EditProblem, PROBLEMS, handlerOf, removeWhere, rows, settingsOf } from './edits.js'
import './edits/index.js'
import { putSplits } from './splits.js'
import { centsOrNull, Dec } from './money.js'
import { browserMillis, browserOffset } from './periods.js'
import { TRANSFER, Wallet, billOf } from './wallet.js'

export { EditProblem, PROBLEMS }

/** The newest copy format the page understands, as the phone's BACKUP_VERSION. */
export const VERSION = 5

/** The lists copy version 4 added (docs/next.md, "New data"), each a table of the phone's. */
export const VERSION_4_LISTS = ['billParts', 'billShares', 'holdings', 'lots', 'valuations', 'prices', 'subscriptions', 'taxKinds', 'views']

/** The settings copy version 4 added. */
export const VERSION_4_SETTINGS = ['fyStartMonth', 'ratesAuto', 'ratesManual']

/**
 * Whether [doc] holds anything only copy version 4 has: a row of one of its lists, a tax label on a
 * bill or category, a person (an account of kind 2), or one of its settings. A phone from before it
 * would take such a copy marked 3 and send it back without them, so the page marks it 4, which that
 * phone refuses instead.
 */
export function usesVersion4(doc) {
  if (VERSION_4_LISTS.some(k => Array.isArray(doc[k]) && doc[k].length > 0)) return true
  const has = (key, test) => Array.isArray(doc[key]) && doc[key].some(r => r && test(r))
  if (has('bills', b => b.taxId != null) || has('categories', c => c.taxId != null) || has('accounts', a => a.kind === 2)) return true
  const s = settingsOf(doc)
  return VERSION_4_SETTINGS.some(k => k in s)
}

/**
 * Whether [doc] holds what only copy version 5 has: an archived ledger (docs/archived.md). A phone
 * from before it would read that ledger as in use and write it back without the field, so the page
 * marks such a copy 5, which that phone refuses. A ledger written `archived: false` loses nothing
 * there, and leaves the copy as it was.
 */
export function usesVersion5(doc) {
  return Array.isArray(doc.ledgers) && doc.ledgers.some(l => l && l.archived === true)
}

/** The oldest copy version that holds what [doc] holds, or null for any. */
export function neededVersion(doc) {
  return usesVersion5(doc) ? 5 : usesVersion4(doc) ? 4 : null
}

/**
 * Whether [text] holds a whole number a JavaScript number can't keep exactly. The phone's ids and
 * amounts are 64-bit; one past 2^53 would come back from the page a different number, so such a copy
 * is shown but never written.
 */
export function hasUnsafeNumber(text) {
  const limit = BigInt(Number.MAX_SAFE_INTEGER)
  let i = 0
  const n = text.length
  while (i < n) {
    const c = text[i]
    if (c === '"') {
      i++
      while (i < n && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      i++
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      let j = i + 1
      while (j < n && /[0-9.eE+-]/.test(text[j])) j++
      const token = text.slice(i, j)
      if (/^-?\d+$/.test(token)) {
        const v = BigInt(token)
        if (v > limit || v < -limit) return true
      } else if (/[eE]/.test(token) && Number.isInteger(Number(token)) && Math.abs(Number(token)) > Number.MAX_SAFE_INTEGER) {
        return true
      }
      i = j
    } else {
      i++
    }
  }
  return false
}

/** What stops the page from writing this copy, or null. */
export function readOnlyReason(doc, text) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.bills)) return 'empty'
  if ((doc.version ?? VERSION) > VERSION) return 'newer'
  if (text && hasUnsafeNumber(text)) return 'numbers'
  if (typeof doc.settings !== 'string') return 'settings'
  try {
    JSON.parse(doc.settings)
  } catch {
    return 'settings'
  }
  return null
}

// ---- the page's edits -------------------------------------------------------------------------
//
// An edit is kept as what the owner did, not as the copy it made, so it can be done again on a newer
// copy when another device wrote first (a 412): a new bill, the fields changed on one, a delete, or
// any kind another part of the page registered (lib/edits.js), or a batch of them done together.

/**
 * The editor's fields for [bill]: type, category, accounts, amount, currency, fee, note, ledger,
 * whether it counts in the budget, its photo, its day and minute where it was entered, its tags, and
 * its parts and shares ([[categoryId, cents]], [[personId, cents]], in its currency).
 */
export function formOf(wallet, bill) {
  return {
    parts: wallet.partsOf(bill.id).map(([id, cents]) => [id, cents]),
    shares: wallet.sharesOf(bill.id).map(([id, cents]) => [id, cents]),
    type: bill.type,
    categoryId: bill.categoryId,
    accountId: bill.accountId,
    toAccountId: bill.toAccountId,
    amountCents: bill.amountCents,
    currency: bill.currency,
    feeCents: bill.feeCents,
    note: bill.note,
    ledgerId: bill.ledgerId,
    inBudget: bill.inBudget,
    photo: bill.photo ?? null,
    when: null, // null: the bill keeps its moment; {day, minutes} to move it
    tagIds: [...wallet.tagIdsOf(bill.id)].sort((a, b) => a - b),
    taxId: bill.taxId ?? null // its tax label (docs/next.md part 4)
  }
}

const FIELDS = ['type', 'categoryId', 'accountId', 'toAccountId', 'amountCents', 'currency', 'feeCents', 'note', 'ledgerId', 'inBudget', 'photo', 'taxId']

/** The fields of [after] that differ from [before]: what an edit changes. */
export function changes(before, after) {
  const out = {}
  for (const k of FIELDS) if (k in after && after[k] !== before[k]) out[k] = after[k]
  if (after.when) out.when = after.when
  const a = [...after.tagIds].sort((x, y) => x - y)
  if (a.join(',') !== [...before.tagIds].sort((x, y) => x - y).join(',')) out.tagIds = a
  for (const k of ['parts', 'shares']) {
    if (after[k] !== undefined && pairsKey(after[k]) !== pairsKey(before[k])) out[k] = after[k].map(([id, cents]) => [id, cents])
  }
  return out
}

/** Pairs ([id, cents]) as one text, whatever order they are in: none and an empty list read the same. */
const pairsKey = list => JSON.stringify([...(list ?? [])].filter(([, cents]) => cents !== 0).sort((x, y) => (x[0] ?? -1) - (y[0] ?? -1) || x[1] - y[1]))

/** A JSON copy: the edits never touch the copy they were given. */
const copyOf = doc => JSON.parse(JSON.stringify(doc))

/**
 * [doc] with [edit] done to it, as the phone would save it: {kind: 'add', form, at, id?} ([id] from
 * freshId, the same each time one new bill is sent, so a try whose answer was lost doesn't leave a
 * second one), {kind: 'update', id, changed}, {kind: 'delete', id}, {kind: 'restore', row, tagIds, parts?, shares?} (Undo after a
 * delete, with the bill's billParts and billShares rows as they were), {kind:
 * 'batch', edits} (each in turn, all or nothing), or a kind registered in lib/edits.js. The bills stay
 * in id order and the bill tags in bill then tag order, as the phone writes them; every other row and
 * key is left as it was. A copy marked older than what it comes to hold is marked the version that
 * holds it ([neededVersion]): 4 for what only version 4 has ([usesVersion4]), 5 for an archived ledger
 * ([usesVersion5]); never lower. Returns {doc, id}: the id of the row made or changed (a batch's last).
 */
export function applyEdit(doc, edit, now = Date.now()) {
  const out = copyOf(doc)
  const id = doEdit(out, edit, now)
  const needed = neededVersion(out)
  if (needed !== null && (out.version ?? 3) < needed) out.version = needed
  return { doc: out, id }
}

function doEdit(out, edit, now) {
  if (edit.kind === 'batch') {
    let id
    for (const e of edit.edits) id = doEdit(out, e, now)
    return id
  }
  // Sent before, and the answer lost: the bill that got here goes, for what the page says now.
  if (edit.kind === 'add' && (out.bills ?? []).some(r => r.id === edit.id)) doEdit(out, { kind: 'delete', id: edit.id }, now)
  const wallet = new Wallet(out)
  const bills = rows(out, 'bills')
  rows(out, 'billTags')
  if (edit.kind === 'delete') {
    const at = bills.findIndex(r => r.id === edit.id)
    if (at < 0) throw new EditProblem('gone')
    bills.splice(at, 1)
    out.billTags = out.billTags.filter(t => t.billId !== edit.id)
    // As the phone's Repository.deleteBill: its parts and shares go with it.
    removeWhere(out, 'billParts', r => r.billId === edit.id)
    removeWhere(out, 'billShares', r => r.billId === edit.id)
    return edit.id
  }
  if (edit.kind === 'restore') {
    // A deleted bill put back as it was, as the phone's Undo does: its own id, if no other took it.
    if (bills.some(r => r.id === edit.row.id)) throw new EditProblem('taken')
    bills.push(copyOf(edit.row))
    bills.sort((a, b) => a.id - b.id)
    putTags(out, edit.row.id, edit.tagIds ?? [])
    if (edit.parts?.length) putRowsOf(out, 'billParts', edit.row.id, edit.parts, 'categoryId')
    if (edit.shares?.length) putRowsOf(out, 'billShares', edit.row.id, edit.shares, 'accountId')
    return edit.row.id
  }
  if (edit.kind === 'add') {
    const form = edit.form
    // Not moved: the moment the editor opened, as the phone's page keeps the time it opened at.
    const atMillis = form.when ? browserMillis(form.when.day, form.when.minutes) : edit.at ?? now
    const id = addBill(out, wallet, { ...form, atMillis }, form.tagIds ?? [], { id: edit.id })
    if (form.parts?.length || form.shares?.length) putSplits(out, bills.find(r => r.id === id), { parts: form.parts ?? [], shares: form.shares ?? [] })
    return id
  }
  if (edit.kind === 'update') {
    const at = bills.findIndex(r => r.id === edit.id)
    if (at < 0) throw new EditProblem('gone')
    const raw = bills[at]
    const before = billOf(raw)
    const c = edit.changed
    const row = { ...raw }
    for (const k of FIELDS) if (k in c) row[k] = k === 'note' ? String(c[k]).trim() : c[k]
    const type = row.type
    // As the phone's draft(): a transfer has no category, the others no second account and no fee.
    if (type === TRANSFER) {
      row.categoryId = null
    } else {
      row.toAccountId = null
      row.feeCents = 0
    }
    // A tax label (Bill.taxId); a transfer has none, nor one deleted meanwhile. None: null where the bill
    // had the field (a change can't take one out of a row), else left out (lib/edits/tax.js).
    if (type === TRANSFER || row.taxId === null || !(out.taxKinds ?? []).some(t => t.id === row.taxId)) {
      if (Object.hasOwn(raw, 'taxId')) row.taxId = null
      else delete row.taxId
    }
    // The rate the editor worked out (its day's, or one typed: lib/rates.js's editorRate), else
    // today's for a new currency, as the phone's draft() values it.
    if (typeof c.rate === 'number' && Number.isFinite(c.rate) && c.rate > 0) row.rate = c.rate
    else if ('currency' in c && c.currency !== before.currency) row.rate = wallet.rate(c.currency)
    if (c.when) {
      row.atMillis = browserMillis(c.when.day, c.when.minutes)
      row.offsetSeconds = browserOffset(row.atMillis)
    }
    const after = billOf(row)
    // What lands in an account in another currency, as the phone's Save works it out every time: kept
    // (scaled to a new amount) while type, currency and account stay, fixed now when the bill had none.
    row.toAmountCents = wallet.fixedAmount(after, before)
    checkBill(wallet, billOf(row), 'ledgerId' in c)
    bills[at] = row
    if (c.tagIds) putTags(out, edit.id, c.tagIds)
    // Its parts and shares, as changed, or its own checked again: a transfer has none, a bill a person
    // paid no shares, and parts must still add up to an amount changed under them.
    putSplits(out, row, { parts: c.parts, shares: c.shares })
    return edit.id
  }
  const handler = handlerOf(edit.kind)
  if (!handler) throw new Error(`unknown edit ${edit.kind}`)
  let current = null
  const ctx = {
    now,
    // Worked out again whenever the copy has changed since it was last asked for.
    wallet: () => {
      const text = JSON.stringify(out)
      if (!current || current.text !== text) current = { text, wallet: new Wallet(out) }
      return current.wallet
    }
  }
  return handler(out, edit, ctx)
}

/** [list]'s rows of bill [billId] in place of its own, in bill then [second] order, as the phone writes them. */
function putRowsOf(doc, key, billId, list, second) {
  const kept = rows(doc, key).filter(r => r.billId !== billId)
  for (const r of list) kept.push({ ...copyOf(r), billId })
  kept.sort((a, b) => a.billId - b.billId || a[second] - b[second])
  doc[key] = kept
}

/** A fee typed in the bill's currency, as the phone reads one: nothing it can read is no fee. */
export function feeCents(text, parse) {
  return parse(text) ?? 0
}

/** The keypad's sum as cents, or the problem the phone names. */
export function amountOf(text, evaluate) {
  const value = evaluate(text)
  const cents = value ? centsOrNull(value) : null
  if (cents === null && value !== null) return { problem: 'large' }
  if (cents === null || cents <= 0) return { problem: 'amount' }
  return { cents }
}

export { Dec }
