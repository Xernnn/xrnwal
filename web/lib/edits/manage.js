// Accounts and balance corrections, ledgers, categories, tags and checklists, as the phone's
// Repository and pages save them. See lib/edits.js for how a handler works.
//
// New rows go last, as the phone's editors place them (sort = the table's size), with every field the
// phone writes, in its order. A reorder gives the rows named the places 0, 1, 2... and leaves the
// others where they were, as ReorderGrid's onMove saves only the group dragged in.

import { addProblems, EditProblem, freshId, nameOf, putSettings, registerEdit, remove, removeWhere, reorder, rowOf, rows, safeCents, settingsOf } from '../edits.js'
import { canArchiveLedger, canDeleteLedger, categoryInUse, changeCurrency, correction } from '../manage.js'
import { browserOffset } from '../periods.js'
import { ALL_LEDGERS, CREDIT, EXPENSE, INCOME, SAVINGS } from '../wallet.js'

addProblems({
  lastLedger: "The last ledger can't be deleted",
  lastLedgerArchived: "The last ledger can't be archived",
  categoryInUse: 'Bills or recurring items use this category',
  balance: 'Please enter an amount',
  kind: "That can't be saved here",
  item: 'Please enter an item'
})

/** Adds [row] (its id first, as the phone writes it) under the next id; returns the id. */
function add(doc, key, row) {
  const list = rows(doc, key)
  const id = freshId(doc, key)
  list.push({ ...row, id })
  list.sort((a, b) => a.id - b.id)
  return id
}

const isColour = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff
const text = v => String(v ?? '').trim()

/** [ids] as whole numbers, or EditProblem: a reorder names rows, nothing else. */
function idList(ids) {
  if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw new EditProblem('kind')
  return ids
}

// ---- accounts (ui/Accounts.kt, Repository.deleteAccount and adjustBalance) ----

/**
 * {kind: 'account.save', id?, name, accountKind, icon, color, currency, note, includeInTotal,
 * balance, corrected, at}: AccountEditScreen's Save. A new account opens at [balance] and goes last.
 * An account kept in its currency takes the fields; when [corrected] (Current balance was changed)
 * and the balance it holds now isn't [balance], a correction keeps the change in its history, as the
 * reference does, rather than a quiet change to its opening balance. An account moved to another
 * currency has its fixed amounts and corrections converted, and reads [balance] there
 * (Snapshot.changeCurrency).
 */
registerEdit('account.save', (doc, edit, ctx) => {
  const name = nameOf(edit.name)
  const balance = safeCents(edit.balance ?? 0)
  const fields = {
    name,
    kind: edit.accountKind === CREDIT ? CREDIT : SAVINGS,
    icon: String(edit.icon || '💳'),
    color: isColour(edit.color) ? edit.color : 0xff3a3a3f,
    note: text(edit.note),
    includeInTotal: edit.includeInTotal !== false
  }
  const currency = String(edit.currency || ctx.wallet().base)
  const at = edit.at ?? ctx.now
  const accounts = rows(doc, 'accounts')
  if (edit.id === undefined || edit.id === null) {
    return add(doc, 'accounts', { id: 0, name, kind: fields.kind, icon: fields.icon, color: fields.color, currency, openingCents: balance, note: fields.note, includeInTotal: fields.includeInTotal, archived: false, sort: accounts.length })
  }
  const row = rowOf(accounts, edit.id)
  const wallet = ctx.wallet()
  const account = wallet.accountById.get(edit.id)
  if (currency === account.currency) {
    if (edit.corrected && balance !== wallet.balance(account)) addCorrection(doc, wallet, account, balance, at)
    Object.assign(row, fields)
    return row.id
  }
  const change = changeCurrency(wallet, account, currency, balance, at)
  const bills = rows(doc, 'bills')
  for (const b of change.bills) rowOf(bills, b.id).toAmountCents = b.toAmountCents
  const adjustments = rows(doc, 'adjustments')
  for (const a of change.adjustments) Object.assign(rowOf(adjustments, a.id), { beforeCents: a.beforeCents, afterCents: a.afterCents })
  if (change.added) add(doc, 'adjustments', { id: 0, accountId: account.id, atMillis: at, ...change.added, offsetSeconds: browserOffset(at) })
  Object.assign(row, fields, { currency, openingCents: change.account.openingCents })
  return row.id
})

