// The Budget page (ui/Planning.kt's BudgetScreen): the master switch; the month's budget with what
// rolled over, remaining or exceeded and the daily average, the amount changed in place; Rollover
// and its first month; and the category budgets, added by category, changed and deleted.

import { chooseDialog, emptyNote, pageHead, periodPicker, periodSwitcher, toggle } from '../components.js'
import { monthLabel, monthOf, parseMonth } from '../lib/periods.js'
import { budgetChoices, budgetPage, monthKey, overallBudget, rolloverStart } from '../lib/planning.js'
import { budgetLine } from '../parts.js'
import { onNewDay, render, S, today, uiOf, write } from '../state.js'
import { glyph, h, icon, ring, toast } from '../ui.js'
import { amountSheet, formRow, isLetter, isNew, pageKeys, withMenu } from './recurring.js'

const ui = () => uiOf('budget', () => ({ month: monthOf(today(), S.wallet.rules) }))

onNewDay((before, now) => {
  const u = S.ui.budget
  if (u?.month === monthOf(before, S.wallet.rules)) u.month = monthOf(now, S.wallet.rules)
})

const settings = changed => write({ kind: 'settings', changed })

/** Monthly budget: an empty field or one that can't be read sets none, as the phone saves it. */
async function editMonthly() {
  if (S.readOnly) return
  const cents = await amountSheet({ title: 'Monthly budget', cents: overallBudget(S.wallet)?.amountCents ?? null, allowEmpty: true })
  if (cents === undefined) return
  write({ kind: 'budget.save', categoryId: null, amountCents: cents ?? 0 })
}

/** Category: the expense categories at the top without a budget, then the amount for it. */
async function addCategoryBudget() {
  if (S.readOnly) return
  const w = S.wallet
  const choices = budgetChoices(w)
  if (!choices.length) return toast('Every category has a budget')
  const id = await chooseDialog({ title: 'Category', options: choices.map(c => ({ value: c.id, label: c.name, icon: c.icon })) })
  if (id === undefined) return
  const cents = await amountSheet({ title: `${w.categoryById.get(id)?.name ?? 'Category'} budget` })
  if (cents === undefined || !(cents > 0)) return
  write({ kind: 'budget.save', categoryId: id, amountCents: cents })
}

async function editCategoryBudget(budget, name) {
  if (S.readOnly) return
  const cents = await amountSheet({ title: name, cents: budget.amountCents, actions: [{ label: 'Delete', danger: true, run: () => deleteCategoryBudget(budget) }] })
  if (cents === undefined || cents === null || cents === budget.amountCents) return
  write({ kind: 'budget.save', categoryId: budget.categoryId, amountCents: cents })
}

async function deleteCategoryBudget(budget) {
  if ((await write({ kind: 'budget.delete', categoryId: budget.categoryId })) === null) return
  toast('Category budget deleted', { label: 'Undo', run: () => write({ kind: 'budget.save', categoryId: budget.categoryId, amountCents: budget.amountCents }) }, 6000)
}

