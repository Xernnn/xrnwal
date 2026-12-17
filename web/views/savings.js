// Savings plans (ui/Planning.kt's SavingsScreen, SavingsEditScreen, SavingsDetailScreen): My Plans
// with each plan's progress, a plan's page with what it has saved, its deposits and its schedule, and
// the editor for the three kinds, Fixed, Increment and Flexible. A deposit into an account asks first
// for the account it comes out of, as the phone does; the plan's page can change that account for
// later deposits.

import { confirmDialog, datePicker, emptyNote, iconDialog, pageHead, segmented, sheet } from '../components.js'
import { browserMillis, browserOffset, dateText, localDay, localMinutes, timeText, today as todayAt } from '../lib/periods.js'
import {
  accountName, amountText, depositsOf, MAX_REPETITIONS, needsPayingAccount, nextDeposit, parseAmount, PLAN_KINDS, planFigures, planProgress, planSchedule, payingChoices
} from '../lib/planning.js'
import { REPEAT_LABELS, SAVINGS_LABELS, SAVINGS_TYPES } from '../lib/schedule.js'
import { budgetLine } from '../parts.js'
import { go, render, S, today, uiOf, write } from '../state.js'
import { bubble, glyph, h, icon, ring, toast } from '../ui.js'
import { accountDialog, currencyDialog, currencyLabel, draftOf, editorFoot, formRow, isLetter, isNew, isSave, newButton, openAccounts, pageKeys, withMenu } from './recurring.js'

/** The three kinds, as the phone's tiles show them. */
const KINDS = [['FIXED', '👛'], ['INCREMENT', '📈'], ['FLEXIBLE', '💰']]

// ---- My Plans (SavingsScreen) ---------------------------------------------------------------------

function plansView() {
  const w = S.wallet
  return h('div', { class: 'pl-page' },
    pageHead({ title: 'Savings Plan', back: '#/mine', actions: [newButton('New plan', '#/savings/new')] }),
    S.readOnly ? null : h('div', { class: 'pl-kinds' }, KINDS.map(([type, iconText]) => h('a', { class: 'panel pl-kind pl-hover', href: `#/savings/new/${type}`, 'data-kind': type },
      glyph(iconText, 36), h('span', { text: SAVINGS_LABELS[type] })))),
    h('h2', { class: 'section-title', text: 'My Plans' }),
    w.plans.length ? h('div', { class: 'pl-cards pl-plans' }, w.plans.map(planCard)) : emptyNote('No plans yet'))
}

function planCard(plan) {
  const w = S.wallet
  const p = planProgress(w, plan)
  const card = h('a', { class: 'panel pl-plan pl-hover', href: `#/savings/${plan.id}`, 'data-plan': String(plan.id) },
    bubble(plan.icon, 48),
    h('div', { class: 'pl-plan-body' },
      h('div', { class: 'pl-plan-line' }, h('span', { class: 'pl-plan-name', text: plan.name }), h('span', { class: 'pl-plan-figure', text: `${w.money(p.saved, plan.currency)} / ${w.money(plan.targetCents, plan.currency)}` })),
      h('div', { class: 'bar' }, h('div', { class: 'bar-fill pl-bar-fill', style: { width: `${Math.min(p.fraction, 1) * 100}%` } })),
      h('div', { class: 'pl-plan-line muted small' }, h('span', { text: SAVINGS_LABELS[plan.type] ?? plan.type }), h('span', { text: `${p.percent}%` }))))
  return withMenu(card, () => planMenu(plan))
}

const planMenu = plan => [
  { label: 'Deposit', icon: 'plus', run: () => deposit(plan, nextDeposit(S.wallet, plan)) },
  { label: 'Edit', icon: 'edit', run: () => go(`#/savings/${plan.id}/edit`) },
  null,
  { label: 'Delete', icon: 'trash', danger: true, run: () => deletePlan(plan) }
]

