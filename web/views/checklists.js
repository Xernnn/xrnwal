// Checklist (ui/Manage.kt's ChecklistsScreen and ChecklistDetailScreen): Show incomplete lists on
// homepage, every list with how much of it is done, and a list's items, ticked, added one after
// another, changed where they are and dragged into another order. A wide window shows the lists
// beside the one open.

import { confirmDialog, emptyNote, listRow, pageHead, promptDialog, toggle } from '../components.js'
import { checklistOf } from '../lib/manage.js'
import { go, render, S, uiOf, write } from '../state.js'
import { h, icon } from '../ui.js'
import { grip, isNew, pageKeys, saveOrder, sortable, withMenu } from './manage-kit.js'

const ui = () => uiOf('checklists', () => ({ adding: '', editing: null }))

async function newList() {
  if (S.readOnly) return
  const name = await promptDialog({ title: 'New list', placeholder: 'List name', confirm: 'Add' })
  if (!name) return
  const id = await write({ kind: 'checklist.save', name }, { quiet: true })
  if (id !== null) go(`#/checklists/${id}`)
}

async function renameList(list) {
  const name = await promptDialog({ title: 'List name', value: list.name, confirm: 'Save' })
  if (name && name !== list.name) await write({ kind: 'checklist.save', id: list.id, name })
}

async function deleteList(list) {
  if (!(await confirmDialog({ title: `Delete ${list.name}?`, text: 'Its items go with it.' }))) return
  if ((await write({ kind: 'checklist.delete', id: list.id }, { quiet: true })) === null) return
  go('#/checklists')
}

const listMenu = list => [
  { label: 'Open', icon: 'next', run: () => go(`#/checklists/${list.id}`) },
  { label: 'Rename', icon: 'edit', run: () => renameList(list) },
  null,
  { label: 'Delete', icon: 'trash', danger: true, run: () => deleteList(list) }
]

function checklistsView(id) {
  const w = S.wallet
  const open = id === null ? null : w.checklists.find(c => c.id === id) ?? null
  // Wide, the lists stay beside the one open; with none named, the first is.
  const shown = open ?? (id === null ? w.checklists[0] ?? null : null)
  const lists = h('div', { class: 'panel list checklist-lists' }, w.checklists.map(c => {
    const { done, total } = checklistOf(w, c.id)
    return withMenu(h('a', {
      class: `list-row checklist-row${shown?.id === c.id ? ' on' : ''}`,
      href: `#/checklists/${c.id}`,
      draggable: 'false',
      'data-id': String(c.id),
      'data-checklist': String(c.id),
      'data-focus': `list-${c.id}`,
      'aria-current': open?.id === c.id ? 'page' : null
    }, grip(),
    h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: c.name }),
      h('span', { class: 'list-progress' }, h('span', { class: 'list-progress-fill', style: { width: `${total ? Math.round((done * 100) / total) : 0}%` } }))),
    h('span', { class: 'row-value', text: `${done}/${total}` }), icon('next', 'icon small muted')), () => listMenu(c))
  }))
  sortable(lists, { items: '.checklist-row', onMove: ids => saveOrder('checklist.reorder', ids) })
  const side = h('div', { class: 'checklist-side' },
    h('div', { class: 'panel list switch-list' },
      listRow({ title: 'Show incomplete lists on homepage', end: toggle(!!w.settings.checklistOnHome, on => write({ kind: 'settings', changed: { checklistOnHome: on } }), 'Show incomplete lists on homepage') })),
    w.checklists.length ? lists : emptyNote('No lists yet'),
    S.readOnly ? null : h('button', { class: 'add-row', type: 'button', on: { click: newList } }, h('span', { class: 'bubble add-bubble' }, icon('plus', 'icon small')), h('span', { text: 'New list' })))
  const page = h('div', { class: `manage-checklists${open ? ' picked' : ''}` },
    pageHead({ title: 'Checklist', back: '#/mine', actions: S.readOnly ? [] : [h('button', { class: 'icon-button', type: 'button', 'aria-label': 'New list', title: 'New list (N)', on: { click: newList } }, icon('plus'))] }),
    h('div', { class: 'checklist-layout' }, side,
      id !== null && !open ? h('div', { class: 'checklist-main' }, emptyNote('This list no longer exists'))
        : shown ? h('div', { class: 'checklist-main' }, itemsPanel(shown)) : null))
  return pageKeys(page, (ev, typing) => {
    if (!isNew(ev, typing) || S.readOnly) return false
    if (open) document.querySelector('[data-focus="add-item"]')?.focus()
    else newList()
    return true
  })
}

