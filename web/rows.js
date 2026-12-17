// Bills as every list shows them (ui/Components.kt's BillRow, DayHeader, BillDays): a row with the
// category's icon, its name, the account and note, tags, the amount and time, grouped into days with
// their totals. A click opens the bill; the right button, or the menu key, offers Edit, Add again
// today and Delete, the last two with Undo, as holding a bill does on the phone. Ctrl- and
// Shift-clicks pick bills to change at once instead (select.js).

import { menu } from './components.js'
import { lotOfBill } from './lib/holdings.js'
import { billOf as rowBill } from './lib/wallet.js'
import { browserOffset, dayHeader, localDay, localMinutes, timeText } from './lib/periods.js'
import { argb, billCount, billDay, billMinutes, EXPENSE, INCOME, PERSON, TRANSFER, totals } from './lib/wallet.js'
import { isPicked, pick } from './select.js'
import { arrows, openEditor, recorded, S, shownLedger, today, write } from './state.js'
import { bubble, h, icon, toast } from './ui.js'

const LOGOS = [
  ['commonwealth', 'commbank'], ['commbank', 'commbank'], ['westpac', 'westpac'], ['revolut', 'revolut'],
  ['vietcom', 'vietcombank'], ['paypal', 'paypal'], ['google wallet', 'googlewallet'], ['amazon pay', 'amazonpay'],
  ['apple', 'applecard'], ['invest', 'investment']
]

/** The logo file for an account named [name] (ui/Logos.kt), or null. */
export function logoOf(name) {
  const lower = String(name ?? '').toLowerCase()
  return LOGOS.find(([k]) => lower.includes(k))?.[1] ?? null
}

/** An account's circle: its bank's logo, the cash mark, or its icon on its colour. */
export function accountBubble(account, size) {
  const logo = logoOf(account?.name)
  if (logo) return h('img', { class: 'logo-bubble', src: `/xrnwal/logos/${logo}.png`, width: size, height: size, alt: '' })
  if (/^\s*cash\s*$/i.test(account?.name ?? '')) return bubble('💵', size, argb(0xff4caf50))
  return bubble(account?.icon ?? '💳', size, account ? argb(account.color) : null)
}

/** A day's totals, as its header shows them: ↑ $12 ↓ $40. */
export function dayTotals(bills) {
  const w = S.wallet
  const t = totals(bills)
  const a = arrows(w.settings)
  return [
    t.expense ? h('span', { class: 'day-total' }, h('span', { class: 'arrow expense-arrow', text: a.expense }), ' ' + w.money(t.expense)) : null,
    t.income ? h('span', { class: 'day-total' }, h('span', { class: 'arrow income-arrow', text: a.income }), ' ' + w.money(t.income)) : null
  ]
}

export function dayHead(day, bills) {
  return h('div', { class: 'day-head' }, h('span', { class: 'day-name', text: (day === today() ? 'Today ' : '') + dayHeader(day) }), ...dayTotals(bills))
}

/** A day's card: its bills and, on an account's page, its corrections among them by time. */
export function dayBlock(day, bills, { account = null, adjustments = [], empty = null } = {}) {
  const list = [...bills.map(b => ({ at: b.atMillis, id: b.id, row: billRow(b, { account }) })),
    ...adjustments.map(a => ({ at: a.atMillis, id: a.id, row: adjustmentRow(a) }))]
  list.sort((x, y) => y.at - x.at || y.id - x.id)
  return h('section', { class: 'day', 'data-day': String(day) }, dayHead(day, bills), list.length ? h('div', { class: 'panel rows' }, list.map(r => r.row)) : empty)
}

/** [bills] (newest first) grouped into days. */
export function billDays(bills, options = {}) {
  const byDay = new Map()
  for (const b of bills) {
    const d = billDay(b)
    if (!byDay.has(d)) byDay.set(d, [])
    byDay.get(d).push(b)
  }
  return [...byDay].map(([day, list]) => dayBlock(day, list, options))
}

/** "3 bills  ↑ $12  ↓ $40", over a list of found bills. */
export function foundLine(bills) {
  return h('div', { class: 'found' }, h('span', { text: billCount(bills.length) }), ...dayTotals(bills))
}

/** The category's icon, a transfer's coin, or a star for a category since deleted. */
export const billIcon = bill => (bill.type === TRANSFER ? '🪙' : S.wallet.categoryById.get(bill.categoryId)?.icon ?? '⭐')