async function deletePlan(plan) {
  const text = (plan.accountId ?? null) !== null || (plan.fromAccountId ?? null) !== null
    ? "Its deposits go with it and leave the accounts' balances." : 'Its deposit history goes with it.'
  if (!(await confirmDialog({ title: `Delete ${plan.name}?`, text }))) return
  if ((await write({ kind: 'plan.delete', id: plan.id })) === null) return
  toast('Plan deleted')
  if (location.hash !== '#/savings') go('#/savings')
}

// ---- deposits ---------------------------------------------------------------------------------------

/**
 * Deposit: the amount ([cents] to start from, the next scheduled one) and the day, not after today.
 * Into an account with nothing to pay from, the account it comes out of is asked for next, and kept
 * on the plan for later deposits, as the phone's paying dialog does.
 */
function deposit(plan, cents = null) {
  if (S.readOnly) return
  const w = S.wallet
  const t = today()
  let day = t
  const input = h('input', { class: 'pl-amount-field', type: 'text', inputmode: 'decimal', value: amountText(w, cents), placeholder: '0', 'aria-label': 'Amount', autocomplete: 'off', maxlength: '24' })
  const problem = h('div', { class: 'field-problem', role: 'alert' })
  const dayButton = h('button', { class: 'pl-row pl-day', type: 'button', 'data-row': 'day', on: { click: async () => {
    const picked = await datePicker(dayButton, { day, max: t, firstDayOfWeek: w.settings.firstDayOfWeek, today: t })
    if (picked === null) return
    day = picked
    dayButton.querySelector('.pl-row-value').textContent = dateText(day, t)
    input.focus()
  } } }, h('span', { class: 'pl-row-label', text: 'Date' }), h('span', { class: 'pl-row-value', text: dateText(day, t) }), icon('next', 'icon small muted'))
  const symbol = w.symbol(plan.currency)
  const s = sheet({
    title: 'Deposit',
    size: 'small',
    className: 'pl-amount-sheet pl-deposit-sheet',
    body: [h('label', { class: 'pl-amount-box' }, symbol ? h('span', { class: 'pl-amount-symbol', text: symbol }) : null, input), problem, h('div', { class: 'pl-list' }, dayButton)],
    actions: [
      { label: 'Cancel', run: () => s.close() },
      {
        label: 'Deposit',
        primary: true,
        run: async () => {
          const amount = input.value.trim() ? parseAmount(w, input.value, plan.currency) : null
          if (!(amount > 0)) {
            problem.textContent = 'Please enter the amount'
            input.focus()
            return
          }
          s.close()
          const now = Date.now()
          const atMillis = day === todayAt(now) ? now : browserMillis(day, localMinutes(now, browserOffset(now)))
          const edits = []
          if (needsPayingAccount(plan)) {
            // Never the receive account itself: a deposit from it into it would move nothing.
            const from = await accountDialog({ title: 'Pay from', accounts: payingChoices(w, plan), selected: plan.fromAccountId ?? undefined })
            if (from === undefined || from === null) return
            edits.push({ kind: 'plan.payFrom', id: plan.id, fromAccountId: from })
          }
          edits.push({ kind: 'deposit.add', planId: plan.id, amountCents: amount, atMillis })
          const id = await write(edits.length === 1 ? edits[0] : { kind: 'batch', edits })
          if (id === null) return
          toast(`Deposited ${S.wallet.money(amount, plan.currency)}`, { label: 'Undo', run: () => write({ kind: 'deposit.delete', id }) }, 6000)
        }
      }
    ]
  })
  requestAnimationFrame(() => input.select())
}

/** Takes a deposit back, with Undo, as a bill is deleted. */
async function deleteDeposit(row) {
  if ((await write({ kind: 'deposit.delete', id: row.id })) === null) return
  toast('Deposit deleted', { label: 'Undo', run: () => write({ kind: 'deposit.restore', row }) }, 6000)
}

