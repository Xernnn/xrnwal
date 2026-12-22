// The Filter page's query (ui/Assist.kt's BillQuery, searchTerms, matchesQuery, AMOUNT_PRESETS,
// typedAmount, FilterScreen): every bill, narrowed by words, bill type, category, ledger, account,
// tags, an amount in the base currency and a span of days. Pure: views/filter.js draws it.

import { fromCents, parseMoney, wholeUnits } from './money.js'
import { isoDay, parseIsoDay } from './periods.js'
import { baseCents, billDay, EXPENSE, INCOME, searchTerms, TRANSFER } from './wallet.js'

export { searchTerms }

/** Bill type's choices, as the Filter names them (BILL_TYPES). */
export const BILL_TYPES = [[EXPENSE, 'Expenses'], [INCOME, 'Income'], [TRANSFER, 'Transfer']]

/**
 * The amount presets, in whole units of the base currency (AMOUNT_PRESETS). Each begins where the
 * one before ends, both ends counted: 199.50 was in neither of the older 0-199 and 200-499.
 */
export const AMOUNT_PRESETS = [[0, 200], [200, 500], [500, 1000], [1000, 1500], [1500, 3000], [3000, 10000]]

/** A query that keeps every bill (BillQuery()). */
export const emptyQuery = () => ({ text: '', types: [], categories: [], ledgers: [], accounts: [], tags: [], minCents: null, maxCents: null, start: null, end: null, taxKinds: [] })

/** Whether [q] narrows anything: the phone's `query != BillQuery()`, which offers Reset. */
export function isEmptyQuery(q) {
  const e = emptyQuery()
  // A query kept before a list was added (a saved view's) lacks it: none chosen.
  return Object.keys(e).every(k => (Array.isArray(e[k]) ? (q[k] ?? []).length === 0 : q[k] === e[k]))
}

/** How many of the filters (not the words) are set, for the narrow window's pills. */
export function filtersSet(q) {
  return ['types', 'categories', 'ledgers', 'accounts', 'tags', 'taxKinds'].filter(k => (q[k] ?? []).length).length +
    (q.minCents !== null || q.maxCents !== null ? 1 : 0) + (q.start !== null || q.end !== null ? 1 : 0)
}

/** What a bill's words are matched against: its category and that category's parent, note, tags and amount with either mark. */
function haystack(w, bill) {
  const amount = fromCents(bill.amountCents).stripped().plain()
  return [w.categoryLabel(bill.categoryId), w.topCategory(bill.categoryId)?.name ?? '', bill.note, ...w.tagsOf(bill.id).map(t => t.name), amount, amount.replace('.', ',')]
    .map(s => String(s ?? '').toLowerCase())
}

/** A bill matches when any term is found in its category, note, tags or amount (matchesQuery). */
export function matchesQuery(w, bill, terms) {
  if (!terms.length) return true
  const hay = haystack(w, bill)
  return terms.some(t => hay.some(h => h.includes(t)))
}

/** The categories [q] is of, with their subcategories. */
export function chosenCategories(w, q) {
  const chosen = new Set(q.categories)
  const cats = new Set(chosen)
  for (const c of w.categories) if (c.parentId !== null && chosen.has(c.parentId)) cats.add(c.id)
  return cats
}

/**
 * The bills [q] keeps, newest first (BillQuery.apply): every bill of every ledger in use, future ones
 * too, or of the ledgers chosen, archived or not (docs/archived.md). A category takes its subcategories with it; an account matches either side of a transfer; tags
 * match any one; the amount is the bill's in the base currency, both ends counted; the days are the
 * bills' own.
 */
