// The page's edits beyond a single bill: every other table and the settings. An edit is kept as what
// the owner did ({kind, ...}), never as the copy it made, so lib/api.js's commit can do it again on a
// newer copy when another device wrote first. Each part of the page registers its own kinds here
// (lib/edits/*.js); lib/doc.js's applyEdit hands any kind it doesn't know to them.
//
// A handler gets a copy of the document it may change in place, the edit, and a context:
//   handler(doc, edit, ctx) -> the id of the row it made or changed, or undefined
//   ctx.wallet()  the wallet as the copy stands at that moment (worked out again after each change)
//   ctx.now       the moment the edit is being done, in milliseconds
// It throws EditProblem(code) for what the phone's own page would refuse; PROBLEMS words each code.

export class EditProblem extends Error {
  constructor(code, detail = null) {
    super(code)
    this.code = code
    this.detail = detail
  }
}

/** What each refusal reads as, as the phone words it. Parts of the page add theirs. */
export const PROBLEMS = {
  amount: 'Please enter the amount',
  large: 'That amount is too large',
  accounts: 'Please select an account',
  same: 'Choose two different accounts',
  ledger: 'No ledger',
  gone: 'This was deleted on another device',
  taken: 'Another bill has its place now',
  name: 'Please enter a name'
}

export function addProblems(more) {
  Object.assign(PROBLEMS, more)
}

const HANDLERS = new Map()

/** Registers [kind]; a second registration of the same kind is a mistake in the page. */
export function registerEdit(kind, handler) {
  if (HANDLERS.has(kind)) throw new Error(`edit ${kind} registered twice`)
  HANDLERS.set(kind, handler)
}

export const handlerOf = kind => HANDLERS.get(kind) ?? null

// ---- helpers for handlers ---------------------------------------------------------------------

/** [doc]'s list under [key], made when the copy has none (an older phone's copy may lack one). */
export function rows(doc, key) {
  if (!Array.isArray(doc[key])) doc[key] = []
  return doc[key]
}

/** One past the largest id of [list]: for a row nothing else names (see freshId). */
export const nextId = list => list.reduce((m, r) => Math.max(m, typeof r.id === 'number' ? r.id : 0), 0) + 1

const named = (list, ...keys) => (Array.isArray(list) ? list : []).flatMap(r => keys.map(k => r?.[k]))
const namedInText = (list, key) => (Array.isArray(list) ? list : []).flatMap(r => String(r?.[key] ?? '').split(',').map(t => Number(t.trim())))

/**
 * The ids each table's rows are named by elsewhere. The phone deletes a row and leaves these as they
 * are (a deleted account's plans, rules, templates and shops keep its id, and read it as gone), and
 * its counter (AUTOINCREMENT) never gives an id out twice. So a new row must not take an id that is
 * still named anywhere, or what named the old row would come back to life on it.
 */
const NAMED = {
  accounts: d => [...named(d.bills, 'accountId', 'toAccountId'), ...named(d.adjustments, 'accountId'), ...named(d.recurring, 'accountId', 'toAccountId'),
    ...named(d.plans, 'accountId', 'fromAccountId'), ...named(d.deposits, 'fromAccountId'), ...named(d.templates, 'accountId', 'toAccountId'),
    ...named(d.shops, 'otherAccountId'), settingsOf(d).lastAccountId],
  categories: d => [...named(d.categories, 'parentId'), ...named(d.bills, 'categoryId'), ...named(d.recurring, 'categoryId'), ...named(d.templates, 'categoryId'),
    ...named(d.budgets, 'categoryId'), ...namedInText(d.shops, 'recent')],
  tags: d => [...named(d.billTags, 'tagId'), ...namedInText(d.recurring, 'tagIds'), ...namedInText(d.templates, 'tagIds'), ...namedInText(d.shops, 'tagIds')],
  recurring: d => named(d.bills, 'recurringId'),
  ledgers: d => [...named(d.bills, 'ledgerId'), ...named(d.recurring, 'ledgerId'), settingsOf(d).homeLedger, settingsOf(d).activeLedger],
  plans: d => named(d.deposits, 'planId'),
  checklists: d => named(d.checklistItems, 'checklistId'),
  bills: d => named(d.billTags, 'billId')
}

/** The id a new row of [doc]'s [key] takes: past every id the table holds and every id that names one of its rows. */
export function freshId(doc, key) {
  let top = 0
  const see = v => {
    if (Number.isSafeInteger(v) && v > top) top = v
  }
  for (const r of rows(doc, key)) see(r.id)
  for (const v of NAMED[key]?.(doc) ?? []) see(v)
  return top + 1
}

/** The row of [list] with [id], or EditProblem('gone'). */
export function rowOf(list, id) {
  const row = list.find(r => r.id === id)
  if (!row) throw new EditProblem('gone')
  return row
}

/** Rows in id order, as the phone writes every table but the rates (by code) and bill tags. */
export const byId = list => list.sort((a, b) => a.id - b.id)

/** Adds [row] to [doc]'s [key] under the next id and returns that id. */
export function insert(doc, key, row) {
  const list = rows(doc, key)
  const id = freshId(doc, key)
  list.push({ ...row, id })
  byId(list)
  return id
}

/** Changes the fields of [changed] on row [id] of [key]; keys of the row the page doesn't know stay. */
export function update(doc, key, id, changed) {
  const row = rowOf(rows(doc, key), id)
  Object.assign(row, changed)
  return id
}

/** Removes row [id] from [key]; nothing when it is already gone. */
export function remove(doc, key, id) {
  const list = rows(doc, key)
  const at = list.findIndex(r => r.id === id)
  if (at >= 0) list.splice(at, 1)
}

/**
 * The next sort place in [list], one past the largest: a new account, category, tag or ledger goes
 * last, as the phone's editors put them.
 */
export const nextSort = list => list.reduce((m, r) => Math.max(m, typeof r.sort === 'number' ? r.sort : -1), -1) + 1

/** Gives [ids] the sort places 0, 1, 2... in that order, leaving rows not named where they were. */
export function reorder(list, ids) {
  ids.forEach((id, i) => {
    const row = list.find(r => r.id === id)
    if (row) row.sort = i
  })
}

/** The settings of [doc], read. */
export function settingsOf(doc) {
  try {
    const s = JSON.parse(doc.settings)
    return s && typeof s === 'object' ? s : {}
  } catch {
    return {}
  }
}

/**
 * Writes [changed] into [doc]'s settings, keeping every key the page doesn't know. A value of
 * undefined takes the key out, as the phone leaves rolloverFrom out while rollover is off.
 */
export function putSettings(doc, changed) {
  const s = settingsOf(doc)
  for (const [k, v] of Object.entries(changed)) {
    if (v === undefined) delete s[k]
    else s[k] = v
  }
  doc.settings = JSON.stringify(s)
}

/** A trimmed name, or EditProblem('name') for an empty one. */
export function nameOf(text) {
  const name = String(text ?? '').trim()
  if (!name) throw new EditProblem('name')
  return name
}

/** Whole cents a JavaScript number keeps exactly, or EditProblem('large'). */
export function safeCents(cents) {
  if (!Number.isSafeInteger(cents)) throw new EditProblem('large')
  return cents
}
