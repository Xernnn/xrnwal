// Split bills and money between you and other people (docs/next.md part 3), as the editor and the
// people pages keep them: a bill's parts, each a category and an amount in the bill's currency, adding
// up to the bill; the shares people owe you of an expense you paid; Split evenly; what a person's
// Settle fills in; and how a bill's parts and shares are written into the copy (billParts,
// billShares), as the phone's Repository.saveBillParts and saveBillShares keep them. How each counts
// is lib/allocation.js's. Pure: the edits (lib/doc.js, lib/edits/people.js) and the views use it.

import { addProblems, EditProblem, rows } from './edits.js'
import { centsText, sumCents } from './money.js'
import { EXPENSE, INCOME, PERSON, TRANSFER } from './wallet.js'

addProblems({
  split: 'The parts come to more than the bill',
  shares: 'The shares come to more than the bill',
  person: 'Please enter a name'
})

/** [[categoryId, cents]] with the same category together, in the order first met, none of 0. */
export function cleanParts(parts) {
  const merged = new Map()
  for (const [id, cents] of parts ?? []) {
    const key = id ?? null
    merged.set(key, (merged.get(key) ?? 0) + cents)
  }
  return [...merged].filter(([, cents]) => cents !== 0)
}

/** [[personId, cents]] with the same person together, in the order first met, none of 0. */
export const cleanShares = shares => cleanParts(shares)

/** What is left to place of [amountCents] over [parts]: 0 once they add up to it. */
export const leftToPlace = (amountCents, parts) => amountCents - (parts ?? []).reduce((s, [, cents]) => s + (Number.isFinite(cents) ? cents : 0), 0)

/** The category a split bill keeps as its own: its largest part's, the first of equals. Null for none. */
export function mainCategory(parts) {
  let best = null
  for (const p of parts ?? []) if (best === null || p[1] > best[1]) best = p
  return best ? best[0] : null
}

// ---- a split as it is typed (data/BillSplit.kt; docs/cases/split-rest.json has the rules) ----

const centsOf = text => sumCents(text) ?? 0

/** With no rest the total is what the parts come to. */
const summed = s => (s.rest !== null ? s : { ...s, total: centsText(s.parts.reduce((sum, p) => sum + centsOf(p.text), 0)) })

/**
 * A bill of [categoryId] and [text] as typed, about to be split: {total, parts: [{categoryId, text}],
 * rest, chosen}. The rest part always holds the total less the others, so the parts add up by
 * themselves; chosen is the part typed into, null the total. With no total yet there is no rest.
 */
export const startSplit = (categoryId, text) => (centsOf(text) > 0
  ? { total: text, parts: [{ categoryId, text }], rest: 0, chosen: null }
  : { total: '0', parts: [{ categoryId, text: '0' }], rest: null, chosen: 0 })

/** A stored bill's [parts] ([[categoryId, cents]]), its largest the rest; null for a bill of one category. */
export function storedSplit(parts) {
  if (!parts?.length) return null
  const largest = parts.reduce((best, p, i) => (p[1] > parts[best][1] ? i : best), 0)
  return { total: centsText(parts.reduce((s, p) => s + p[1], 0)), parts: parts.map(([categoryId, cents]) => ({ categoryId, text: centsText(cents) })), rest: largest, chosen: null }
}

/** What each part holds, in cents; the rest's is below 0 while the others come to more than the bill. */
export function splitCents(s) {
  const typed = s.parts.map(p => centsOf(p.text))
  if (s.rest === null) return typed
  const others = typed.reduce((sum, c, i) => (i === s.rest ? sum : sum + c), 0)
  return typed.map((c, i) => (i === s.rest ? centsOf(s.total) - others : c))
}

/** Whether it can be saved: no part below 0. */
export const splitFits = s => splitCents(s).every(c => c >= 0)

/** What the keypad adds to: the chosen part's text, or the total's. */
export const splitTyping = s => (s.chosen === null ? s.total : s.chosen === s.rest ? centsText(Math.max(splitCents(s)[s.rest], 0)) : s.parts[s.chosen].text)

export const choosePart = (s, at) => ({ ...s, chosen: at })

/** The part of [categoryId] chosen, added at the end when there is none. */
export function pickPart(s, categoryId) {
  const at = s.parts.findIndex(p => p.categoryId === categoryId)
  return at >= 0 ? choosePart(s, at) : { ...s, parts: [...s.parts, { categoryId, text: '0' }], chosen: s.parts.length }
}

/** The chosen part given to another category, as one of its subcategories is picked. */
export const recategorise = (s, categoryId) => ({ ...s, parts: s.parts.map((p, i) => (i === s.chosen ? { ...p, categoryId } : p)) })

/** [text] typed into what is chosen; typed into the rest, the next part becomes the rest. */
export function typeSplit(s, text) {
  if (s.chosen === null || (s.rest !== null && s.parts.length === 1)) return { ...s, total: text, rest: s.rest ?? 0 }
  const parts = s.parts.map((p, i) => (i === s.chosen ? { ...p, text } : p))
  return s.chosen === s.rest ? { ...s, parts, rest: (s.chosen + 1) % parts.length } : summed({ ...s, parts })
}

/** Part [at] gone, its amount back in the rest. */
export function removePart(s, at) {
  const moved = i => (i === null || i === at ? null : i > at ? i - 1 : i)
  const parts = s.parts.filter((_, i) => i !== at)
  return summed({ ...s, parts, rest: s.rest === null ? null : moved(s.rest) ?? 0, chosen: s.rest === null && parts.length === 1 ? 0 : moved(s.chosen) })
}