/** A list's items (ChecklistDetailScreen), with its name, Rename and Delete over them. */
function itemsPanel(list) {
  const w = S.wallet
  const u = ui()
  const { items, done, total } = checklistOf(w, list.id)
  const rows = h('div', { class: 'checklist-items' }, items.map(item => itemRow(list, item)))
  sortable(rows, { items: '.item-row', onMove: ids => saveOrder('checklist.reorderItems', ids, { checklistId: list.id }) })
  const add = h('input', {
    class: 'item-add-input',
    type: 'text',
    value: u.addingTo === list.id ? u.adding : '',
    placeholder: 'Add item',
    'aria-label': 'Add item',
    maxlength: '200',
    'data-focus': 'add-item',
    on: {
      input: ev => { u.adding = ev.target.value; u.addingTo = list.id },
      keydown: ev => {
        if (ev.key === 'Enter' && !ev.isComposing) {
          ev.preventDefault()
          const text = ev.target.value.trim()
          if (!text) return
          ev.target.value = ''
          u.adding = ''
          write({ kind: 'checklistItem.save', checklistId: list.id, text }).then(made => {
            // Refused: its words are back in the field, unless the next item is being typed there.
            if (made !== null || u.adding) return
            u.adding = text
            const field = document.querySelector('.item-add-input')
            if (field && u.addingTo === list.id) field.value = text
          })
        } else if (ev.key === 'Escape') {
          ev.preventDefault()
          ev.stopPropagation()
          ev.target.value = ''
          u.adding = ''
          ev.target.blur()
        }
      }
    }
  })
  return h('section', { class: 'panel checklist-panel', 'data-list': String(list.id) },
    h('div', { class: 'checklist-head' },
      h('a', { class: 'icon-button narrow-back', href: '#/checklists', 'aria-label': 'Back', title: 'Back' }, icon('back')),
      h('h2', { class: 'checklist-name', text: list.name }),
      h('span', { class: 'muted checklist-count', text: `${done}/${total}` }),
      h('span', { class: 'topbar-gap' }),
      S.readOnly ? null : [
        h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Rename list', title: 'Rename list', on: { click: () => renameList(list) } }, icon('edit')),
        h('button', { class: 'icon-button danger', type: 'button', 'aria-label': 'Delete list', title: 'Delete list', on: { click: () => deleteList(list) } }, icon('trash'))
      ]),
    items.length ? rows : h('div', { class: 'checklist-empty muted', text: 'No items yet' }),
    S.readOnly ? null : h('div', { class: 'item-add' }, h('span', { class: 'item-box add' }, icon('plus', 'icon tiny')), add))
}

function itemRow(list, item) {
  const u = ui()
  const editing = u.editing?.id === item.id
  const tick = () => write({ kind: 'checklistItem.toggle', id: item.id, done: !item.done })
  const startEdit = () => {
    if (S.readOnly) return
    u.editing = { id: item.id, text: item.text }
    render()
    requestAnimationFrame(() => {
      const input = document.querySelector(`[data-focus="item-edit-${item.id}"]`)
      input?.focus()
      input?.select()
    })
  }
  const finish = async save => {
    const e = u.editing
    if (!e || e.id !== item.id) return
    u.editing = null
    const text = e.text.trim()
    if (save && text && text !== item.text) await write({ kind: 'checklistItem.save', id: item.id, checklistId: list.id, text })
    else render()
  }
  const box = h('button', {
    class: `item-box${item.done ? ' on' : ''}`,
    type: 'button',
    role: 'checkbox',
    'aria-checked': String(item.done),
    'aria-label': item.text,
    'data-nodrag': '',
    'data-focus': `item-box-${item.id}`,
    disabled: !!S.readOnly,
    on: { click: tick }
  }, item.done ? icon('check', 'icon tiny') : null)
  const words = editing
    ? h('input', {
      class: 'item-edit',
      type: 'text',
      value: u.editing.text,
      'aria-label': 'Item',
      maxlength: '200',
      'data-focus': `item-edit-${item.id}`,
      on: {
        input: ev => { u.editing.text = ev.target.value },
        keydown: ev => {
          if (ev.key === 'Enter') {
            ev.preventDefault()
            finish(true)
          } else if (ev.key === 'Escape') {
            ev.preventDefault()
            ev.stopPropagation()
            finish(false)
          }
        },
        blur: () => finish(true)
      }
    })
    : h('span', { class: 'item-text', text: item.text })
  const row = withMenu(h('div', {
    class: `item-row${item.done ? ' done' : ''}`,
    'data-id': String(item.id),
    'data-item': String(item.id),
    tabindex: editing ? null : '0',
    'data-focus': `item-${item.id}`,
    on: {
      click: ev => {
        if (editing || ev.target.closest('button, input')) return
        // The words change in place; anywhere else on the row ticks it, as a tap does on the phone.
        if (ev.target.closest('.item-text')) startEdit()
        else tick()
      },
      keydown: ev => {
        if (ev.target !== row || ev.altKey || ev.ctrlKey || ev.metaKey) return
        if (ev.key === ' ') {
          ev.preventDefault()
          tick()
        } else if (ev.key === 'Enter' || ev.key === 'F2') {
          ev.preventDefault()
          startEdit()
        } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
          ev.preventDefault()
          write({ kind: 'checklistItem.delete', id: item.id })
        }
      }
    }
  }, grip(), box, words,
  S.readOnly ? null : h('button', { class: 'icon-button item-remove', type: 'button', 'data-nodrag': '', 'aria-label': 'Remove item', title: 'Remove item', on: { click: () => write({ kind: 'checklistItem.delete', id: item.id }) } }, icon('close', 'icon small'))), () => [
    { label: 'Edit', icon: 'edit', run: startEdit },
    { label: item.done ? 'Not done' : 'Done', icon: 'check', run: tick },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => write({ kind: 'checklistItem.delete', id: item.id }) }
  ])
  return row
}

export const routes = {
  checklists: { nav: 'mine', title: 'Checklist', view: args => checklistsView(args[0] ? Number(args[0]) : null) }
}