async function changePaying(plan) {
  const from = await accountDialog({ title: 'Pay from', accounts: payingChoices(S.wallet, plan), selected: plan.fromAccountId ?? undefined })
  if (from === undefined || from === null || from === plan.fromAccountId) return
  write({ kind: 'plan.payFrom', id: plan.id, fromAccountId: from })
}

// ---- a plan's page (SavingsDetailScreen) ------------------------------------------------------------

function planView(id) {
  const w = S.wallet
  const plan = w.planById.get(id)
  if (!plan) return h('div', { class: 'pl-page' }, pageHead({ title: 'Savings Plan', back: '#/savings' }), emptyNote('This plan no longer exists'))
  const t = today()
  const p = planProgress(w, plan)
  const deposits = depositsOf(w, plan.id)
  const scheduled = plan.type !== 'FLEXIBLE'
  const next = nextDeposit(w, plan)
  const off = !!S.readOnly

  const progress = h('div', { class: 'panel pl-progress' },
    h('div', { class: 'pl-progress-head' }, bubble(plan.icon, 36), h('span', { class: 'muted', text: SAVINGS_LABELS[plan.type] ?? plan.type })),
    ring(p.fraction, 104, 9, h('span', { class: 'ring-big', text: `${p.percent}%` })),
    h('div', { class: 'budget-lines' },
      budgetLine('Target', w.money(plan.targetCents, plan.currency)),
      budgetLine('Saved', w.money(p.saved, plan.currency)),
      budgetLine('Left', w.money(p.left, plan.currency))))
  const accounts = h('div', { class: 'panel pl-list' },
    formRow({ label: 'Receive account', value: accountName(w, plan.accountId) ?? 'None', attrs: { 'data-row': 'receive' } }),
    formRow({ label: 'Pay from', value: accountName(w, plan.fromAccountId) ?? 'None', valueClass: needsPayingAccount(plan) ? 'amber' : '', onClick: off ? null : () => changePaying(plan), attrs: { 'data-row': 'paying' } }))
  const depositRow = d => h('div', { class: 'pl-deposit', 'data-deposit': String(d.id) },
    h('div', { class: 'pl-deposit-when' },
      h('span', { class: 'pl-deposit-day', text: dateText(localDay(d.atMillis, browserOffset(d.atMillis)), t) }),
      h('span', { class: 'muted small', text: [timeText(localMinutes(d.atMillis, browserOffset(d.atMillis))), (d.fromAccountId ?? null) !== null ? accountName(w, d.fromAccountId) : null].filter(Boolean).join('  ') })),
    h('span', { class: 'pl-deposit-amount', text: w.money(d.amountCents, plan.currency) }),
    off ? null : h('button', { class: 'icon-button pl-deposit-delete', type: 'button', 'aria-label': 'Delete deposit', title: 'Delete deposit', on: { click: () => deleteDeposit(d) } }, icon('trash', 'icon small')))
  const depositList = [h('h2', { class: 'section-title', text: 'Deposits' }),
    deposits.length ? h('div', { class: 'panel pl-deposits' }, deposits.map(depositRow)) : emptyNote('No deposits yet')]

  const schedule = scheduled ? [h('h2', { class: 'section-title', text: 'Schedule' }),
    h('div', { class: 'panel pl-schedule' }, planSchedule(w, plan).map(step => h(step.next && !off ? 'button' : 'div', {
      class: `pl-step${step.done ? ' done' : ''}${step.next ? ' next' : ''}`,
      'data-step': String(step.index),
      ...(step.next && !off ? { type: 'button', title: 'Deposit (D)', on: { click: () => deposit(plan, step.cents) } } : {})
    }, h('span', { class: 'pl-step-no', text: String(step.index + 1) }),
    h('span', { class: 'pl-step-day', text: dateText(step.day, t) }),
    h('span', { class: 'pl-step-amount', text: w.money(step.cents, plan.currency) }),
    step.done ? icon('check', 'icon small accent-text') : step.next && !off ? icon('plus', 'icon small') : h('span', { class: 'pl-step-gap' }))))] : []

  return h('div', { class: 'pl-page' },
    pageHead({
      title: plan.name,
      back: '#/savings',
      actions: off ? [] : [
        h('a', { class: 'icon-button', href: `#/savings/${id}/edit`, 'aria-label': 'Edit', title: 'Edit (E)' }, icon('edit')),
        h('button', { class: 'icon-button danger', type: 'button', 'aria-label': 'Delete plan', title: 'Delete plan', on: { click: () => deletePlan(plan) } }, icon('trash'))
      ]
    }),
    h('div', { class: 'pl-cols' },
      h('div', { class: 'pl-col' },
        progress,
        plan.note ? h('div', { class: 'muted pl-note', text: plan.note }) : null,
        accounts,
        off ? null : h('button', { class: 'solid pl-deposit-button', type: 'button', title: 'Deposit (D)', on: { click: () => deposit(plan, next) } }, icon('plus', 'icon small'), h('span', { text: 'Deposit' }))),
      h('div', { class: 'pl-col' }, depositList, schedule)))
}