function addCorrection(doc, wallet, account, wanted, at) {
  const { beforeCents, afterCents } = correction(wallet, account, wanted, at)
  return add(doc, 'adjustments', { id: 0, accountId: account.id, atMillis: at, beforeCents, afterCents, offsetSeconds: browserOffset(at) })
}

/** {kind: 'account.archive', id, archived}: Archive and Unarchive on an account's menu. */
registerEdit('account.archive', (doc, edit) => {
  const row = rowOf(rows(doc, 'accounts'), edit.id)
  row.archived = !!edit.archived
  return row.id
})

/**
 * {kind: 'account.delete', id}: the account, and its balance corrections, which mean nothing without
 * it. Its bills stay, unlinked, as payer or receiver (dao.detachAccount and detachToAccount).
 */
registerEdit('account.delete', (doc, edit) => {
  rowOf(rows(doc, 'accounts'), edit.id)
  for (const b of rows(doc, 'bills')) {
    if (b.accountId === edit.id) b.accountId = null
    if (b.toAccountId === edit.id) b.toAccountId = null
  }
  doc.adjustments = rows(doc, 'adjustments').filter(a => a.accountId !== edit.id)
  remove(doc, 'accounts', edit.id)
  return edit.id
})

/** {kind: 'account.reorder', ids}: the accounts of one group in their new order. */
registerEdit('account.reorder', (doc, edit) => {
  reorder(rows(doc, 'accounts'), idList(edit.ids))
})

/**
 * {kind: 'adjustment.add', accountId, wanted, at}: Balance Correction, as Snapshot.correction works it
 * out on the copy as it is when the edit is done. Nothing when the balance already reads [wanted].
 */
registerEdit('adjustment.add', (doc, edit, ctx) => {
  const wanted = safeCents(edit.wanted)
  const wallet = ctx.wallet()
  const account = wallet.accountById.get(edit.accountId)
  if (!account) throw new EditProblem('gone')
  if (wanted === wallet.balance(account)) return undefined
  return addCorrection(doc, wallet, account, wanted, edit.at ?? ctx.now)
})

/** {kind: 'adjustment.delete', id}: the balance goes back to what it was without it. */
registerEdit('adjustment.delete', (doc, edit) => {
  rowOf(rows(doc, 'adjustments'), edit.id)
  remove(doc, 'adjustments', edit.id)
  return edit.id
})

// ---- ledgers (LedgerEditScreen, Repository.deleteLedger) ----

/** {kind: 'ledger.save', id?, name, cover, currency}: a ledger made (last, in use) or changed. */
registerEdit('ledger.save', (doc, edit, ctx) => {
  const name = nameOf(edit.name)
  const cover = Number.isInteger(edit.cover) && edit.cover >= 0 && edit.cover <= 5 ? edit.cover : 0
  const currency = String(edit.currency || ctx.wallet().base)
  const ledgers = rows(doc, 'ledgers')
  if (edit.id === undefined || edit.id === null) return add(doc, 'ledgers', { id: 0, name, cover, currency, sort: ledgers.length, archived: false })
  return Object.assign(rowOf(ledgers, edit.id), { name, cover, currency }).id
})

/**
 * {kind: 'ledger.archive', id, archived}: Archive and Unarchive on a ledger's page and menu
 * (docs/archived.md). Its bills and rules stay, counted only on its own page. The last ledger in use
 * can't be archived. An archived ledger makes the copy version 5 (lib/doc.js's usesVersion5).
 */
registerEdit('ledger.archive', (doc, edit, ctx) => {
  const row = rowOf(rows(doc, 'ledgers'), edit.id)
  const archived = edit.archived === true
  if (archived === (row.archived === true)) return row.id
  if (archived && !canArchiveLedger(ctx.wallet(), row.id)) throw new EditProblem('lastLedgerArchived')
  row.archived = archived
  return row.id
})

