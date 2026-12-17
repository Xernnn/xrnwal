// Category (ui/Manage.kt's CategoriesScreen, SubcategoryPanel and CategoryEditScreen): Expenses and
// Income, In use and Not used, the badge moving one between them, In use dragged into another order,
// a click opening the panel under its row with the category, its subcategories and + Subcategory,
// and the editor: type, icon and name, and Delete for one nothing uses.

import { chooseDialog, confirmDialog, iconDialog, listRow, pageHead, segmented, sheet } from '../components.js'
import { categoryInUse, categoryLists, subcategoriesOf } from '../lib/manage.js'
import { taxKindOf, taxKindsOf } from '../lib/tax.js'
import { EXPENSE, INCOME } from '../lib/wallet.js'
import { render, S, uiOf, write } from '../state.js'
import { bubble, h, icon } from '../ui.js'
import { isNew, pageKeys, saveOrder, sortable, withMenu } from './manage-kit.js'

const ui = () => uiOf('categories', () => ({ tab: EXPENSE, open: null }))

function toggleOpen(id) {
  const u = ui()
  u.open = u.open === id ? null : id
  render()
}

const setActive = (c, active) => write({ kind: 'category.active', id: c.id, active })

function categoryMenu(c) {
  const top = (c.parentId ?? null) === null
  return [
    { label: 'Edit', icon: 'edit', run: () => categorySheet({ existing: c }) },
    top ? { label: 'Subcategory', icon: 'plus', run: () => categorySheet({ parent: c }) } : null,
    top ? { label: c.active ? 'Not used' : 'In use', icon: c.active ? 'minus' : 'plus', run: () => setActive(c, !c.active) } : null,
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteCategory(c) }
  ].filter((x, i) => x !== null || i > 0)
}

// ---- the page ---------------------------------------------------------------------------------

function categoriesView() {
  const w = S.wallet
  const u = ui()
  const { inUse, notUsed } = categoryLists(w, u.tab)
  const open = [...inUse, ...notUsed].find(c => c.id === u.open) ?? null
  const grid = (list, badge, sortableToo) => {
    const el = h('div', { class: 'cat-grid' }, list.map(c => tile(c, badge, open?.id === c.id)), open && list.includes(open) ? subPanel(open) : null)
    if (sortableToo) sortable(el, { items: '.cat-tile', onMove: ids => saveOrder('category.reorder', ids) })
    placePanel(el)
    return el
  }
  const page = h('div', { class: 'manage-categories' },
    pageHead({
      title: 'Category',
      back: '#/mine',
      actions: S.readOnly ? [] : [h('button', { class: 'icon-button', type: 'button', 'aria-label': 'New category', title: 'New category (N)', on: { click: () => categorySheet({ type: u.tab }) } }, icon('plus'))]
    }),
    segmented([[EXPENSE, 'Expenses'], [INCOME, 'Income']], u.tab, t => { u.tab = t; u.open = null; render() }, { label: 'Type', className: 'cat-tabs' }),
    h('h2', { class: 'section-title', text: 'In use' }),
    h('div', { class: 'panel cat-panel' }, inUse.length ? grid(inUse, 'minus', true) : h('div', { class: 'cat-empty muted', text: 'None' })),
    notUsed.length ? [h('h2', { class: 'section-title', text: 'Not used' }), h('div', { class: 'panel cat-panel' }, grid(notUsed, 'plus', false))] : null)
  return pageKeys(page, (ev, typing) => {
    if (!isNew(ev, typing) || S.readOnly) return false
    categorySheet({ type: u.tab })
    return true
  })
}

/** A category's tile: its icon, its name, and the badge that moves it between In use and Not used. */
function tile(c, badge, isOpen) {
  const label = badge === 'minus' ? `Stop using ${c.name}` : `Use ${c.name}`
  return withMenu(h('div', { class: `cat-tile${isOpen ? ' open' : ''}${c.active ? '' : ' unused'}`, 'data-id': String(c.id), 'data-category': String(c.id) },
    h('button', { class: 'cat-main', type: 'button', 'aria-expanded': String(isOpen), 'data-focus': `cat-${c.id}`, on: { click: () => toggleOpen(c.id) } },
      bubble(c.icon, 58), h('span', { class: 'cat-name', text: c.name })),
    S.readOnly ? null : h('button', { class: 'cat-badge', type: 'button', 'data-nodrag': '', 'aria-label': label, title: label, on: { click: () => setActive(c, badge !== 'minus') } }, icon(badge, 'icon tiny'))), () => categoryMenu(c))
}

/** Opens under a category's row (SubcategoryPanel): the category itself, its subcategories, then a tile to add one. */
function subPanel(c) {
  const subs = subcategoriesOf(S.wallet, c.id)
  const row = h('div', { class: 'sub-tiles' },
    h('button', { class: 'sub-tile self', type: 'button', 'data-focus': `sub-self-${c.id}`, on: { click: () => categorySheet({ existing: c }) } }, bubble(c.icon, 48), h('span', { class: 'cat-name', text: c.name })),
    subs.map(s => withMenu(h('button', { class: 'sub-tile', type: 'button', 'data-id': String(s.id), 'data-category': String(s.id), 'data-focus': `sub-${s.id}`, on: { click: () => categorySheet({ existing: s }) } },
      bubble(s.icon, 48), h('span', { class: 'cat-name', text: s.name })), () => categoryMenu(s))),
    S.readOnly ? null : h('button', { class: 'sub-tile add', type: 'button', 'data-focus': `sub-add-${c.id}`, on: { click: () => categorySheet({ parent: c }) } }, h('span', { class: 'bubble add-bubble sub-add' }, icon('plus')), h('span', { class: 'cat-name', text: 'Subcategory' })))
  sortable(row, { items: '.sub-tile[data-id]', onMove: ids => saveOrder('category.reorder', ids) })
  return h('div', { class: 'sub-panel' }, row)
}