/** A bill's parts, largest first ([categoryId, cents] in its currency), or none when it isn't split. */
export function partsBySize(w, bill) {
  if (bill.type === TRANSFER) return []
  return [...w.partsOf(bill.id)].map((p, i) => [p, i]).sort((a, b) => b[0][1] - a[0][1] || a[1] - b[1]).map(([p]) => p)
}

/**
 * A bill's circle: its category's icon, and on a split bill the next part's icon small over its
 * corner, as an account's correction carries its mark.
 */
export function billBubble(bill, size) {
  const w = S.wallet
  const parts = partsBySize(w, bill)
  const main = bubble(billIcon(bill), size)
  if (parts.length < 2) return main
  const other = w.categoryById.get(parts[0][0] === (bill.categoryId ?? null) ? parts[1][0] : parts[0][0])?.icon ?? '⭐'
  return h('span', { class: 'split-bubble' }, main, h('span', { class: 'split-mark' }, bubble(other, Math.round(size * 0.46))))
}

/**
 * What a bill's row says beside its circle (BillRow): a split bill names its parts' categories,
 * largest first; the detail line has the account, or the person who paid, the note, and the people
 * who share it.
 */
export function billLines(w, bill) {
  const parts = partsBySize(w, bill)
  const title = parts.length > 1 ? parts.map(([id]) => w.categoryLabel(id)).join(', ') : w.categoryLabel(bill.categoryId)
  const payer = w.accountOrPerson(bill.accountId)
  const account = w.settings.showAccountOnCard || payer?.kind === PERSON ? payer?.name?.trim() ?? null : null
  const people = bill.type === EXPENSE && payer?.kind !== PERSON ? w.sharesOf(bill.id).map(([id]) => w.personById.get(id)?.name?.trim()).filter(Boolean) : []
  const detail = [account, bill.note || null, people.length ? `with ${people.join(', ')}` : null].filter(Boolean).join('  ')
  return { title, detail }
}

/** One bill. On [account]'s page a transfer reads as what it did to that account. */
export function billRow(bill, { account = null } = {}) {
  const w = S.wallet
  const s = w.settings
  let middle
  if (bill.type === TRANSFER) {
    // A lot's transfer has the holding on its side with no account (lib/holdings.js).
    const none = lotOfBill(w, bill.id)?.holding.name.trim() ?? 'No account'
    middle = [h('div', { class: 'row-title', text: w.accountOrPerson(bill.accountId)?.name ?? none }),
      icon('down2', 'icon tiny accent-text'),
      h('div', { class: 'row-title', text: w.accountOrPerson(bill.toAccountId)?.name ?? none }),
      bill.note ? h('div', { class: 'row-detail', text: bill.note }) : null]
  } else {
    const { title, detail } = billLines(w, bill)
    middle = [h('div', { class: 'row-title', text: title }), detail ? h('div', { class: 'row-detail', text: detail }) : null]
  }
  const tags = w.tagsOf(bill.id)
  if (s.showTagsOnCard && tags.length) {
    middle.push(h('div', { class: 'tags' }, tags.map(t => h('span', { class: 'tag-chip', text: t.name, style: { color: argb(t.color), background: argb(t.color, 0.22) } }))))
  }
  let amount
  if (account?.kind === PERSON) {
    // On a person's page: what the bill did to what they owe you, in their currency.
    const cents = w.personEffect(bill, account)
    amount = [h('div', { class: `row-amount ${cents < 0 ? 'expense' : 'income'}`, text: w.signed(cents, account.currency) })]
  } else if (bill.type === TRANSFER && account) {
    const cents = w.effectOn(bill, account)
    const fee = bill.accountId === account.id && bill.feeCents !== 0 ? w.inAccountCurrency(bill, account, bill.feeCents) : 0
    amount = [h('div', { class: `row-amount ${cents < 0 ? 'expense' : 'income'}`, text: w.signed(cents, account.currency) }),
      fee ? h('div', { class: 'row-detail', text: `Fee ${w.money(fee, account.currency)}` }) : null]
  } else {
    const cents = bill.type === EXPENSE ? -bill.amountCents : bill.amountCents
    const cls = bill.type === EXPENSE ? 'expense' : bill.type === INCOME ? 'income' : ''
    amount = [h('div', { class: `row-amount ${cls}`, text: bill.type === TRANSFER ? w.money(cents, bill.currency) : w.signed(cents, bill.currency) })]
  }
  const marks = [
    bill.photo ? icon('photo', 'icon tiny muted') : null,
    bill.recurringId !== null ? icon('repeat', 'icon tiny muted') : null,
    !bill.inBudget && bill.type === EXPENSE ? icon('donut', 'icon tiny muted') : null
  ].filter(Boolean)
  const row = h('button', {
    class: `bill-row${isPicked(bill.id) ? ' picked' : ''}`,
    type: 'button',
    'data-bill': String(bill.id),
    on: {
      click: ev => {
        if (!pick(ev, bill.id)) openEditor(bill.id)
      },
      contextmenu: ev => {
        ev.preventDefault()
        billMenu(bill, { x: ev.clientX, y: ev.clientY })
      },
      keydown: ev => {
        if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) {
          ev.preventDefault()
          billMenu(bill, row)
        } else if (ev.key === 'Delete') {
          ev.preventDefault()
          deleteWithUndo(bill.id)
        }
      }
    }
  },
  billBubble(bill, 46),
  h('div', { class: 'row-middle' }, middle),
  h('div', { class: 'row-end' }, amount, h('div', { class: 'row-detail row-time' }, marks.length ? h('span', { class: 'row-marks' }, marks) : null, timeText(billMinutes(bill)))))
  return row
}

