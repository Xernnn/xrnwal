// Home (ui/Home.kt): the ledger, the period with its Expenses, Income and Balance and the budget's
// ring, then the bills by day, newest first, with Today kept even when empty; search over every bill.

import { emptyNote, periodSwitcher } from '../components.js'
import { monthOf } from '../lib/periods.js'
import { billDays, dayBlock, foundLine } from '../rows.js'
import { budgetBlock, ledgerPicker } from '../parts.js'
import { arrows, openEditor, render, S, shownLedger, today, uiOf } from '../state.js'
import { h, icon } from '../ui.js'

const ui = () => uiOf('home', () => ({ month: monthOf(today(), S.wallet.rules), ledger: null, search: '', lead: 0 }))

function homeView() {
  const w = S.wallet
  const t = today()
  const u = ui()
  const ledgerId = shownLedger()
  const page = w.home(u.month, ledgerId, t)
  const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Search', 'aria-label': 'Search', value: u.search, on: { input: e => {
    u.search = e.target.value
    document.querySelector('.home-list')?.replaceChildren(...homeList(page, t))
  } } })
  const top = h('div', { class: 'topbar' },
    ledgerPicker(ledgerId, id => { u.ledger = id; render() }),
    periodSwitcher({ period: { kind: 'month', ym: u.month }, kinds: ['month'], rules: w.rules, today: t, onChange: p => { u.month = p.ym; render() } }),
    h('label', { class: 'search' }, icon('search'), search))
  const status = w.overall(u.month, t)
  return h('div', { class: 'home' }, top,
    h('div', { class: 'home-grid' },
      h('div', { class: 'home-side' }, summaryCard(page, status)),
      h('div', { class: 'home-list' }, ...homeList(page, t))))
}

function homeList(page, t) {
  const w = S.wallet
  const u = ui()
  if (u.search.trim()) {
    const found = w.search(u.search)
    if (!found.length) return [emptyNote('No bills')]
    return [foundLine(found), ...billDays(found)]
  }
  if (!page.days.length) return [emptyNote('No bills in this period')]
  return page.days.map(d => (d.bills.length ? dayBlock(d.day, d.bills) : dayBlock(d.day, [], {
    empty: h('div', { class: 'panel no-record' }, h('span', { text: 'No record for today' }),
      h('button', { class: 'round-add', type: 'button', 'aria-label': 'Add bill', disabled: !!S.readOnly, on: { click: () => openEditor(null, { day: t }) } }, icon('plus')))
  })))
}

function summaryCard(page, status) {
  const w = S.wallet
  const u = ui()
  const a = arrows(w.settings)
  const figures = [
    ['Expenses', w.money(page.expense), a.expense, 'expense-arrow'],
    ['Income', w.money(page.income), a.income, 'income-arrow'],
    ['Balance', w.money(page.balance), null, null]
  ]
  const label = ([name, , arrow, cls]) => h('span', { class: 'stat-label' }, arrow ? h('span', { class: `arrow ${cls}`, text: arrow }) : null, name)
  const style = w.settings.cardStyle
  let body
  if (style === 2) {
    body = h('div', { class: 'stats-list' }, figures.map(f => h('div', { class: 'stats-line' }, label(f), h('span', { class: 'stat-value', text: f[1] }))))
  } else if (style === 3 || style === 4) {
    const lead = u.lead
    const others = [0, 1, 2].filter(i => i !== lead)
    body = h('button', { class: `stats-lead${style === 4 ? ' centered' : ''}`, type: 'button', 'aria-label': 'Switch figure', on: { click: () => { u.lead = (lead + 1) % 3; render() } } },
      label(figures[lead]), h('div', { class: 'lead-value', text: figures[lead][1] }),
      h('div', { class: 'lead-others' }, others.map(i => h('div', { class: 'lead-other' }, label(figures[i]), h('div', { class: 'stat-value', text: figures[i][1] })))))
  } else {
    body = h('div', { class: 'stats-row' }, figures.map(f => h('div', { class: 'stat' }, label(f), h('div', { class: 'stat-value', text: f[1] }))))
  }
  return h('div', { class: 'panel summary' }, body, status ? budgetBlock(status, true) : null)
}

/** Focuses Home's search, for "/". */
export function focusSearch() {
  const s = document.querySelector('.search-input')
  if (!s) return false
  s.focus()
  return true
}

export const routes = {
  '': { nav: 'home', title: 'Home', view: homeView }
}
