// Pieces more than one page shows: the ledger chip and its list, the budget's ring and lines (Home's
// card and the Budget page), and money figures with the eye.

import { popover } from './components.js'
import { ALL_LEDGERS, budgetFace } from './lib/wallet.js'
import { amounts, go, ledgerCover, S } from './state.js'
import { glyph, h, icon, ring } from './ui.js'
import { LEDGER_COVER_COLORS } from './lib/seed.js'
import { argb } from './lib/wallet.js'

/** A ledger's cover: its icon on its colour, or the stack of books for every ledger. */
export function coverBubble(ledger, size) {
  const colour = ledger ? LEDGER_COVER_COLORS[ledger.cover] ?? LEDGER_COVER_COLORS[0] : null
  return h('span', { class: 'bubble cover', style: { width: `${size}px`, height: `${size}px`, ...(colour ? { background: argb(colour, 0.35) } : {}) } }, glyph(ledgerCover(ledger), Math.round(size * 0.62)))
}

/**
 * The ledger chip (Home's LedgerDialog): its cover and name; a click lists the ledgers in use, All
 * ledgers first unless [all] is false, and New ledger. Archived ledgers (docs/archived.md) come after
 * the others under "Archived": all of them with [archived] (Reports), else only [keep], one already
 * chosen (a rule's own), so it shows and can be left.
 */
export function ledgerPicker(selected, onPick, { all = true, label = 'Ledger', archived = false, keep = null } = {}) {
  const w = S.wallet
  const ledger = selected === ALL_LEDGERS ? null : w.ledgerById.get(selected)
  const chip = h('button', {
    class: 'ledger-pick',
    type: 'button',
    'aria-haspopup': 'listbox',
    'aria-label': label,
    title: label,
    on: {
      click: () => {
        const choose = id => { p.close(); if (id !== selected) onPick(id) }
        const option = (id, l, name) => h('button', { class: `choice${id === selected ? ' on' : ''}`, type: 'button', role: 'option', 'aria-selected': String(id === selected), 'data-ledger': String(id), on: { click: () => choose(id) } },
          coverBubble(l, 32), h('span', { class: 'choice-label', text: name }), id === selected ? icon('check', 'icon small accent-text') : null)
        const old = w.archivedLedgers.filter(l => archived || l.id === keep)
        const p = popover(chip, h('div', { class: 'choice-list ledger-list', role: 'listbox', 'aria-label': label },
          all ? option(ALL_LEDGERS, null, 'All ledgers') : null,
          w.ledgersInUse.map(l => option(l.id, l, l.name)),
          old.length ? [h('div', { class: 'choice-head', role: 'presentation', text: 'Archived' }), ...old.map(l => option(l.id, l, l.name))] : null,
          S.readOnly ? null : h('button', { class: 'choice add-choice', type: 'button', on: { click: () => { p.close(); go('#/ledgers/new') } } }, h('span', { class: 'bubble add-bubble' }, icon('plus', 'icon small')), h('span', { class: 'choice-label', text: 'New ledger' }))),
        { className: 'list-pop' })
      }
    }
  }, coverBubble(ledger, 26), h('span', { class: 'ledger-name', text: ledger ? ledger.name : 'All ledgers' }), icon('down', 'icon tiny muted'))
  return chip
}

export function budgetLine(name, value, cls = '', accent = null) {
  return h('div', { class: 'budget-line' }, h('span', { class: 'muted', text: name }),
    h('span', { class: `budget-value ${cls}` }, accent ? h('span', { class: 'accent-words', text: `${accent} ` }) : null, value))
}

/**
 * The budget's ring and lines (Budget, Carried, Remaining or Exceeded, Daily avg). On Home the ring
 * holds a face and the block opens the Budget page.
 */
export function budgetBlock(status, onHome, extra = null) {
  const w = amounts()
  const lines = [budgetLine('Budget', w.plain(status.setCents))]
  if (status.carriedCents !== 0) lines.push(budgetLine('Carried', w.signedPlain(status.carriedCents), status.carriedCents < 0 ? 'amber' : ''))
  if (status.remainingCents < 0) lines.push(budgetLine('Exceeded', w.plain(-status.remainingCents), 'amber'))
  else lines.push(budgetLine('Remaining', w.plain(status.remainingCents), '', onHome ? `(${status.remainingPercent}%)` : null))
  lines.push(budgetLine('Daily avg', w.plain(status.dailyAverageCents)))
  const inner = onHome
    ? h('div', { class: 'ring-face' }, glyph(budgetFace(status.remainingCents, status.remainingPercent), 36), h('span', { class: 'ring-percent', text: `${status.remainingPercent}%` }))
    : h('span', { class: 'ring-big', text: `${status.remainingPercent}%` })
  const block = h('div', { class: `budget-block${status.remainingCents < 0 ? ' over' : ''}` }, ring(status.remainingPercent / 100, onHome ? 92 : 104, 8, inner), h('div', { class: 'budget-lines' }, lines, extra))
  return onHome ? h('a', { class: 'budget-link', href: '#/budget', 'aria-label': 'Budget' }, block) : block
}
