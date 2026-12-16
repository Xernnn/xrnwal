// Accounts (ui/Accounts.kt): Net Assets, Assets and Debts with the eye, the accounts grouped as on
// the phone, and an account's page with its bills and balance corrections.

import { emptyNote, pageHead } from '../components.js'
import { billDay } from '../lib/wallet.js'
import { accountBubble, adjustmentDay, dayBlock } from '../rows.js'
import { hidden, render, S, setLocal, shown } from '../state.js'
import { h, icon } from '../ui.js'

function setHide(on) {
  setLocal('hideAmounts', on)
  render()
}

function accountsView() {
  const w = S.wallet
  const sum = w.netAssets()
  const hide = hidden()
  return h('div', { class: 'accounts' },
    h('div', { class: 'topbar' },
      h('button', { class: 'icon-button', type: 'button', 'aria-label': hide ? 'Show amounts' : 'Hide amounts', title: hide ? 'Show amounts' : 'Hide amounts', on: { click: () => setHide(!hide) } }, icon(hide ? 'eyeoff' : 'eye')),
      h('h1', { class: 'title', text: 'Accounts' })),
    h('div', { class: 'panel ticket' },
      h('div', { class: 'muted', text: hide ? 'Prosperous' : 'Net Assets' }),
      h('div', { class: 'ticket-value', text: shown(w.money(sum.net)) }),
      h('div', { class: 'ticket-pair' },
        h('div', {}, h('div', { class: 'muted', text: 'Assets' }), h('div', { class: 'ticket-sub', text: shown(w.money(sum.assets)) })),
        h('div', {}, h('div', { class: 'muted', text: 'Debts' }), h('div', { class: 'ticket-sub', text: shown(w.money(sum.debts)) })))),
    w.accountGroups().map(([title, list]) => h('section', { class: 'group' }, h('h2', { class: 'section-title', text: title }),
      h('div', { class: 'account-grid' }, list.map(a => h('a', { class: 'panel account-row', href: `#/accounts/${a.id}`, 'data-account': String(a.id) },
        accountBubble(a, 44),
        h('span', { class: 'account-name', text: a.name.trim() }),
        h('span', { class: 'account-values' },
          h('span', { class: 'account-balance', text: shown(w.money(w.balance(a), a.currency)) }),
          a.currency !== w.base ? h('span', { class: 'muted small', text: shown(w.money(w.balanceInBase(a))) }) : null)))))))
}

function accountView(id) {
  const w = S.wallet
  const account = w.accountById.get(id)
  if (!account) return h('div', { class: 'account' }, pageHead({ title: 'Account', back: '#/accounts' }), emptyNote('This account no longer exists'))
  const days = new Map()
  const at = day => {
    if (!days.has(day)) days.set(day, { bills: [], adjustments: [] })
    return days.get(day)
  }
  for (const b of w.bills) if (b.accountId === id || b.toAccountId === id) at(billDay(b)).bills.push(b)
  for (const a of w.adjustmentsOf(id)) at(adjustmentDay(a)).adjustments.push(a)
  return h('div', { class: 'account' },
    pageHead({ title: account.name.trim(), back: '#/accounts' }),
    h('div', { class: 'panel ticket account-ticket' }, accountBubble(account, 52),
      h('div', {}, h('div', { class: 'muted', text: 'Balance' }), h('div', { class: 'ticket-value', text: shown(w.money(w.balance(account), account.currency)) }),
        account.currency !== w.base ? h('div', { class: 'muted', text: shown(w.money(w.balanceInBase(account))) }) : null)),
    days.size ? [...days].sort((a, b) => b[0] - a[0]).map(([day, d]) => dayBlock(day, d.bills, { account, adjustments: d.adjustments })) : emptyNote('No bills'))
}

export const routes = {
  accounts: { nav: 'accounts', title: 'Accounts', view: args => (args[0] ? accountView(Number(args[0])) : accountsView()) }
}
