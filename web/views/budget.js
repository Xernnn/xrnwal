// The Budget page (ui/Planning.kt's BudgetScreen): the month's budget, carried, remaining or
// exceeded and daily average, Rollover and its first month, and the category budgets.

import { emptyNote, pageHead, periodSwitcher } from '../components.js'
import { monthLabel, monthOf, parseMonth } from '../lib/periods.js'
import { budgetBlock, budgetLine } from '../parts.js'
import { render, S, today, uiOf } from '../state.js'
import { glyph, h, ring } from '../ui.js'

const ui = () => uiOf('budget', () => ({ month: monthOf(today(), S.wallet.rules) }))

function budgetView() {
  const w = S.wallet
  const t = today()
  const u = ui()
  const head = pageHead({ title: 'Budget' })
  if (!w.settings.budgetEnabled) return h('div', { class: 'budget' }, head, emptyNote('Budget is off'))
  const status = w.overall(u.month, t) ?? w.budget(u.month, t, 0)
  const from = parseMonth(w.settings.rolloverFrom)
  const lines = w.categoryBudgets(u.month, t)
  return h('div', { class: 'budget' }, head,
    h('div', { class: 'panel budget-card' }, periodSwitcher({ period: { kind: 'month', ym: u.month }, kinds: ['month'], rules: w.rules, today: t, onChange: p => { u.month = p.ym; render() } }), budgetBlock(status, false)),
    h('div', { class: 'panel plain-rows' },
      h('div', { class: 'plain-row' }, h('span', { text: 'Rollover' }), h('span', { class: 'muted', text: from !== null ? 'On' : 'Off' })),
      from !== null ? h('div', { class: 'plain-row' }, h('span', { text: 'From' }), h('span', { class: 'muted', text: monthLabel(from, t) })) : null),
    lines.length ? h('h2', { class: 'section-title', text: 'Category budget' }) : null,
    h('div', { class: 'category-budgets' }, lines.map(({ category, status: s }) => h('div', { class: 'panel category-budget' },
      h('div', { class: 'cb-name', text: category?.name ?? 'Removed category' }),
      h('div', { class: 'budget-block' },
        h('div', { class: 'cb-ring' }, ring(s.remainingPercent / 100, 64, 6, glyph(category?.icon ?? '⭐', 30)), h('span', { text: `${s.remainingPercent}%` })),
        h('div', { class: 'budget-lines' }, budgetLine('Budget', w.plain(s.budgetCents)), budgetLine('Expenses', w.plain(s.spentCents)),
          s.remainingCents < 0 ? budgetLine('Exceeded', w.plain(-s.remainingCents), 'amber') : budgetLine('Remaining', w.plain(s.remainingCents))))))))
}

export const routes = {
  budget: { nav: 'budget', title: 'Budget', view: budgetView }
}