function budgetView() {
  const w = S.wallet
  const t = today()
  const u = ui()
  const off = !!S.readOnly
  const on = w.settings.budgetEnabled
  const master = toggle(on, v => settings({ budgetEnabled: v }), 'Budget')
  master.disabled = off
  master.title = on ? 'Budget on' : 'Budget off'
  const head = pageHead({ title: 'Budget', children: [master] })
  if (!on) return h('div', { class: 'pl-page pl-budget' }, head, emptyNote('Budget is off'))

  const page = budgetPage(w, u.month, t)
  const status = page.status
  const from = parseMonth(w.settings.rolloverFrom)

  // The month: its ring and lines, the amount changed where it is shown.
  const lines = [
    h('div', { class: 'budget-line' }, h('span', { class: 'muted', text: 'Budget' }),
      h('button', { class: 'pl-budget-edit', type: 'button', title: 'Change budget (B)', 'aria-label': 'Change budget', disabled: off, on: { click: editMonthly } },
        h('span', { class: 'budget-value', text: w.plain(status.setCents) }), icon('edit', 'icon tiny'))),
    status.carriedCents !== 0 ? budgetLine('Carried', w.signedPlain(status.carriedCents), status.carriedCents < 0 ? 'amber' : '') : null,
    status.remainingCents < 0 ? budgetLine('Exceeded', w.plain(-status.remainingCents), 'amber') : budgetLine('Remaining', w.plain(status.remainingCents)),
    budgetLine('Daily avg', w.plain(status.dailyAverageCents))
  ]
  const month = h('div', { class: 'panel pl-month budget-card' },
    periodSwitcher({ period: { kind: 'month', ym: u.month }, kinds: ['month'], rules: w.rules, today: t, onChange: p => { u.month = p.ym; render() }, label: 'Month' }),
    h('div', { class: `budget-block${status.remainingCents < 0 ? ' over' : ''}` },
      ring(status.remainingPercent / 100, 116, 10, h('span', { class: 'ring-big', text: `${status.remainingPercent}%` })),
      h('div', { class: 'budget-lines' }, lines)))

  const rolloverSwitch = toggle(from !== null, v => settings({ rolloverFrom: v ? rolloverStart(w, t) : undefined }), 'Rollover')
  rolloverSwitch.disabled = off
  const rollover = h('div', { class: 'panel pl-list' },
    h('div', { class: 'pl-row', 'data-row': 'rollover' }, h('span', { class: 'pl-row-label', text: 'Rollover' }), rolloverSwitch),
    from !== null ? formRow({ label: 'From', value: monthLabel(from, t), onClick: off ? null : anchor => periodPicker(anchor, {
      period: { kind: 'month', ym: from },
      kinds: ['month'],
      rules: w.rules,
      today: t,
      onChange: p => settings({ rolloverFrom: monthKey(p.ym) })
    }), attrs: { 'data-row': 'from' } }) : null)

  const canAdd = !off && budgetChoices(w).length > 0
  const cards = page.categories.map(({ budget, category, status: s }) => {
    const name = category?.name ?? 'Removed category'
    const card = h('button', { class: 'panel pl-cb pl-hover', type: 'button', 'data-budget': String(budget.categoryId), disabled: off, on: { click: () => editCategoryBudget(budget, name) } },
      h('div', { class: 'pl-cb-ring' }, ring(s.remainingPercent / 100, 64, 6, glyph(category?.icon ?? '⭐', 30)), h('span', { text: `${s.remainingPercent}%` })),
      h('div', { class: 'pl-cb-body' },
        h('div', { class: 'pl-cb-name' }, h('span', { text: name }), icon('next', 'icon small muted')),
        h('div', { class: 'budget-lines' },
          budgetLine('Budget', w.plain(s.budgetCents)),
          budgetLine('Expenses', w.plain(s.spentCents)),
          s.remainingCents < 0 ? budgetLine('Exceeded', w.plain(-s.remainingCents), 'amber') : budgetLine('Remaining', w.plain(s.remainingCents)))))
    return withMenu(card, () => [
      { label: 'Edit', icon: 'edit', run: () => editCategoryBudget(budget, name) },
      null,
      { label: 'Delete', icon: 'trash', danger: true, run: () => deleteCategoryBudget(budget) }
    ])
  })

  return h('div', { class: 'pl-page pl-budget' }, head,
    h('div', { class: 'pl-cols' },
      h('div', { class: 'pl-col' }, month, rollover),
      h('div', { class: 'pl-col' },
        h('div', { class: 'pl-section' }, h('h2', { class: 'section-title', text: 'Category budget' }),
          canAdd ? h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Add category budget', title: 'Add category budget (N)', on: { click: addCategoryBudget } }, icon('plus')) : null),
        cards.length ? h('div', { class: 'pl-cbs' }, cards)
          : canAdd ? h('button', { class: 'panel pl-add-card', type: 'button', on: { click: addCategoryBudget } }, icon('plus'), h('span', { text: 'Category budget' }))
            : emptyNote('No category budgets'))))
}

pageKeys('budget', ev => {
  if (S.readOnly || !S.wallet.settings.budgetEnabled) return false
  if (isNew(ev)) {
    addCategoryBudget()
    return true
  }
  if (isLetter(ev, 'b')) {
    editMonthly()
    return true
  }
  return false
})

export const routes = {
  budget: { nav: 'budget', title: 'Budget', view: budgetView }
}