/**
 * {kind: 'ledger.delete', id}: the ledger, its bills with their tags, and its recurring items, as
 * they would only ever record into a ledger that isn't there. The last ledger stays. Home's ledger in
 * the copy, when it was this one, becomes every ledger, as the phone's own does.
 */
registerEdit('ledger.delete', (doc, edit, ctx) => {
  const wallet = ctx.wallet()
  rowOf(rows(doc, 'ledgers'), edit.id)
  if (!canDeleteLedger(wallet, edit.id)) throw new EditProblem('lastLedger')
  const gone = new Set(rows(doc, 'bills').filter(b => b.ledgerId === edit.id).map(b => b.id))
  doc.billTags = rows(doc, 'billTags').filter(t => !gone.has(t.billId))
  removeWhere(doc, 'billParts', r => gone.has(r.billId))
  removeWhere(doc, 'billShares', r => gone.has(r.billId))
  doc.bills = rows(doc, 'bills').filter(b => b.ledgerId !== edit.id)
  doc.recurring = rows(doc, 'recurring').filter(r => r.ledgerId !== edit.id)
  remove(doc, 'ledgers', edit.id)
  if (settingsOf(doc).homeLedger === edit.id) putSettings(doc, { homeLedger: ALL_LEDGERS })
  return edit.id
})

/** {kind: 'ledger.reorder', ids}. */
registerEdit('ledger.reorder', (doc, edit) => {
  reorder(rows(doc, 'ledgers'), idList(edit.ids))
})

// ---- categories (CategoriesScreen, CategoryEditScreen) ----

/**
 * {kind: 'category.save', id?, type, name, icon, parentId?}: a category made, last (a subcategory
 * takes its parent's type), or renamed and given another icon; its type and parent stay.
 */
registerEdit('category.save', (doc, edit) => {
  const name = nameOf(edit.name)
  const icon = String(edit.icon || '⭐')
  const categories = rows(doc, 'categories')
  if (edit.id !== undefined && edit.id !== null) return Object.assign(rowOf(categories, edit.id), { name, icon }).id
  const parentId = edit.parentId ?? null
  let type = edit.type === INCOME ? INCOME : EXPENSE
  if (parentId !== null) {
    const parent = rowOf(categories, parentId)
    if ((parent.parentId ?? null) !== null) throw new EditProblem('kind')
    type = parent.type
  }
  return add(doc, 'categories', { id: 0, type, name, icon, parentId, active: true, sort: categories.length })
})

/**
 * {kind: 'category.active', id, active}: the badge, moving a category between In use and Not used.
 * As on the phone, only the category itself changes: its subcategories keep their own flag, and are
 * out of every picker with it because pickers reach them only through it.
 */
registerEdit('category.active', (doc, edit) => {
  const row = rowOf(rows(doc, 'categories'), edit.id)
  row.active = !!edit.active
  return row.id
})

/** {kind: 'category.reorder', ids}: In use's categories, or a category's subcategories, in order. */
registerEdit('category.reorder', (doc, edit) => {
  reorder(rows(doc, 'categories'), idList(edit.ids))
})

/**
 * {kind: 'category.delete', id}: a category no bill or recurring item uses, nor any of its
 * subcategories; it goes with its subcategories and its own budget (deleteCategoryBudget,
 * deleteCategory).
 */
registerEdit('category.delete', (doc, edit, ctx) => {
  const wallet = ctx.wallet()
  const category = wallet.categoryById.get(edit.id)
  if (!category) throw new EditProblem('gone')
  if (categoryInUse(wallet, category)) throw new EditProblem('categoryInUse')
  doc.budgets = rows(doc, 'budgets').filter(b => (b.categoryId ?? null) !== edit.id)
  doc.categories = rows(doc, 'categories').filter(c => c.id !== edit.id && c.parentId !== edit.id)
  return edit.id
})

