// Reports (ui/Reports.kt, ui/Charts.kt): the period's Expenses, Income and Balance over every ledger
// or one, and each type's category ranking with its pie.

import { emptyNote, periodSwitcher } from '../components.js'
import { monthOf } from '../lib/periods.js'
import { percent } from '../lib/money.js'
import { ALL_LEDGERS, billCount, EXPENSE, INCOME, totals } from '../lib/wallet.js'
import { ledgerPicker } from '../parts.js'
import { arrows, dark, render, S, today, uiOf } from '../state.js'
import { bubble, donut, h, icon } from '../ui.js'

const RANK_DARK = ['#3987E5', '#D95926', '#199E70', '#C98500', '#D55181', '#0CA30C', '#9085E9', '#E66767']
const RANK_LIGHT = ['#2A78D6', '#EB6834', '#1BAF7A', '#EDA100', '#E87BA4', '#008300', '#6250D6', '#E34948']

const ui = () => uiOf('reports', () => ({ month: monthOf(today(), S.wallet.rules), ledger: ALL_LEDGERS, topLevel: true, expanded: { [EXPENSE]: false, [INCOME]: false } }))

/** The ranking colours of this theme, and Other's grey. */
export function rankColours() {
  return { ranked: dark() ? RANK_DARK : RANK_LIGHT, other: dark() ? '#8E9399' : '#A3A8AE' }
}

function reportsView() {
  const w = S.wallet
  const t = today()
  const u = ui()
  const ledgers = u.ledger === ALL_LEDGERS || !w.ledgerById.has(u.ledger) ? [] : [u.ledger]
  const bills = w.reportBills(u.month, t, ledgers)
  const tt = totals(bills)
  const a = arrows(w.settings)
  const palette = rankColours()
  const colourOf = i => palette.ranked[i] ?? palette.other
  const card = type => {
    const ranks = w.ranking(bills, type, u.topLevel)
    const shown = u.expanded[type] ? ranks : ranks.slice(0, 5)
    return h('section', { class: 'panel ranking', 'aria-label': type === EXPENSE ? 'Expenses ranking' : 'Income ranking' },
      h('div', { class: 'card-head' }, h('h2', { class: 'card-title', text: type === EXPENSE ? 'Expenses' : 'Income' }),
        h('span', { class: 'card-figure', text: w.money(type === EXPENSE ? tt.expense : tt.income) })),
      ranks.length ? h('div', { class: 'pie' }, donut(ranks.map(r => r.share), ranks.map((_, i) => colourOf(i)))) : h('div', { class: 'empty', text: 'No bills' }),
      shown.map((r, i) => h('div', { class: 'rank-row' }, bubble(r.category?.icon ?? '⭐', 44),
        h('div', { class: 'rank-body' },
          h('div', { class: 'rank-line' }, h('span', { class: 'rank-name', text: `${i + 1} ${r.category?.name ?? 'Uncategorised'}` }), h('span', { class: 'rank-amount', text: w.money(type === EXPENSE ? -r.cents : r.cents) })),
          h('div', { class: 'rank-line muted' }, h('span', { class: 'rank-share', text: percent(r.share) }), h('span', { text: billCount(r.count) })),
          h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: { width: `${Math.max(1, Math.min(100, r.share))}%`, background: colourOf(i) } }))))),
      ranks.length > 5 ? h('button', { class: 'more', type: 'button', 'aria-label': u.expanded[type] ? 'Show fewer' : 'Show all', on: { click: () => { u.expanded[type] = !u.expanded[type]; render() } } }, icon(u.expanded[type] ? 'up2' : 'down2')) : null)
  }
  return h('div', { class: 'reports' },
    h('div', { class: 'topbar' },
      ledgerPicker(ledgers[0] ?? ALL_LEDGERS, id => { u.ledger = id; render() }),
      periodSwitcher({ period: { kind: 'month', ym: u.month }, kinds: ['month'], rules: w.rules, today: t, onChange: p => { u.month = p.ym; u.expanded = { [EXPENSE]: false, [INCOME]: false }; render() } }),
      h('button', { class: 'pill', type: 'button', text: u.topLevel ? 'Top level category' : 'All categories', on: { click: () => { u.topLevel = !u.topLevel; render() } } })),
    h('div', { class: 'panel stats-row report-totals' },
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, h('span', { class: 'arrow expense-arrow', text: a.expense }), 'Expenses'), h('div', { class: 'stat-value', text: w.money(tt.expense) })),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, h('span', { class: 'arrow income-arrow', text: a.income }), 'Income'), h('div', { class: 'stat-value', text: w.money(tt.income) })),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Balance' }), h('div', { class: 'stat-value', text: w.money(tt.income - tt.expense) }))),
    h('div', { class: 'report-grid' }, card(EXPENSE), card(INCOME)))
}

export const routes = {
  reports: { nav: 'reports', title: 'Reports', view: reportsView }
}

export { emptyNote }
