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

/** Every kind registered so far: for the tests that check each one (lib/changes.js's round trip). */
export const registeredKinds = () => [...HANDLERS.keys()]

// ---- helpers for handlers ---------------------------------------------------------------------

/** [doc]'s list under [key], made when the copy has none (an older phone's copy may lack one). */
export function rows(doc, key) {
  if (!Array.isArray(doc[key])) doc[key] = []
  return doc[key]
}

// ---- ids ----
//
// From copy version 4 a new row's id is the milliseconds since 2026-01-01 times 128 plus a random 0 to
// 127, or one past the last id this page gave when that isn't above it (docs/next.md, "New data"; the
// phone's data/Ids.kt). Two devices can add rows at once without asking the server, ids keep their
// order in time, a century of them stays below 2^49, which a JavaScript number holds exactly, and
// none is given twice. Ids from before stay as they are. As on the phone, none is made below 2^32,
// far past any id the phone's old counter reached, even with a clock set before 2026.

export const ID_EPOCH = Date.UTC(2026, 0, 1)
export const ID_SPREAD = 128
export const ID_FLOOR = 2 ** 32

/** A maker of ids by the rule above, counting on from its own last one. [clock] and [random] are for tests. */
export function idMaker(clock = Date.now, random = Math.random) {
  let last = 0
  const next = () => {
    const made = Math.max((clock() - ID_EPOCH) * ID_SPREAD + Math.floor(random() * ID_SPREAD), ID_FLOOR)
    last = made > last ? made : last + 1
    return last
  }
  return {
    next,
    /** A new id past [top] as well, which every one made after it is then past too. */
    past(top) {
      const id = next()
      if (id > top) return id
      last = top + 1
      return last
    }
  }
}

const ids = idMaker()

/** A new id: what a row the page makes takes, unless its table needs one past its own (freshId, nextId). */
export const newId = () => ids.next()

/** A new id for a row of [list] (see freshId): a [newId], and past every id [list] holds. */
export const nextId = list => ids.past(list.reduce((m, r) => (Number.isSafeInteger(r.id) && r.id > m ? r.id : m), 0))

const named = (list, ...keys) => (Array.isArray(list) ? list : []).flatMap(r => keys.map(k => r?.[k]))
const namedInText = (list, key) => (Array.isArray(list) ? list : []).flatMap(r => String(r?.[key] ?? '').split(',').map(t => Number(t.trim())))

/**
 * The ids each table's rows are named by elsewhere. The phone deletes a row and leaves these as they
 * are (a deleted account's plans, rules, templates and shops keep its id, and read it as gone), and
 * its counter (AUTOINCREMENT) never gives an id out twice. So a new row must not take an id that is
 * still named anywhere, or what named the old row would come back to life on it.
 */
const NAMED = {
  accounts: d => [...named(d.bills, 'accountId', 'toAccountId'), ...named(d.adjustments, 'accountId'), ...named(d.recurring, 'accountId', 'toAccountId'), ...named(d.billShares, 'accountId'),
    ...named(d.plans, 'accountId', 'fromAccountId'), ...named(d.deposits, 'fromAccountId'), ...named(d.templates, 'accountId', 'toAccountId'),
    ...named(d.shops, 'otherAccountId'), settingsOf(d).lastAccountId],
  categories: d => [...named(d.categories, 'parentId'), ...named(d.bills, 'categoryId'), ...named(d.recurring, 'categoryId'), ...named(d.templates, 'categoryId'),
    ...named(d.budgets, 'categoryId'), ...namedInText(d.shops, 'recent'), ...named(d.billParts, 'categoryId'), ...named(d.subscriptions, 'categoryId')],
  tags: d => [...named(d.billTags, 'tagId'), ...namedInText(d.recurring, 'tagIds'), ...namedInText(d.templates, 'tagIds'), ...namedInText(d.shops, 'tagIds')],
  recurring: d => [...named(d.bills, 'recurringId'), ...named(d.subscriptions, 'recurringId')],
  ledgers: d => [...named(d.bills, 'ledgerId'), ...named(d.recurring, 'ledgerId'), settingsOf(d).homeLedger, settingsOf(d).activeLedger],
  plans: d => named(d.deposits, 'planId'),
  checklists: d => named(d.checklistItems, 'checklistId'),
  bills: d => [...named(d.billTags, 'billId'), ...named(d.billParts, 'billId'), ...named(d.billShares, 'billId'), ...named(d.lots, 'billId')],
  holdings: d => [...named(d.lots, 'holdingId'), ...named(d.valuations, 'holdingId')],
  taxKinds: d => [...named(d.bills, 'taxId'), ...named(d.categories, 'taxId')]
}

/**
 * The id a new row of [doc]'s [key] takes: a [newId], and past every id the table holds and every id
 * that names one of its rows, as the phone's old counter was, so even an id from a clock running
 * ahead is never met. Every [newId] after it is past them too.
 */
export function freshId(doc, key) {
  let top = 0
  const see = v => {
    if (Number.isSafeInteger(v) && v > top) top = v
  }
  for (const r of rows(doc, key)) see(r.id)
  for (const v of NAMED[key]?.(doc) ?? []) see(v)
  return ids.past(top)
}

/** Takes the rows [gone] picks out of [doc]'s list [key], when it has one: a copy without the list stays without. */
export function removeWhere(doc, key, gone) {
  if (Array.isArray(doc[key])) doc[key] = doc[key].filter(r => !gone(r))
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

/** [ids] as whole numbers, or EditProblem: a reorder names rows, nothing else. */
export function idList(ids) {
  if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw new EditProblem('kind')
  return ids
}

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
