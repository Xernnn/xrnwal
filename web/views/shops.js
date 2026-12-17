// Shops learned from banks' notices (ui/Notices.kt's ShopsScreen and ShopScreen): each shop's name
// (the note its bills get), category, the account on the other side of a transfer, tags, whether
// its bills count in the budget and whether it is recorded by itself. On a wide window the list and
// the shop open (#/shops/<id>) sit side by side, with the shop's latest bills under it.

import { chooseDialog, listGroup, listRow, menu, sheet } from '../components.js'
import { shopCategory, shopDetail, shopRecent, shopsInOrder, shopTags } from '../lib/settings.js'
import { EXPENSE, INCOME, TRANSFER } from '../lib/wallet.js'
import { billRow } from '../rows.js'
import { go, readOnlyNow, S, uiOf, write } from '../state.js'
import { bubble, h, icon, toast } from '../ui.js'
import { onMenu, settingsPage, sideCard, switchRow } from './settings.js'

const save = (shop, changed) => write({ kind: 'shop.save', id: shop.id, changed })

/** ShopBubble: a transfer's coin, the one category's icon, else a question mark. */
function shopBubble(w, shop, size = 44) {
  if (shop.type === TRANSFER) return bubble('🪙', size)
  const icon = w.categoryById.get(shopCategory(w, shop))?.icon
  return icon ? bubble(icon, size) : h('span', { class: 'bubble shop-unknown', style: { width: `${size}px`, height: `${size}px` }, text: '?' })
}

/** Gone at once, as the phone's delete is; its bills stay. Undo isn't offered: a shop is learned again from its next notice. */
async function remove(shop) {
  if (readOnlyNow()) return
  if (await write({ kind: 'shop.delete', id: shop.id }, { quiet: true })) {
    go('#/shops')
    toast(`${shop.name} deleted`)
  }
}

/**
 * Notices.kt's CategoryPicker: the shop's own categories first (ringed), then the rest of the type's;
 * one with subcategories asks again among them, unless it was the shop's own. Resolves an id or null.
 */
function categoryPicker(w, type, first) {
  return new Promise(resolve => {
    let answer = null
    const s = sheet({ title: 'Category', size: 'medium', className: 'shop-category-sheet', onClose: () => resolve(answer) })
    const active = c => c.active !== false
    const tile = (c, ringed, run) => h('button', { class: `category${ringed ? ' on' : ''}`, type: 'button', 'data-category': String(c.id), on: { click: run } }, bubble(c.icon, 52), h('span', { class: 'category-name', text: c.name }))
    const pick = id => { answer = id; s.close() }
    const top = () => {
      const ahead = first.map(id => w.categoryById.get(id)).filter(Boolean)
      const rest = w.categories.filter(c => c.type === type && (c.parentId ?? null) === null && active(c) && !first.includes(c.id))
      s.setBody(h('div', { class: 'category-grid' }, [...ahead, ...rest].map(c => tile(c, first.includes(c.id), () => {
        const children = w.categories.filter(x => x.parentId === c.id && active(x))
        if (!first.includes(c.id) && children.length) within(c, children)
        else pick(c.id)
      }))))
    }
    const within = (parent, children) => {
      s.setBody([
        h('button', { class: 'text-button back-line', type: 'button', on: { click: top } }, icon('back', 'icon small'), parent.name),
        h('div', { class: 'category-grid' }, [parent, ...children].map(c => tile(c, false, () => pick(c.id))))
      ])
    }
    top()
  })
}

/** The phone's TagDialog: every tag, the shop's lit. Resolves the ids, or null when closed. */
function tagPicker(w, chosen) {
  return new Promise(resolve => {
    let answer = null
    const picked = new Set(chosen)
    const grid = h('div', { class: 'tag-picks shop-tags' })
    const draw = () => grid.replaceChildren(...w.tags.map(t => {
      const on = picked.has(t.id)
      const colour = `#${((t.color >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`
      return h('button', {
        class: `tag-chip pick${on ? ' on' : ''}`,
        type: 'button',
        'aria-pressed': String(on),
        text: t.name,
        style: on ? { background: colour, color: '#000', 'border-color': colour } : { color: colour, 'border-color': colour },
        on: { click: () => { if (on) picked.delete(t.id); else picked.add(t.id); draw() } }
      })
    }))
    draw()
    const s = sheet({
      title: 'Tags',
      size: 'small',
      body: w.tags.length ? grid : h('div', { class: 'muted', text: 'None yet' }),
      actions: [{ label: 'Cancel', run: () => s.close() }, { label: 'OK', primary: true, run: () => { answer = w.tags.map(t => t.id).filter(id => picked.has(id)); s.close() } }],
      onClose: () => resolve(answer)
    })
  })
}

async function pickCategory(w, shop) {
  if (readOnlyNow()) return
  const plain = shop.out === false ? INCOME : EXPENSE
  const first = [...new Set(shopRecent(shop))].filter(id => w.categoryById.has(id))
  const id = await categoryPicker(w, plain, first)
  if (id !== null) save(shop, { categoryId: id })
}

async function pickAccount(w, shop) {
  if (readOnlyNow()) return
  const options = [{ value: null, label: '–' }, ...w.accounts.filter(a => !a.archived).map(a => ({ value: a.id, label: a.name.trim(), icon: a.icon }))]
  const id = await chooseDialog({ title: shop.out === false ? 'Transfer from' : 'Transfer to', options, selected: shop.otherAccountId ?? null })
  if (id !== undefined && id !== (shop.otherAccountId ?? null)) save(shop, { otherAccountId: id })
}

