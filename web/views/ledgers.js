// My Ledgers (ui/Manage.kt's LedgersScreen, LedgerDetailScreen and LedgerEditScreen): every ledger
// on its cover, dragged into another order, the archived ones last under "Archived" (docs/archived.md);
// a ledger's page with Expenses, Income, Balance, Bills and its history, and Archive or Unarchive; and
// the editor, with its six covers, name and currency.

import { confirmDialog, emptyNote, listRow, pageHead } from '../components.js'
import { billCount, canArchiveLedger, canDeleteLedger, ledgerDeleteText, ledgerFigures } from '../lib/manage.js'
import { LEDGER_COVER_COLORS } from '../lib/seed.js'
import { argb } from '../lib/wallet.js'
import { coverBubble } from '../parts.js'
import { billDays } from '../rows.js'
import { go, ledgerCover, LEDGER_COVERS, render, S, uiOf, write } from '../state.js'
import { glyph, h, icon, toast } from '../ui.js'
import { ALL_CURRENCIES, chooseCurrency, entered, focusSoon, isNew, moreButton, pageKeys, saveOrder, sortable, withMenu } from './manage-kit.js'

const coverColour = ledger => argb(LEDGER_COVER_COLORS[ledger.cover] ?? LEDGER_COVER_COLORS[0])

function ledgerMenu(l, { onPage = false } = {}) {
  const w = S.wallet
  const archived = w.archivedIds.has(l.id)
  return [
    onPage ? null : { label: 'Open', icon: 'next', run: () => go(`#/ledgers/${l.id}`) },
    { label: 'Edit', icon: 'edit', run: () => go(`#/ledgers/${l.id}/edit`) },
    // The last ledger in use can't be archived.
    { label: archived ? 'Unarchive' : 'Archive', icon: 'archive', disabled: !archived && !canArchiveLedger(w, l.id), run: () => write({ kind: 'ledger.archive', id: l.id, archived: !archived }) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteLedger(l) }
  ].filter((x, i) => x !== null || i > 0)
}

async function deleteLedger(l) {
  const w = S.wallet
  if (!canDeleteLedger(w, l.id)) return toast("The last ledger can't be deleted")
  const ok = await confirmDialog({ title: `Delete ${l.name}?`, text: ledgerDeleteText(w, l.id) })
  if (!ok) return
  if ((await write({ kind: 'ledger.delete', id: l.id }, { quiet: true })) === null) return
  go('#/ledgers')
}

// ---- the ledgers ------------------------------------------------------------------------------

function ledgerCard(l) {
  const w = S.wallet
  return withMenu(h('a', {
    class: 'ledger-card',
    href: `#/ledgers/${l.id}`,
    draggable: 'false',
    'data-id': String(l.id),
    'data-ledger': String(l.id),
    'data-focus': `ledger-${l.id}`,
    style: { background: coverColour(l) }
  }, glyph(ledgerCover(l), 40),
  h('span', { class: 'ledger-card-name', text: l.name }),
  h('span', { class: 'ledger-card-meta' }, h('span', { text: billCount(w.bills.filter(b => b.ledgerId === l.id).length) }), h('span', { text: l.currency }))), () => ledgerMenu(l))
}

