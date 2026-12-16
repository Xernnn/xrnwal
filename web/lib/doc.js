// The server's copy of the wallet, as the page reads and changes it. The copy is the phone's own
// backup format (app/.../data/Repository.kt, Backup); the page changes only the bills and their tags,
// a row at a time, and keeps everything else, keys it doesn't know included, as it came.

import { centsOrNull, Dec } from './money.js'
import { browserMillis, browserOffset } from './periods.js'
import { TRANSFER, Wallet, billOf } from './wallet.js'

/** The newest copy format the page understands, as the phone's BACKUP_VERSION. */
export const VERSION = 3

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
// copy when another device wrote first (a 412): a new bill, the fields changed on one, or a delete.

/**
 * The editor's fields for [bill]: type, category, accounts, amount, currency, fee, note, ledger,
 * whether it counts in the budget, its day and minute where it was entered, and its tags.
 */
export function formOf(wallet, bill) {
  return {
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
    when: null, // null: the bill keeps its moment; {day, minutes} to move it
    tagIds: [...wallet.tagIdsOf(bill.id)].sort((a, b) => a - b)
  }
}

const FIELDS = ['type', 'categoryId', 'accountId', 'toAccountId', 'amountCents', 'currency', 'feeCents', 'note', 'ledgerId', 'inBudget']

/** The fields of [after] that differ from [before]: what an edit changes. */
export function changes(before, after) {
  const out = {}
  for (const k of FIELDS) if (after[k] !== before[k]) out[k] = after[k]
  if (after.when) out.when = after.when
  const a = [...after.tagIds].sort((x, y) => x - y)
  if (a.join(',') !== [...before.tagIds].sort((x, y) => x - y).join(',')) out.tagIds = a
  return out
}

export class EditProblem extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

/** A JSON copy: the edits never touch the copy they were given. */
const copyOf = doc => JSON.parse(JSON.stringify(doc))

/**
 * [doc] with [edit] done to it, as the phone would save it: {kind: 'add', form, at}, {kind: 'update',
 * id, changed}, {kind: 'delete', id} or {kind: 'restore', row, tagIds} (Undo after a delete). The
 * bills stay in id order and the bill tags in bill then tag order, as the phone writes them; every
 * other row and key is left as it was.
 */
export function applyEdit(doc, edit, now = Date.now()) {
  const out = copyOf(doc)
  const wallet = new Wallet(out)
  const bills = out.bills
  if (!Array.isArray(out.billTags)) out.billTags = []
  if (edit.kind === 'delete') {
    const at = bills.findIndex(r => r.id === edit.id)
    if (at < 0) throw new EditProblem('gone')
    bills.splice(at, 1)
    out.billTags = out.billTags.filter(t => t.billId !== edit.id)
    return { doc: out, id: edit.id }
  }
  if (edit.kind === 'restore') {
    // A deleted bill put back as it was, as the phone's Undo does: its own id, if no other took it.
    if (bills.some(r => r.id === edit.row.id)) throw new EditProblem('taken')
    bills.push(copyOf(edit.row))
    bills.sort((a, b) => a.id - b.id)
    putTags(out, edit.row.id, edit.tagIds ?? [])
    return { doc: out, id: edit.row.id }
  }
  if (edit.kind === 'add') {
    const form = edit.form
    const id = bills.reduce((m, r) => Math.max(m, typeof r.id === 'number' ? r.id : 0), 0) + 1
    // Not moved: the moment the editor opened, as the phone's page keeps the time it opened at.
    const atMillis = form.when ? browserMillis(form.when.day, form.when.minutes) : edit.at ?? now
    const draft = {
      id,
      ledgerId: form.ledgerId,
      type: form.type,
      categoryId: form.type === TRANSFER ? null : form.categoryId ?? null,
      accountId: form.accountId ?? null,
      toAccountId: form.type === TRANSFER ? form.toAccountId ?? null : null,
      amountCents: form.amountCents,
      currency: form.currency,
      rate: wallet.rate(form.currency),
      feeCents: form.type === TRANSFER ? form.feeCents ?? 0 : 0,
      toAmountCents: null,
      note: String(form.note ?? '').trim(),
      photo: null,
      atMillis,
      inBudget: form.inBudget ?? true,
      recurringId: null,
      offsetSeconds: browserOffset(atMillis)
    }
    draft.toAmountCents = wallet.fixedAmount(draft)
    check(wallet, draft)
    bills.push(draft)
    bills.sort((a, b) => a.id - b.id)
    putTags(out, id, form.tagIds ?? [])
    return { doc: out, id }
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
    if ('currency' in c && c.currency !== before.currency) row.rate = wallet.rate(c.currency)
    if (c.when) {
      row.atMillis = browserMillis(c.when.day, c.when.minutes)
      row.offsetSeconds = browserOffset(row.atMillis)
    }
    const after = billOf(row)
    // What lands in an account in another currency is fixed again only when what decides it changed.
    if (['type', 'accountId', 'toAccountId', 'amountCents', 'currency'].some(k => k in c)) {
      row.toAmountCents = wallet.fixedAmount(after, before)
    }
    check(wallet, billOf(row), 'ledgerId' in c)
    bills[at] = row
    if (c.tagIds) putTags(out, edit.id, c.tagIds)
    return { doc: out, id: edit.id }
  }
  throw new Error(`unknown edit ${edit.kind}`)
}

function putTags(doc, billId, tagIds) {
  const kept = doc.billTags.filter(t => t.billId !== billId)
  const wallet = new Set((doc.tags ?? []).map(t => t.id))
  for (const tagId of [...new Set(tagIds)]) if (wallet.has(tagId)) kept.push({ billId, tagId })
  kept.sort((a, b) => a.billId - b.billId || a.tagId - b.tagId)
  doc.billTags = kept
}

/** What the phone's Save refuses, as it words it. */
function check(wallet, bill, ledger = true) {
  if (!(bill.amountCents > 0)) throw new EditProblem('amount')
  if (!Number.isSafeInteger(bill.amountCents) || (bill.toAmountCents !== null && !Number.isSafeInteger(bill.toAmountCents))) throw new EditProblem('large')
  if (bill.type === TRANSFER) {
    if (bill.accountId === null || bill.toAccountId === null) throw new EditProblem('accounts')
    if (bill.accountId === bill.toAccountId) throw new EditProblem('same')
  }
  if (ledger && !wallet.ledgerById.has(bill.ledgerId)) throw new EditProblem('ledger')
}

export const PROBLEMS = {
  amount: 'Please enter the amount',
  large: 'That amount is too large',
  accounts: 'Please select an account',
  same: 'Choose two different accounts',
  ledger: 'No ledger',
  gone: 'This bill was deleted on another device',
  taken: 'Another bill has its place now'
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