async function pickTags(w, shop) {
  if (readOnlyNow()) return
  const ids = await tagPicker(w, shopTags(shop))
  if (ids) save(shop, { tagIds: ids })
}

function shopMenu(w, shop, at) {
  const items = [{ label: 'Open', icon: 'edit', run: () => go(`#/shops/${shop.id}`) }]
  if (shop.type !== TRANSFER) items.push({ label: 'Category', icon: 'donut', run: () => pickCategory(w, shop) })
  items.push({ label: 'Record by itself', checked: !!shop.byItself, run: () => save(shop, { byItself: !shop.byItself }) }, null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => remove(shop) })
  menu(at, items)
}

function shopRow(w, shop, chosen) {
  const row = h('a', { class: `list-row shop-row${chosen ? ' on' : ''}`, href: `#/shops/${shop.id}`, 'data-shop': String(shop.id), 'data-focus': `shop-${shop.id}` },
    shopBubble(w, shop),
    h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: shop.name }), h('span', { class: 'row-sub', text: shopDetail(w, shop) })),
    shop.byItself ? h('span', { class: 'row-value', text: 'By itself' }) : null)
  return onMenu(row, at => shopMenu(w, shop, at))
}

/** The name, edited in place: Enter keeps it, Escape puts it back. */
function nameField(shop) {
  const state = uiOf('shops')
  const input = h('input', {
    class: 'field-input shop-name',
    type: 'text',
    value: state.nameFor === shop.id ? state.name : shop.name,
    maxlength: '60',
    'aria-label': 'Name',
    'data-focus': 'shop-name',
    on: {
      input: ev => { state.nameFor = shop.id; state.name = ev.target.value },
      keydown: ev => {
        if (ev.key === 'Enter') {
          ev.preventDefault()
          ev.target.blur()
        } else if (ev.key === 'Escape') {
          ev.preventDefault()
          ev.stopPropagation()
          state.nameFor = null
          ev.target.value = shop.name
          ev.target.blur()
        }
      },
      blur: ev => {
        const name = ev.target.value.trim()
        state.nameFor = null
        if (!name) ev.target.value = shop.name
        else if (name !== shop.name) save(shop, { name })
      }
    }
  })
  return h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Name' }), input)
}

function shopPanel(w, shop) {
  const transfer = shop.type === TRANSFER
  const tags = shopTags(shop).map(id => w.tagById.get(id)?.name).filter(Boolean).join(', ')
  const other = w.accountById.get(shop.otherAccountId)?.name?.trim() ?? '–'
  const name = shop.name.trim().toLowerCase()
  const bills = w.billsInUse.filter(b => String(b.note ?? '').trim().toLowerCase() === name)
  return [
    h('div', { class: 'shop-head' }, shopBubble(w, shop, 52), h('div', { class: 'shop-title' }, nameField(shop)),
      h('button', { class: 'icon-button danger', type: 'button', 'aria-label': 'Delete shop', title: 'Delete shop', disabled: !!S.readOnly, on: { click: () => remove(shop) } }, icon('trash'))),
    listGroup(null, [
      transfer ? null : listRow({ title: 'Category', value: shopDetail(w, shop), onClick: () => pickCategory(w, shop), attrs: { 'data-row': 'category' } }),
      listRow({ title: shop.out === false ? 'Transfer from' : 'Transfer to', value: other, onClick: () => pickAccount(w, shop), attrs: { 'data-row': 'account' } }),
      listRow({ title: 'Tags', value: tags || '–', onClick: () => pickTags(w, shop), attrs: { 'data-row': 'tags' } })
    ]),
    listGroup(null, [
      transfer ? null : switchRow('Counted in the budget', shop.inBudget !== false, on => save(shop, { inBudget: on })),
      switchRow('Record by itself', !!shop.byItself, on => save(shop, { byItself: on }))
    ]),
    bills.length ? h('section', { class: 'list-group shop-bills' }, h('h2', { class: 'section-title', text: `Bills  ${bills.length}` }),
      h('div', { class: 'panel bill-list' }, bills.slice(0, 5).map(b => billRow(b)))) : null
  ]
}

function shopsView(args) {
  const w = S.wallet
  const shops = shopsInOrder(w.shops)
  const id = args[0] ? Number(args[0]) : null
  const open = id === null ? null : w.shops.find(s => s.id === id) ?? null
  if (!shops.length) return settingsPage('shops', { title: 'Shops', back: '#/mine' }, h('div', { class: 'panel empty', text: 'No shops yet' }))
  const list = h('div', { class: 'panel list shop-list' }, shops.map(s => shopRow(w, s, s.id === open?.id)))
  list.addEventListener('keydown', ev => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return
    const rows = [...list.querySelectorAll('.shop-row')]
    const at = rows.indexOf(document.activeElement)
    const next = rows[at + (ev.key === 'ArrowDown' ? 1 : -1)]
    if (next) {
      ev.preventDefault()
      next.focus()
    }
  })
  return settingsPage('shops', { title: 'Shops', back: '#/mine' }, list, open ? sideCard(null, shopPanel(w, open)) : null)
}

export const routes = {
  'shops': { nav: 'mine', title: 'Shops', view: shopsView }
}