function ledgersView() {
  const w = S.wallet
  const grid = h('div', { class: 'ledger-grid' },
    w.ledgersInUse.map(ledgerCard),
    S.readOnly ? null : h('a', { class: 'ledger-add', href: '#/ledgers/new', 'aria-label': 'New ledger' }, h('span', { class: 'bubble add-bubble' }, icon('plus')), h('span', { text: 'New ledger' })))
  // Each group is dragged within itself, as Accounts' are.
  sortable(grid, { items: '.ledger-card', onMove: ids => saveOrder('ledger.reorder', ids) })
  const archived = w.archivedLedgers.length ? h('div', { class: 'ledger-grid', 'data-group': 'archived' }, w.archivedLedgers.map(ledgerCard)) : null
  if (archived) sortable(archived, { items: '.ledger-card', onMove: ids => saveOrder('ledger.reorder', ids) })
  const page = h('div', { class: 'manage-ledgers' },
    pageHead({ title: 'My Ledgers', back: '#/mine', actions: S.readOnly ? [] : [h('a', { class: 'icon-button', href: '#/ledgers/new', 'aria-label': 'New ledger', title: 'New ledger (N)' }, icon('plus'))] }),
    grid,
    archived ? [h('h2', { class: 'section-title', text: 'Archived' }), archived] : null)
  return pageKeys(page, (ev, typing) => {
    if (!isNew(ev, typing) || S.readOnly) return false
    go('#/ledgers/new')
    return true
  })
}

// ---- a ledger's page --------------------------------------------------------------------------

function ledgerView(id) {
  const w = S.wallet
  const ledger = w.ledgerById.get(id)
  if (!ledger) return h('div', { class: 'ledger' }, pageHead({ title: 'Ledger', back: '#/ledgers' }), emptyNote('This ledger no longer exists'))
  const f = ledgerFigures(w, id)
  const card = withMenu(h('div', { class: 'panel ledger-side' },
    h('div', { class: 'ledger-side-head' }, coverBubble(ledger, 56),
      h('div', { class: 'ledger-side-text' }, h('div', { class: 'account-title', text: ledger.name }), h('div', { class: 'info-chips' }, h('span', { class: 'info-chip', text: ledger.currency }),
        w.archivedIds.has(id) ? h('span', { class: 'info-chip', text: 'Archived' }) : null))),
    h('div', { class: 'list' },
      listRow({ title: 'Expenses', value: w.money(f.expense) }),
      listRow({ title: 'Income', value: w.money(f.income) }),
      listRow({ title: 'Balance', value: w.money(f.balance) }),
      listRow({ title: 'Bills', value: String(f.count) }))), () => ledgerMenu(ledger, { onPage: true }))
  const page = h('div', { class: 'ledger' },
    pageHead({
      title: ledger.name,
      back: '#/ledgers',
      actions: S.readOnly ? [] : [
        h('a', { class: 'icon-button', href: `#/ledgers/${id}/edit`, 'aria-label': 'Edit ledger', title: 'Edit ledger (E)' }, icon('edit')),
        h('button', { class: 'icon-button danger', type: 'button', 'aria-label': 'Delete ledger', title: 'Delete ledger', on: { click: () => deleteLedger(ledger) } }, icon('trash')),
        moreButton(() => ledgerMenu(ledger, { onPage: true }))
      ]
    }),
    h('div', { class: 'split' }, h('aside', { class: 'split-side' }, card),
      h('div', { class: 'split-main ledger-history' }, f.bills.length ? billDays(f.bills) : emptyNote('No bills in this ledger'))))
  return pageKeys(page, (ev, typing) => {
    if (typing || ev.ctrlKey || ev.metaKey || ev.altKey || S.readOnly || (ev.key !== 'e' && ev.key !== 'E')) return false
    go(`#/ledgers/${id}/edit`)
    return true
  })
}

// ---- the editor (LedgerEditScreen) ------------------------------------------------------------

const editUi = () => uiOf('ledgerEdit', () => ({}))