// ---- the editor (SavingsEditScreen) -----------------------------------------------------------------

function newDraft(type) {
  return { type: SAVINGS_TYPES.includes(type) ? type : 'FIXED', name: '', icon: '🐷', amount: '', currency: S.wallet.base, start: today(), kind: 'WEEKLY', repetitions: 52, accountId: null, fromAccountId: null, note: '' }
}

function draftFrom(plan) {
  return {
    type: plan.type,
    name: plan.name,
    icon: plan.icon ?? '🐷',
    amount: amountText(S.wallet, plan.type === 'INCREMENT' ? plan.startCents : plan.targetCents),
    currency: plan.currency,
    start: plan.startEpochDay,
    kind: plan.repeatKind ?? 'MONTHLY',
    repetitions: plan.repetitions ?? 12,
    accountId: plan.accountId ?? null,
    fromAccountId: plan.fromAccountId ?? null,
    note: plan.note ?? ''
  }
}

function editView(id, type = null) {
  const w = S.wallet
  const existing = id === null ? null : w.planById.get(id)
  if (id !== null && !existing) return h('div', { class: 'pl-page' }, pageHead({ title: 'Savings Plan', back: '#/savings' }), emptyNote('This plan no longer exists'))
  const key = id === null ? `savings/new${type ? `/${type}` : ''}` : `savings/${id}/edit`
  const d = draftOf('savings', key, () => (existing ? draftFrom(existing) : newDraft(type)))
  const back = existing ? `#/savings/${id}` : '#/savings'
  const off = !!S.readOnly
  const set = changed => { Object.assign(d, changed); render() }
  // Once it has deposits, they are counted in its currency and receive account: those stay.
  const locked = !!existing && w.deposits.some(dep => dep.planId === existing.id)
  const cents = d.amount.trim() ? parseAmount(w, d.amount, d.currency) ?? 0 : 0
  const f = planFigures({ type: d.type, cents, kind: d.kind, start: d.start, repetitions: d.repetitions })
  const t = today()

  const name = h('input', { class: 'field-input pl-name', type: 'text', value: d.name, placeholder: 'Plan name', 'aria-label': 'Plan name', maxlength: '60', 'data-focus': 'plan-name', disabled: off, on: { input: ev => { d.name = ev.target.value } } })
  const amount = h('input', { class: 'pl-amount-input', type: 'text', inputmode: 'decimal', value: d.amount, placeholder: '0', 'aria-label': d.type === 'INCREMENT' ? 'Starting amount' : 'Target amount', autocomplete: 'off', maxlength: '24', 'data-focus': 'plan-amount', disabled: off, on: { input: ev => { d.amount = ev.target.value; render() } } })
  const note = h('textarea', { class: 'field-input pl-notes', placeholder: 'Notes', 'aria-label': 'Notes', rows: '3', maxlength: '500', 'data-focus': 'plan-note', disabled: off, on: { input: ev => { d.note = ev.target.value } } })
  note.value = d.note
  // Text, not a number field, so the caret stays where it was as the figures beside it change.
  const reps = h('input', { class: 'field-input pl-reps', type: 'text', inputmode: 'numeric', maxlength: '3', value: String(d.repetitions), 'aria-label': 'Repetitions', 'data-focus': 'plan-reps', autocomplete: 'off', disabled: off, on: {
    input: ev => {
      const n = Number.parseInt(ev.target.value.replace(/\D/g, ''), 10)
      if (n >= 1) { d.repetitions = Math.min(n, MAX_REPETITIONS); render() }
    },
    keydown: ev => {
      if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return
      ev.preventDefault()
      d.repetitions = Math.min(Math.max(d.repetitions + (ev.key === 'ArrowUp' ? 1 : -1), 1), MAX_REPETITIONS)
      render()
    },
    change: () => render()
  } })
  const symbol = w.symbol(d.currency)

  const left = h('div', { class: 'panel pl-form' },
    existing ? null : segmented(SAVINGS_TYPES.map(k => [k, SAVINGS_LABELS[k]]), d.type, k => set({ type: k }), { label: 'Kind of plan', className: 'pl-tabs' }),
    h('div', { class: 'pl-name-line' },
      h('button', { class: 'pl-icon-pick', type: 'button', 'aria-label': 'Icon', title: 'Icon', disabled: off, on: { click: async () => {
        const picked = await iconDialog({ selected: d.icon })
        if (picked !== undefined) set({ icon: picked })
      } } }, bubble(d.icon, 52)),
      name),
    h('label', { class: 'pl-amount' }, h('span', { class: 'pl-row-label', text: d.type === 'INCREMENT' ? 'Starting amount' : 'Target amount' }),
      h('span', { class: 'pl-amount-line' }, symbol ? h('span', { class: 'pl-amount-symbol', text: symbol }) : null, amount)),
    h('div', { class: 'pl-list' },
      formRow({ label: 'Currency', value: currencyLabel(d.currency), onClick: locked ? null : async () => {
        const picked = await currencyDialog(d.currency)
        if (picked !== undefined) set({ currency: picked })
      }, attrs: { 'data-row': 'currency' } }),
      formRow({ label: 'Receive account', value: accountName(w, d.accountId) ?? 'None', onClick: locked ? null : async () => {
        const picked = await accountDialog({ title: 'Receive account', accounts: openAccounts(), selected: d.accountId, none: true })
        if (picked !== undefined) set({ accountId: picked })
      }, attrs: { 'data-row': 'receive' } }),
      formRow({ label: 'Pay from', value: accountName(w, d.fromAccountId) ?? 'None', onClick: async () => {
        const picked = await accountDialog({ title: 'Pay from', accounts: openAccounts(), selected: d.fromAccountId, none: true })
        if (picked !== undefined) set({ fromAccountId: picked })
      }, attrs: { 'data-row': 'paying' } })),
    note)

  const right = d.type === 'FLEXIBLE' ? null : h('div', { class: 'panel pl-form' },
    h('div', { class: 'pl-list' },
      formRow({ label: 'Start date', value: dateText(d.start, t), onClick: async anchor => {
        const day = await datePicker(anchor, { day: d.start, firstDayOfWeek: w.settings.firstDayOfWeek, today: t })
        if (day !== null) set({ start: day })
      }, attrs: { 'data-row': 'start' } }),
      h('div', { class: 'pl-row', 'data-row': 'period' }, h('span', { class: 'pl-row-label', text: 'Period' }),
        segmented((PLAN_KINDS.includes(d.kind) ? PLAN_KINDS : [...PLAN_KINDS, d.kind]).map(k => [k, REPEAT_LABELS[k] ?? k]), d.kind, kind => set({ kind }), { label: 'Period', className: 'pl-units' })),
      h('label', { class: 'pl-row', 'data-row': 'repetitions' }, h('span', { class: 'pl-row-label', text: 'Repetitions' }), reps),
      formRow({ label: 'End date', value: dateText(f.end, t), attrs: { 'data-row': 'end' } }),
      d.type === 'FIXED'
        ? formRow({ label: 'Amount per repetition', value: w.money(f.perDeposit, d.currency), valueClass: 'pl-figure', attrs: { 'data-row': 'per' } })
        : formRow({ label: 'Target amount', value: w.money(f.target, d.currency), valueClass: 'pl-figure', attrs: { 'data-row': 'target' } })))

  return h('div', { class: 'pl-page pl-editor', 'data-editor': 'savings' },
    pageHead({ title: existing ? 'Edit plan' : `${SAVINGS_LABELS[d.type]} plan`, back }),
    h('div', { class: `pl-cols${right ? '' : ' single'}` }, h('div', { class: 'pl-col' }, left), right ? h('div', { class: 'pl-col' }, right) : null),
    editorFoot(back, () => savePlan(d, existing), d.saving))
}

