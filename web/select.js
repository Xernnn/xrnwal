// Picking many bills in a list (Home, the Filter, the Calendar's day, Analysis' cell) and changing them
// at once (docs/next.md, part 7). Ctrl-click (or ⌘) picks or drops one bill, Shift-click picks every
// bill from the last one picked, Ctrl+A picks the whole list and Escape lets go. While any are
// picked, a bar at the foot sets their category, tags, account, ledger, tax label or budget, moves
// their dates, saves them as CSV or deletes them: each one edit (bills.bulk, lib/bulk.js's rules),
// with one Undo. A list says which bills it holds, in its order, with selectable() as it is drawn;
// rows.js asks pick() first on a click and draws picked rows with isPicked().

import { anyLayer, chooseDialog, menu, promptDialog, typingIn } from './components.js'
import { extrasOf } from './lib/analysis.js'
import { PERSON } from './lib/allocation.js'
import { bulkPlan, snapshotOf } from './lib/bulk.js'
import { writeBills } from './lib/csv.js'
import { isoDay } from './lib/periods.js'
import { argb, billCount, CREDIT } from './lib/wallet.js'
import { coverBubble } from './parts.js'
import { accountBubble } from './rows.js'
import { readOnlyNow, S, today, write } from './state.js'
import { bubble, h, icon, toast } from './ui.js'
import { download } from './views/data.js'

const picked = new Set()
let anchor = null
let scope = []
let bar = null

/** Whether bill [id] is picked. */
export const isPicked = id => picked.has(id)

/** The bills picked, in the list's order. */
export const pickedIds = () => scope.filter(id => picked.has(id))

/**
 * The bills the list on show holds, in its order (newest first): what Ctrl+A picks and Shift spans.
 * Bills no longer in it are let go.
 */
export function selectable(ids) {
  scope = ids
  const inList = new Set(ids)
  for (const id of [...picked]) if (!inList.has(id)) picked.delete(id)
  if (anchor !== null && !inList.has(anchor)) anchor = null
  queueMicrotask(show)
}

/**
 * A click on bill [id]'s row: with Ctrl (or ⌘) it is picked or dropped, with Shift every bill from
 * the last one picked to it is picked (with Ctrl too, added to those picked). True when the click
 * was taken so; false leaves it to open the bill.
 */