/**
 * Puts the open panel after the last tile of the open one's row, wherever the grid's width breaks
 * its rows, and again whenever the width changes.
 */
function placePanel(grid) {
  let width = 0
  new ResizeObserver(entries => {
    const next = Math.round(entries[0].contentRect.width)
    if (next === width) return
    width = next
    const panel = grid.querySelector(':scope > .sub-panel')
    const open = grid.querySelector(':scope > .cat-tile.open')
    if (!panel || !open) return
    grid.append(panel)
    let last = open
    for (let n = open.nextElementSibling; n && n !== panel && n.offsetTop === open.offsetTop; n = n.nextElementSibling) last = n
    last.after(panel)
  }).observe(grid)
}

// ---- the editor (CategoryEditScreen) ----------------------------------------------------------

/**
 * Make or change a category: a new top-level one picks Expenses or Income, a subcategory takes its
 * parent's; the icon comes from the icon picker. Delete for one nothing uses.
 */
function categorySheet({ existing = null, type = EXPENSE, parent = null } = {}) {
  if (S.readOnly) return
  const creatingTop = !existing && !parent
  let tab = existing?.type ?? parent?.type ?? type
  let iconText = existing?.icon ?? '⭐'
  const name = h('input', { class: 'field-input cat-name-input', type: 'text', value: existing?.name ?? '', placeholder: 'Enter category name', 'aria-label': 'Category name', maxlength: '40' })
  const pick = h('button', { class: 'cat-icon-pick', type: 'button', 'aria-label': 'Icon', title: 'Icon', on: { click: async () => { const p = await iconDialog({ selected: iconText }); if (p) { iconText = p; draw() } } } })
  const tabs = h('div', { class: 'cat-sheet-tabs' })
  // The tax label its new bills take (docs/next.md part 4), while the wallet has labels.
  const kinds = taxKindsOf(S.copy?.doc)
  let taxId = taxKindOf(S.copy?.doc, existing?.taxId)?.id ?? null
  const taxRow = h('div', { class: 'panel list cat-tax', hidden: !kinds.length })
  const s = sheet({
    title: existing ? 'Edit category' : parent ? 'Add subcategory' : 'Custom',
    size: 'small',
    className: 'category-sheet',
    body: [tabs, pick, name, taxRow],
    actions: [
      existing ? { label: 'Delete', danger: true, run: () => deleteCategory(existing, s) } : null,
      { label: 'Cancel', run: () => s.close() },
      { label: 'Save', primary: true, run: () => save() }
    ]
  })
  function draw() {
    pick.replaceChildren(bubble(iconText, 76))
    tabs.replaceChildren(creatingTop ? segmented([[EXPENSE, 'Expenses'], [INCOME, 'Income']], tab, t => { tab = t; draw() }, { label: 'Type' }) : [])
    tabs.hidden = !creatingTop
    taxRow.replaceChildren(listRow({ title: 'Tax label', value: taxKindOf(S.copy?.doc, taxId)?.name ?? 'None', attrs: { 'data-row': 'tax' }, onClick: async () => {
      const picked = await chooseDialog({ title: 'Tax label', selected: taxId, options: [...kinds.map(k => ({ value: k.id, label: k.name })), { value: null, label: 'None' }] })
      if (picked !== undefined) { taxId = picked; draw() }
    } }))
  }
  async function save() {
    if (!name.value.trim()) {
      name.focus()
      return
    }
    const saved = existing
      ? { kind: 'category.save', id: existing.id, name: name.value, icon: iconText }
      : { kind: 'category.save', type: tab, name: name.value, icon: iconText, parentId: parent?.id ?? null }
    const before = taxKindOf(S.copy?.doc, existing?.taxId)?.id ?? null
    const made = existing && taxId !== before
      ? await write({ kind: 'batch', edits: [saved, { kind: 'category.tax', id: existing.id, taxId }] })
      : await write(saved)
    if (made === null) return
    if (!existing && taxId !== null) await write({ kind: 'category.tax', id: made, taxId })
    s.close()
    if (creatingTop && tab !== ui().tab) {
      ui().tab = tab
      render()
    }
  }
  draw()
}

async function deleteCategory(c, editor = null) {
  const w = S.wallet
  const top = (c.parentId ?? null) === null
  if (categoryInUse(w, c)) {
    const move = await confirmDialog({
      title: 'In use',
      text: 'Bills or recurring items use this category or its subcategories, so it cannot be deleted. Move it to Not used instead.',
      confirm: top && c.active ? 'Not used' : 'OK',
      danger: false
    })
    if (move && top && c.active) {
      editor?.close()
      await setActive(c, false)
    }
    return
  }
  if (!(await confirmDialog({ title: `Delete ${c.name}?`, text: 'This cannot be undone.' }))) return
  editor?.close()
  if (ui().open === c.id) ui().open = null
  await write({ kind: 'category.delete', id: c.id })
}

export const routes = {
  categories: { nav: 'mine', title: 'Category', view: categoriesView }
}