async function savePlan(d, existing) {
  if (d.saving || S.readOnly) return
  const w = S.wallet
  const cents = d.amount.trim() ? parseAmount(w, d.amount, d.currency) ?? 0 : 0
  if (!d.name.trim() || cents <= 0) return toast('Please enter a name and an amount')
  if (d.fromAccountId !== null && d.fromAccountId === d.accountId) return toast('Choose two different accounts')
  const f = planFigures({ type: d.type, cents, kind: d.kind, start: d.start, repetitions: d.repetitions })
  // A repeat the plan already had stays as it was while its start and period do.
  const kept = existing && existing.repeatKind === d.kind && existing.startEpochDay === d.start
  const plan = {
    type: d.type,
    name: d.name.trim(),
    icon: d.icon,
    targetCents: f.target,
    startCents: cents,
    currency: d.currency,
    startEpochDay: d.start,
    repeatKind: d.kind,
    repeatValue: kept ? existing.repeatValue : f.rule.value,
    repetitions: d.repetitions,
    accountId: d.accountId,
    note: d.note.trim(),
    fromAccountId: d.fromAccountId
  }
  d.saving = true
  render()
  const id = await write({ kind: 'plan.save', ...(existing ? { id: existing.id } : {}), plan }, { quiet: true })
  d.saving = false
  if (id === null) return render()
  uiOf('savings').draft = null
  toast(existing ? 'Saved' : 'Plan added')
  go(existing ? `#/savings/${existing.id}` : '#/savings')
}