/** Edit, Add again today, Delete: a bill's menu, as holding one does on the phone. */
export function billMenu(bill, at) {
  if (S.readOnly) return
  menu(at, [
    { label: 'Edit', icon: 'edit', run: () => openEditor(bill.id) },
    { label: 'Add again today', icon: 'copy', run: () => againToday(bill.id) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteWithUndo(bill.id) }
  ])
}

/** Copies a bill to now, with Undo. */
export async function againToday(id) {
  const made = await write({ kind: 'bill.again', id, at: Date.now(), shown: shownLedger() })
  if (made === null) return
  const bill = S.wallet.billById.get(made)
  if (bill) recorded(bill)
  toast('Added again for today', { label: 'Undo', run: () => write({ kind: 'delete', id: made }) }, 6000)
}

/** Deletes a bill, offering Undo for a few seconds rather than asking first. */
export async function deleteWithUndo(id) {
  const raw = S.copy.doc.bills.find(r => r.id === id)
  if (!raw) return false
  const tagIds = S.wallet.tagIdsOf(id)
  const parts = (S.copy.doc.billParts ?? []).filter(r => r.billId === id)
  const shares = (S.copy.doc.billShares ?? []).filter(r => r.billId === id)
  const done = await write({ kind: 'delete', id })
  if (done === null) return false
  toast('Bill deleted', { label: 'Undo', run: () => write({ kind: 'restore', row: raw, tagIds, parts, shares }) }, 6000)
  return true
}

/** A balance correction among an account's bills. */
export function adjustmentRow(adj, { onClick = null } = {}) {
  const w = S.wallet
  const account = w.accountById.get(adj.accountId)
  const currency = account?.currency ?? w.base
  const diff = adj.afterCents - adj.beforeCents
  const tag = onClick ? 'button' : 'div'
  return h(tag, { class: 'bill-row adjustment', 'data-adjustment': String(adj.id), ...(onClick ? { type: 'button', on: { click: () => onClick(adj) } } : {}) },
    h('span', { class: 'adjust-bubble' }, account ? accountBubble(account, 46) : bubble('💳', 46), h('span', { class: 'adjust-mark' }, icon('swap', 'icon tiny'))),
    h('div', { class: 'row-middle' }, h('div', { class: 'row-title', text: account?.name?.trim() ?? 'No account' }),
      h('div', { class: 'row-detail', text: `After adjust: ${w.plain(adj.afterCents)}` })),
    h('div', { class: 'row-end' }, h('div', { class: `row-amount ${diff < 0 ? 'expense' : 'income'}`, text: w.signed(diff, currency) }),
      h('div', { class: 'row-detail', text: timeText(localMinutes(adj.atMillis, adj.offsetSeconds ?? browserOffset(adj.atMillis))) })))
}

export const adjustmentDay = a => localDay(a.atMillis, a.offsetSeconds ?? browserOffset(a.atMillis))

export { rowBill }