function editView(id) {
  const w = S.wallet
  const existing = id === null ? null : w.ledgerById.get(id)
  const title = existing ? 'Edit ledger' : 'New ledger'
  const back = existing ? `#/ledgers/${existing.id}` : '#/ledgers'
  if (id !== null && !existing) return h('div', { class: 'ledger-edit' }, pageHead({ title, back: '#/ledgers' }), emptyNote('This ledger no longer exists'))
  if (S.readOnly) return h('div', { class: 'ledger-edit' }, pageHead({ title, back }), emptyNote('Read only'))
  const key = id === null ? 'ledgers/new' : `ledgers/${id}/edit`
  const u = editUi()
  if (u.key !== key || entered(key)) {
    Object.assign(u, { key, name: existing?.name ?? '', cover: existing?.cover ?? 0, currency: existing?.currency ?? w.base, busy: false })
    focusSoon('[data-focus="ledger-name"]')
  }
  const save = async () => {
    if (u.busy) return
    const name = u.name.trim()
    if (!name) {
      toast('Please enter a name')
      document.querySelector('[data-focus="ledger-name"]')?.focus()
      return
    }
    u.busy = true
    const made = await write({ kind: 'ledger.save', id: existing?.id ?? null, name, cover: u.cover, currency: u.currency }, { quiet: true })
    u.busy = false
    if (made === null) return
    u.key = null
    go(back)
  }
  const preview = h('div', { class: 'preview-row' })
  const drawPreview = () => preview.replaceChildren(h('div', { class: 'ledger-card', style: { background: argb(LEDGER_COVER_COLORS[u.cover]) } }, glyph(LEDGER_COVERS[u.cover], 40),
    h('span', { class: `ledger-card-name${u.name.trim() ? '' : ' faint'}`, text: u.name.trim() || 'Ledger name' }),
    h('span', { class: 'ledger-card-meta' }, h('span', { text: billCount(existing ? w.bills.filter(b => b.ledgerId === existing.id).length : 0) }), h('span', { text: u.currency }))))
  drawPreview()
  const name = h('input', { class: 'field-input', type: 'text', value: u.name, placeholder: 'Ledger name', 'aria-label': 'Ledger name', maxlength: '60', 'data-focus': 'ledger-name', on: { input: ev => { u.name = ev.target.value; drawPreview() } } })
  const page = h('div', { class: 'ledger-edit' },
    pageHead({ title, back }),
    h('div', { class: 'split form-split' },
      h('div', { class: 'split-main' },
        h('div', { class: 'panel ledger-form' },
          h('span', { class: 'field-label', text: 'Cover' }),
          h('div', { class: 'cover-grid', role: 'radiogroup', 'aria-label': 'Cover' }, LEDGER_COVER_COLORS.map((c, i) => h('button', {
            class: `cover-choice${i === u.cover ? ' on' : ''}`,
            type: 'button',
            role: 'radio',
            'aria-checked': String(i === u.cover),
            'aria-label': `Cover ${i + 1}`,
            'data-focus': `cover-${i}`,
            style: { background: argb(c) },
            on: { click: () => { u.cover = i; render() } }
          }, glyph(LEDGER_COVERS[i], 38)))),
          h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Ledger name' }), name),
          h('div', { class: 'list form-list' },
            listRow({ title: 'Currency', value: u.currency, attrs: { 'data-focus': 'ledger-currency' }, onClick: async () => { const c = await chooseCurrency(ALL_CURRENCIES, u.currency); if (c && c !== u.currency) { u.currency = c; render() } } })),
          h('div', { class: 'form-actions' },
            h('button', { class: 'text-button', type: 'button', text: 'Cancel', on: { click: () => go(back) } }),
            h('button', { class: 'solid', type: 'button', text: 'Save', 'data-save': '', on: { click: save } })))),
      h('aside', { class: 'split-side form-preview' }, preview)))
  return pageKeys(page, (ev, typing) => {
    if (ev.key === 'Escape' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      go(back)
      return true
    }
    if (ev.key === 'Enter' && !ev.shiftKey && (typing || ev.target?.matches?.('[role=radio]'))) {
      save()
      return true
    }
    return false
  })
}

export const routes = {
  ledgers: {
    nav: 'mine',
    title: 'My Ledgers',
    view: args => {
      if (args[0] === 'new') return editView(null)
      if (args[0] && args[1] === 'edit') return editView(Number(args[0]))
      return args[0] ? ledgerView(Number(args[0])) : ledgersView()
    }
  }
}