export function pick(ev, id) {
  if (!(ev.ctrlKey || ev.metaKey || ev.shiftKey) || !scope.includes(id)) return false
  ev.preventDefault()
  if (ev.shiftKey && anchor !== null) {
    const a = scope.indexOf(anchor)
    const b = scope.indexOf(id)
    if (!(ev.ctrlKey || ev.metaKey)) picked.clear()
    for (const x of scope.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(x)
  } else {
    if (picked.has(id)) picked.delete(id)
    else picked.add(id)
    anchor = id
  }
  show()
  return true
}

/** Lets every bill go. */
export function clearPicks() {
  if (!picked.size && anchor === null) return
  picked.clear()
  anchor = null
  show()
}

/** Picks every bill of the list. */
export function pickAll() {
  for (const id of scope) picked.add(id)
  anchor = scope[0] ?? null
  show()
}

// ---- the rows and the bar -------------------------------------------------------------------------

/** Lights the picked rows on the page and draws the bar for them, or takes it away. */
function show() {
  for (const row of document.querySelectorAll('.bill-row[data-bill]')) {
    const on = picked.has(Number(row.dataset.bill))
    row.classList.toggle('picked', on)
    if (on) row.setAttribute('data-picked', '')
    else row.removeAttribute('data-picked')
  }
  const ids = pickedIds()
  document.body.classList.toggle('picking', ids.length > 0)
  if (!ids.length || !S.wallet) {
    bar?.remove()
    bar = null
    return
  }
  const extras = extrasOf(S.copy.doc)
  const action = (name, label, run, cls = '') => h('button', { class: `pick-action ${cls}`, type: 'button', title: label, 'aria-label': label, 'data-action': name, disabled: !!S.readOnly && name !== 'csv', on: { click: ev => run(ev.currentTarget) } },
    icon(name === 'csv' ? 'download' : name === 'delete' ? 'trash' : ICONS[name], 'icon small'), h('span', { class: 'pick-label', text: label }))
  const next = h('div', { class: 'pick-bar', role: 'toolbar', 'aria-label': 'Picked bills' },
    h('span', { class: 'pick-count', text: billCount(ids.length) }),
    action('category', 'Category', chooseCategory),
    action('tags', 'Tags', chooseTags),
    action('account', 'Account', chooseAccount),
    action('ledger', 'Ledger', chooseLedger),
    extras.taxKinds.length ? action('tax', 'Tax label', () => chooseTax(extras)) : null,
    action('budget', 'Budget', chooseBudget),
    action('move', 'Move', moveDates),
    action('csv', 'CSV', saveCsv),
    action('delete', 'Delete', removeAll, 'danger-text'),
    h('button', { class: 'icon-button pick-close', type: 'button', 'aria-label': 'Let go', title: 'Let go (Esc)', on: { click: clearPicks } }, icon('close', 'icon small')))
  if (bar) bar.replaceWith(next)
  else document.body.append(next)
  bar = next
}

const ICONS = { category: 'category', tags: 'tag', account: 'accounts', ledger: 'ledger', tax: 'bookmark', budget: 'budget', move: 'calendar' }

// ---- the changes ----------------------------------------------------------------------------------

/**
 * Makes [change] to the picked bills as one edit, with Undo: "4 bills changed", and how many it
 * didn't suit. [what] words it ("changed", "deleted").
 */
async function apply(change, what = 'changed') {
  if (readOnlyNow()) return
  const ids = pickedIds()
  const plan = bulkPlan(S.wallet, extrasOf(S.copy.doc), ids, change, today())
  if (!plan.apply.length) {
    toast(ids.length === 1 ? "This bill can't be changed so" : "None of these can be changed so")
    return
  }
  const snapshot = snapshotOf(S.copy.doc, plan.apply)
  const done = await write({ kind: 'bills.bulk', ids: plan.apply, change })
  if (done === null) return
  if (change.delete) clearPicks()
  else show()
  const skipped = plan.skipped.length ? `, ${plan.skipped.length} skipped` : ''
  toast(`${billCount(plan.apply.length)} ${what}${skipped}`, { label: 'Undo', run: () => write({ kind: 'bills.restore', snapshot, gone: change.delete ? plan.apply : [] }) }, 8000)
}

const label = c => {
  const parent = c.parentId !== null ? S.wallet.categoryById.get(c.parentId) : null
  return parent ? `${parent.name} · ${c.name}` : c.name
}

async function chooseCategory() {
  const w = S.wallet
  // Expenses' then income's, each top-level one followed by its subcategories.
  const tops = w.categories.filter(c => c.parentId === null && c.active !== false).sort((a, b) => a.type - b.type)
  const options = tops.flatMap(c => [c, ...w.categories.filter(s => s.parentId === c.id && s.active !== false)])
    .map(c => ({ value: c.id, label: label(c), icon: c.icon, detail: c.type === 1 ? 'Income' : null }))
  const id = await chooseDialog({ title: 'Category', options, size: 'medium' })
  if (id !== undefined) apply({ categoryId: id })
}

function chooseTags(el) {
  const w = S.wallet
  if (!w.tags.length) {
    toast('No tags yet')
    return
  }
  // Each tag to add, then those some of the bills carry, to take off.
  const on = new Set(pickedIds().flatMap(id => w.tagIdsOf(id)))
  const dot = t => h('span', { class: 'tag-dot', style: { background: argb(t.color) } })
  const items = w.tags.map(t => ({ label: `+ ${t.name}`, icon: dot(t), run: () => apply({ addTags: [t.id] }) }))
  const off = w.tags.filter(t => on.has(t.id)).map(t => ({ label: `− ${t.name}`, icon: dot(t), run: () => apply({ removeTags: [t.id] }) }))
  menu(el, off.length ? [...items, null, ...off] : items)
}

async function chooseAccount() {
  const w = S.wallet
  const open = w.accounts.filter(a => !a.archived && a.kind !== PERSON)
  const options = open.map(a => ({ value: a.id, label: a.name.trim(), icon: accountBubble(a, 34), detail: a.kind === CREDIT ? 'Credit' : null }))
  const id = await chooseDialog({ title: 'Account', options, size: 'medium' })
  if (id !== undefined) apply({ accountId: id })
}

/** The ledgers in use: bills move out of an archived ledger, never into one (docs/archived.md). */
async function chooseLedger() {
  const options = S.wallet.ledgersInUse.map(l => ({ value: l.id, label: l.name, icon: coverBubble(l, 34) }))
  const id = await chooseDialog({ title: 'Ledger', options })
  if (id !== undefined) apply({ ledgerId: id })
}

async function chooseTax(extras) {
  const options = [{ value: null, label: 'None', icon: bubble('e:🚫', 34) }, ...extras.taxKinds.map(t => ({ value: t.id, label: t.name, icon: bubble('e:🏷️', 34) }))]
  const id = await chooseDialog({ title: 'Tax label', options })
  if (id !== undefined) apply({ taxId: id })
}

function chooseBudget(el) {
  menu(el, [
    { label: 'Counted in the budget', icon: 'donut', run: () => apply({ inBudget: true }) },
    { label: 'Left out of the budget', icon: 'close', run: () => apply({ inBudget: false }) }
  ])
}

async function moveDates() {
  const text = await promptDialog({
    title: 'Move by days',
    value: '1',
    confirm: 'Move',
    inputmode: 'numeric',
    maxlength: 5,
    check: t => (/^[+\-−]?\d{1,4}$/.test(t) && Number(t.replace('−', '-')) !== 0 ? null : 'Please enter a number of days')
  })
  if (text === null) return
  const days = Number(text.replace('−', '-'))
  apply({ shiftDays: days }, 'moved')
}

function saveCsv() {
  const w = S.wallet
  const bills = pickedIds().map(id => w.billById.get(id)).filter(Boolean).reverse()
  download(`xrnwal-${isoDay(today())}.csv`, writeBills(w, bills))
}

function removeAll() {
  apply({ delete: true }, 'deleted')
}

// ---- keys -----------------------------------------------------------------------------------------

// Registered as this module loads, before app.js's own: Ctrl+A over a list, Escape letting go.
document.addEventListener('keydown', ev => {
  if (ev.isComposing || ev.defaultPrevented || anyLayer() || S.editor || typingIn(ev.target)) return
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && (ev.key === 'a' || ev.key === 'A') && scope.length) {
    ev.preventDefault()
    pickAll()
  } else if (ev.key === 'Escape' && picked.size) {
    ev.preventDefault()
    ev.stopImmediatePropagation()
    clearPicks()
  }
})

// Another page: nothing stays picked.
addEventListener('hashchange', () => {
  scope = []
  clearPicks()
})