export function applyQuery(w, q) {
  const terms = searchTerms(q.text)
  const cats = chosenCategories(w, q)
  const types = new Set(q.types)
  const ledgers = new Set(q.ledgers)
  const accounts = new Set(q.accounts)
  const tags = new Set(q.tags)
  const taxKinds = new Set(q.taxKinds ?? []) // tax labels (docs/next.md part 4): a bill with one of them
  return (ledgers.size ? w.bills : w.billsInUse).filter(b => {
    if (types.size && !types.has(b.type)) return false
    // A split bill is found by any of its parts' categories.
    if (cats.size && !cats.has(b.categoryId) && !w.partsOf(b.id).some(([id]) => cats.has(id))) return false
    if (ledgers.size && !ledgers.has(b.ledgerId)) return false
    if (accounts.size && !accounts.has(b.accountId) && !accounts.has(b.toAccountId)) return false
    if (tags.size && !w.tagIdsOf(b.id).some(t => tags.has(t))) return false
    if (taxKinds.size && !taxKinds.has(b.taxId)) return false
    const cents = baseCents(b)
    if (q.minCents !== null && cents < q.minCents) return false
    if (q.maxCents !== null && cents > q.maxCents) return false
    const day = billDay(b)
    if (q.start !== null && day < q.start) return false
    if (q.end !== null && day > q.end) return false
    return matchesQuery(w, b, terms)
  })
}

// ---- the choices ----------------------------------------------------------------------------------

/** Category's choices: the top-level categories, expenses' before income's (DropPanel), archived ones too. */
export function categoryChoices(w) {
  return w.categories.filter(c => c.parentId === null).map((c, i) => [c, i]).sort((a, b) => a[0].type - b[0].type || a[1] - b[1]).map(([c]) => c)
}

/** A filter's amount as it is typed: no zeros after the cents, the owner's decimal mark (typedAmount). */
export const typedAmount = (cents, decimalMark) => fromCents(cents).stripped().plain().replace('.', decimalMark)

/** An amount typed in a filter, read as every amount is (Format.parse), or null for none. */
export const readAmount = (text, w) => parseMoney(text, w.format.decimal, wholeUnits(w.base))

/** The preset [q]'s amount is, or -1. */
export const presetOf = q => AMOUNT_PRESETS.findIndex(([a, b]) => q.minCents === a * 100 && q.maxCents === b * 100)

/** "0-200", as a preset's pill reads. */
export const presetLabel = ([a, b]) => `${a}-${b}`

/** A chosen id in or out of [list], kept in the choices' order where it can be. */
export function toggled(list, id) {
  return list.includes(id) ? list.filter(x => x !== id) : [...list, id]
}

// ---- the page's address ---------------------------------------------------------------------------

const LISTS = { type: 'types', category: 'categories', ledger: 'ledgers', account: 'accounts', tag: 'tags', tax: 'taxKinds' }

/**
 * #/filter/q=coffee/type=0/category=4/tax=7/from=2026-11-01/to=2026-11-30: the query another page opens
 * the Filter with (the phone's filter?category=&start=&end=&type=). The words are percent-encoded;
 * a list may repeat its key. A category of 0 is none, as the phone's Reports sends for Uncategorised.
 */
export function filterHash(q) {
  const parts = []
  if (q.text) parts.push(`q=${encodeURIComponent(q.text)}`)
  for (const [key, list] of Object.entries(LISTS)) for (const id of q[list] ?? []) parts.push(`${key}=${id}`)
  if (q.minCents !== null) parts.push(`min=${q.minCents}`)
  if (q.maxCents !== null) parts.push(`max=${q.maxCents}`)
  if (q.start !== null) parts.push(`from=${isoDay(q.start)}`)
  if (q.end !== null) parts.push(`to=${isoDay(q.end)}`)
  return ['#/filter', ...parts].join('/')
}

/** The query the address's parts (already decoded by the router) ask for; null when there are none. */
export function queryOfArgs(args) {
  if (!args.length) return null
  const q = emptyQuery()
  for (const part of args) {
    const at = part.indexOf('=')
    if (at < 0) continue
    const key = part.slice(0, at)
    const value = part.slice(at + 1)
    const n = Number(value)
    if (key === 'q') q.text = value
    else if (key in LISTS) {
      if (Number.isSafeInteger(n) && !(key === 'category' && n === 0) && !q[LISTS[key]].includes(n)) q[LISTS[key]].push(n)
    } else if (key === 'min' || key === 'max') {
      if (Number.isSafeInteger(n) && n >= 0) q[key === 'min' ? 'minCents' : 'maxCents'] = n
    } else if (key === 'from' || key === 'to') {
      // A real date only: 2026-13-40 would roll over into another.
      const day = parseIsoDay(value)
      if (day !== null && isoDay(day) === value) q[key === 'from' ? 'start' : 'end'] = day
    }
  }
  return q
}