// ---- routes and keys ----------------------------------------------------------------------------

function savingsView(args) {
  if (args[0] === 'new') return editView(null, args[1] ?? null)
  const id = Number(args[0])
  if (args[0] !== undefined && Number.isSafeInteger(id)) return args[1] === 'edit' ? editView(id) : planView(id)
  return plansView()
}

pageKeys('savings', (ev, args) => {
  if (args[0] === 'new' || args[1] === 'edit') {
    const d = uiOf('savings').draft
    if (!isSave(ev) || !d) return false
    document.activeElement?.dispatchEvent(new Event('change', { bubbles: true }))
    savePlan(d, args[0] === 'new' ? null : S.wallet.planById.get(Number(args[0])) ?? null)
    return true
  }
  if (S.readOnly) return false
  if (isNew(ev)) {
    go('#/savings/new')
    return true
  }
  const plan = args[0] ? S.wallet.planById.get(Number(args[0])) : null
  if (plan && isLetter(ev, 'd')) {
    deposit(plan, nextDeposit(S.wallet, plan))
    return true
  }
  if (plan && isLetter(ev, 'e')) {
    go(`#/savings/${plan.id}/edit`)
    return true
  }
  return false
})

export const routes = {
  savings: { nav: 'mine', title: 'Savings Plan', view: savingsView }
}