/** What of a split bill is in [categories] (a Set), in its currency; null when none, or all of it, is. */
export function partIn(w, bill, categories) {
  const parts = bill.type === TRANSFER ? [] : w.partsOf(bill.id)
  const inside = parts.filter(([id]) => categories.has(id))
  return parts.length < 2 || !inside.length || inside.length === parts.length ? null : inside.reduce((s, [, c]) => s + c, 0)
}

/**
 * Split evenly: [amountCents] between you and [personIds], each person floor(amount / (n + 1)) and you
 * the cents left over. [[personId, cents]].
 */
export function evenShares(amountCents, personIds) {
  if (!personIds.length || !(amountCents > 0)) return personIds.map(id => [id, 0])
  const each = Math.floor(amountCents / (personIds.length + 1))
  return personIds.map(id => [id, each])
}

/** Whether a bill of [type] paid from [accountId] may have shares: an expense paid from one of your own accounts, or none. */
export const canShare = (w, type, accountId) => type === EXPENSE && !(accountId !== null && accountId !== undefined && w.personById.has(accountId))

/**
 * What a person's Settle fills the editor with: a transfer of what they owe, from them to your
 * [accountId] (they owe you), or from it to them (you owe them), in their currency. Null when
 * there is nothing to settle.
 */
export function settleFill(w, person, accountId) {
  const balance = w.balance(person)
  if (balance === 0) return null
  const owesYou = balance > 0
  return {
    type: TRANSFER,
    accountId: owesYou ? person.id : accountId,
    toAccountId: owesYou ? accountId : person.id,
    amountCents: Math.abs(balance),
    currency: person.currency,
    note: ''
  }
}

/** A person's balance in words: what they owe you, or you them. */
export const owesLabel = cents => (cents > 0 ? 'Owes you' : cents < 0 ? 'You owe' : 'Settled')

// ---- writing them (Repository.saveBillParts, saveBillShares) ----

/**
 * Bill [row] (as stored, after its fields are set) with [parts] and [shares] in place of its own,
 * by the rules the editor saves by:
 *
 * - A transfer has neither: any it had go.
 * - Parts (expense or income): those of 0 left out, the same category together. One left is a plain
 *   bill of that category; two or more must add up to the bill (EditProblem 'split'), and the bill's
 *   own category becomes the largest part's. A part's note stays when its category does.
 * - Shares (only on an expense not paid by a person): of people the wallet has, those of 0 left out,
 *   never below 0, and together no more than the bill (EditProblem 'shares'). An income, or a bill a
 *   person paid, has none.
 *
 * [parts] or [shares] undefined keeps the bill's own, checked again against it (an amount changed
 * under them). Rows go in bill then category (or person) order, as the phone writes them.
 */
export function putSplits(doc, row, { parts, shares } = {}) {
  const id = row.id
  const own = key => (Array.isArray(doc[key]) ? doc[key] : []).filter(r => r.billId === id)
  const kept = own('billParts')
  let list = parts === undefined ? kept.map(r => [r.categoryId ?? null, r.amountCents]) : parts
  let owed = shares === undefined ? own('billShares').map(r => [r.accountId, r.amountCents]) : shares
  if (row.type === TRANSFER) {
    list = []
    owed = []
  }
  const check = (pairs, problem) => {
    for (const [, cents] of pairs ?? []) {
      if (!Number.isSafeInteger(cents)) throw new EditProblem('large')
      if (cents < 0) throw new EditProblem(problem)
    }
  }
  check(list, 'split')
  check(owed, 'shares')
  list = cleanParts(list)
  if (list.length === 1) {
    row.categoryId = list[0][0]
    list = []
  } else if (list.length > 1) {
    if (leftToPlace(row.amountCents, list) !== 0) throw new EditProblem('split')
    row.categoryId = mainCategory(list)
  }
  const people = new Set(rows(doc, 'accounts').filter(a => a.kind === PERSON).map(a => a.id))
  const paidByPerson = row.accountId !== null && row.accountId !== undefined && people.has(row.accountId)
  owed = row.type === EXPENSE && !paidByPerson ? cleanShares(owed).filter(([pid]) => people.has(pid)) : []
  if (owed.reduce((s, [, cents]) => s + cents, 0) > row.amountCents) throw new EditProblem('shares')

  const notes = new Map(kept.map(r => [r.categoryId ?? null, r.note ?? '']))
  const partRows = list.map(([categoryId, amountCents]) => ({ billId: id, categoryId, amountCents, note: notes.get(categoryId) ?? '' }))
  const shareRows = owed.map(([accountId, amountCents]) => ({ billId: id, accountId, amountCents }))
  putRows(doc, 'billParts', id, partRows, 'categoryId')
  putRows(doc, 'billShares', id, shareRows, 'accountId')
}

/** [key]'s rows of bill [billId] in place of its own, in bill then [second] order; a copy without the list and nothing to add stays without. */
function putRows(doc, key, billId, list, second) {
  if (!Array.isArray(doc[key]) && !list.length) return
  const kept = rows(doc, key).filter(r => r.billId !== billId)
  kept.push(...list)
  kept.sort((a, b) => a.billId - b.billId || (a[second] ?? 0) - (b[second] ?? 0))
  doc[key] = kept
}

/** Whether a bill of [type] can be split: an expense or an income. */
export const canSplit = type => type === EXPENSE || type === INCOME