// ---- tags (ui/Manage.kt's TagsScreen and TagEditor, Repository.deleteTag) ----

/**
 * {kind: 'tag.save', id?, name, color}: a tag made (id absent, placed after the others as the
 * phone's `sort = s.tags.size`) or renamed and recoloured. The bill editor makes one this way too.
 */
registerEdit('tag.save', (doc, edit) => {
  const name = nameOf(edit.name)
  const tags = rows(doc, 'tags')
  if (edit.id === undefined || edit.id === null) return add(doc, 'tags', { id: 0, name, color: edit.color, sort: tags.length })
  const tag = rowOf(tags, edit.id)
  tag.name = name
  tag.color = edit.color
  return tag.id
})

/** {kind: 'tag.delete', id}: the tag and its links to bills; the bills stay. */
registerEdit('tag.delete', (doc, edit) => {
  remove(doc, 'tags', edit.id)
  doc.billTags = rows(doc, 'billTags').filter(t => t.tagId !== edit.id)
  return edit.id
})

/** {kind: 'tag.reorder', ids}. */
registerEdit('tag.reorder', (doc, edit) => {
  reorder(rows(doc, 'tags'), idList(edit.ids))
})

// ---- checklists (ChecklistsScreen, ChecklistDetailScreen, Repository.deleteChecklist) ----

/** {kind: 'checklist.save', id?, name}: a list made (last) or renamed. */
registerEdit('checklist.save', (doc, edit) => {
  const name = nameOf(edit.name)
  const lists = rows(doc, 'checklists')
  if (edit.id === undefined || edit.id === null) return add(doc, 'checklists', { id: 0, name, sort: lists.length })
  return Object.assign(rowOf(lists, edit.id), { name }).id
})

/** {kind: 'checklist.delete', id}: the list and its items. */
registerEdit('checklist.delete', (doc, edit) => {
  rowOf(rows(doc, 'checklists'), edit.id)
  doc.checklistItems = rows(doc, 'checklistItems').filter(i => i.checklistId !== edit.id)
  remove(doc, 'checklists', edit.id)
  return edit.id
})

/** {kind: 'checklist.reorder', ids}: the lists in order. */
registerEdit('checklist.reorder', (doc, edit) => {
  reorder(rows(doc, 'checklists'), idList(edit.ids))
})

/**
 * {kind: 'checklistItem.save', id?, checklistId, text}: an item added to a list, after its others
 * (sort = the list's item count), or its words changed.
 */
registerEdit('checklistItem.save', (doc, edit) => {
  const words = text(edit.text)
  if (!words) throw new EditProblem('item')
  const items = rows(doc, 'checklistItems')
  if (edit.id !== undefined && edit.id !== null) return Object.assign(rowOf(items, edit.id), { text: words }).id
  rowOf(rows(doc, 'checklists'), edit.checklistId)
  const count = items.filter(i => i.checklistId === edit.checklistId).length
  return add(doc, 'checklistItems', { id: 0, checklistId: edit.checklistId, text: words, done: false, sort: count })
})

/**
 * {kind: 'checklistItem.toggle', id, done}: ticked or not. [done] is what it becomes, so the edit
 * done again on a newer copy can't undo a tick the phone made meanwhile.
 */
registerEdit('checklistItem.toggle', (doc, edit) => {
  const row = rowOf(rows(doc, 'checklistItems'), edit.id)
  row.done = !!edit.done
  return row.id
})

/** {kind: 'checklistItem.delete', id}. */
registerEdit('checklistItem.delete', (doc, edit) => {
  rowOf(rows(doc, 'checklistItems'), edit.id)
  remove(doc, 'checklistItems', edit.id)
  return edit.id
})

/** {kind: 'checklist.reorderItems', checklistId, ids}: a list's items in their new order. */
registerEdit('checklist.reorderItems', (doc, edit) => {
  const items = rows(doc, 'checklistItems')
  const ids = idList(edit.ids).filter(id => items.some(i => i.id === id && i.checklistId === edit.checklistId))
  reorder(items, ids)
})
