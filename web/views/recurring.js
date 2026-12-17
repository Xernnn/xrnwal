// Recurring transactions (ui/Planning.kt's RecurringScreen, RecurringDetailScreen, RecurringEditScreen):
// the rules as cards, a rule's page with the bills it recorded, and its editor, which asks what to do
// with dates a rule has already passed exactly as the phone does. Also the pieces the Budget and
// Savings Plan pages share with it: the account, currency, category and tag pickers, the amount sheet,
// form rows, and the keys these pages answer (N makes a new one; Enter saves an editor).

import { anyLayer, chooseDialog, confirmDialog, datePicker, emptyNote, menu, pageHead, segmented, sheet, toggle, typingIn } from '../components.js'
import { currencyName, flag } from '../lib/money.js'
import { dateText, timeText, weekday, WEEKDAY_NAMES, ymd } from '../lib/periods.js'
import { accountName, amountText, MAX_EVERY, MAX_TIMES, nowAt, parseAmount, pastDates, pastQuestion, recurringProblem, ruleCard, tagText } from '../lib/planning.js'
import { longLabel, ofWheel, REPEAT_UNITS, ruleTags, UNIT_LABELS, wheelCount, wheelUnit } from '../lib/schedule.js'
import { ALL_LEDGERS, argb, CREDIT, EXPENSE, TRANSFER } from '../lib/wallet.js'
import { ledgerPicker } from '../parts.js'
import { accountBubble, billDays } from '../rows.js'
import { go, render, S, shown, shownLedger, today, uiOf, write } from '../state.js'
import { bubble, glyph, h, icon, toast } from '../ui.js'

// ---- keys these pages answer ------------------------------------------------------------------
//
// app.js gives N to a new bill everywhere; on these pages N makes a new plan, rule or category budget
// instead, and Enter saves an editor. Taken before app.js sees the key, and only while no layer (a
// sheet, a menu or the bill editor) is on top.

const PAGE_KEYS = new Map()

/** [handler](ev, args) answers keys on route [name]; it returns true for a key it took. */
export function pageKeys(name, handler) {
  PAGE_KEYS.set(name, handler)
}

addEventListener('keydown', ev => {
  if (ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey || anyLayer() || !S.wallet) return
  const [name = '', ...args] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
  const handler = PAGE_KEYS.get(name)
  if (handler?.(ev, args)) {
    ev.preventDefault()
    ev.stopPropagation()
  }
}, true)

/** N, not while typing. */
export const isNew = ev => (ev.key === 'n' || ev.key === 'N') && !ev.shiftKey && !typingIn(ev.target)

/** Enter on an editor page, but not on a button, a link or a note being written. */
export const isSave = ev => ev.key === 'Enter' && !['BUTTON', 'A', 'TEXTAREA', 'SELECT'].includes(ev.target?.tagName)

/** A key of one letter, not while typing. */
export const isLetter = (ev, letter) => ev.key.toLowerCase() === letter && !ev.shiftKey && !typingIn(ev.target)

/**
 * A view's editor draft for [key], made by [make] when the page is opened afresh. Drawn again (a
 * choice made, the copy refreshed), the page keeps what has been typed.
 */
export function draftOf(view, key, make) {
  const u = uiOf(view)
  const fresh = document.getElementById('app')?.dataset.view !== key
  if (!u.draft || u.draft.key !== key || fresh) u.draft = { key, saving: false, ...make() }
  return u.draft
}

/** The right button, the menu key or Shift+F10 on [el] opens [items]() as its menu. */
export function withMenu(el, items) {
  el.addEventListener('contextmenu', ev => {
    if (S.readOnly) return
    ev.preventDefault()
    menu({ x: ev.clientX, y: ev.clientY }, items())
  })
  el.addEventListener('keydown', ev => {
    if (S.readOnly) return
    if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) {
      ev.preventDefault()
      menu(el, items())
    }
  })
  return el
}

/** A pill for a new plan or rule, at the head of its list. */
export const newButton = (title, hash) => (S.readOnly ? null
  : h('a', { class: 'pill pl-new', href: hash, title: `${title} (N)`, 'aria-label': title }, icon('plus', 'icon small'), h('span', { text: 'New' })))

// ---- pickers the planning pages share -------------------------------------------------------------

/** The open accounts, as every account picker offers them. */
export const openAccounts = () => S.wallet.accounts.filter(a => !a.archived)

/**
 * Select Account (ui/BillEdit.kt's AccountDialog): [accounts] grouped as savings and credit, each with
 * its balance; [none] adds a way to bind none. Resolves the id, null for none, or undefined when closed.
 */
export function accountDialog({ title = 'Select Account', accounts, selected = undefined, none = false }) {
  const w = S.wallet
  return new Promise(resolve => {
    let answer
    const pick = id => { answer = id; s.close() }
    const row = a => h('button', { class: `pl-account${a.id === selected ? ' on' : ''}`, type: 'button', 'data-account': String(a.id), on: { click: () => pick(a.id) } },
      accountBubble(a, 40),
      h('span', { class: 'pl-account-name', text: a.name.trim() }),
      h('span', { class: 'pl-account-balance' }, h('span', { class: 'muted small', text: 'Balance' }), h('span', { text: shown(w.money(w.balance(a), a.currency)) })))
    const groups = [['Savings Account', accounts.filter(a => a.kind !== CREDIT)], ['Credit Account', accounts.filter(a => a.kind === CREDIT)]].filter(([, list]) => list.length)
    const s = sheet({
      title,
      size: 'small',
      className: 'pl-account-sheet',
      body: [
        ...groups.map(([name, list]) => h('div', { class: 'pl-account-group' }, h('div', { class: 'pl-group-title', text: name }), list.map(row))),
        none ? h('button', { class: `pl-account pl-none${selected === null ? ' on' : ''}`, type: 'button', 'data-account': 'none', on: { click: () => pick(null) } },
          h('span', { class: 'bubble pl-none-bubble' }, icon('minus', 'icon small')), h('span', { class: 'pl-account-name', text: 'None' })) : null,
        accounts.length ? null : h('div', { class: 'muted pl-empty-line', text: 'No accounts' })
      ],
      onClose: () => resolve(answer)
    })
    requestAnimationFrame(() => s.el.querySelector('.pl-account.on')?.scrollIntoView({ block: 'nearest' }))
  })
}

/** Currency (CurrencyDialog): the base, then those with a rate. Resolves the code, or undefined. */
export function currencyDialog(selected) {
  return chooseDialog({
    title: 'Currency',
    selected,
    options: S.wallet.currencyChoices().map(code => ({ value: code, label: code, detail: currencyName(code), icon: `e:${flag(code)}` }))
  })
}

/** "$ (AUD)", as the currency row reads. */
export const currencyLabel = code => `${S.wallet.symbol(code) || code} (${code})`

/**
 * Category (CategoryDialog): every category in use, expense or income under tabs, each top-level one
 * with its subcategories under it. Resolves the id, or undefined when closed.
 */
export function categoryDialog(selected = null) {
  const w = S.wallet
  return new Promise(resolve => {
    let answer
    let tab = w.categoryById.get(selected)?.type === 1 ? 1 : 0
    const s = sheet({ title: 'Category', size: 'small', className: 'pl-category-sheet', onClose: () => resolve(answer) })
    const option = (c, sub) => h('button', {
      class: `pl-category${sub ? ' sub' : ''}${c.id === selected ? ' on' : ''}`,
      type: 'button',
      'data-category': String(c.id),
      on: { click: () => { answer = c.id; s.close() } }
    }, glyph(c.icon, sub ? 22 : 28), h('span', { class: 'pl-category-label', text: c.name }), c.id === selected ? icon('check', 'icon small accent-text') : null)
    const draw = () => {
      const live = w.categories.filter(c => c.type === tab && c.active)
      const placed = new Set()
      const list = []
      for (const top of live.filter(c => (c.parentId ?? null) === null)) {
        list.push(option(top, false))
        placed.add(top.id)
        for (const sub of live.filter(c => c.parentId === top.id)) {
          list.push(option(sub, true))
          placed.add(sub.id)
        }
      }
      for (const c of live) if (!placed.has(c.id)) list.push(option(c, true))
      s.setBody([
        segmented([[0, 'Expenses'], [1, 'Income']], tab, t => { tab = t; draw() }, { label: 'Type', className: 'pl-tabs' }),
        h('div', { class: 'pl-category-list' }, list.length ? list : h('div', { class: 'muted pl-empty-line', text: 'No categories' }))
      ])
      requestAnimationFrame(() => s.el.querySelector('.pl-category.on')?.scrollIntoView({ block: 'nearest' }))
    }
    draw()
  })
}

/** Tags (TagDialog): each tag on or off, then Done. Resolves the ids chosen, or undefined. */
export function tagDialog(selected) {
  const w = S.wallet
  return new Promise(resolve => {
    let answer
    const chosen = new Set(selected)
    const s = sheet({
      title: 'Tags',
      size: 'small',
      onClose: () => resolve(answer),
      actions: [
        { label: 'Cancel', run: () => s.close() },
        { label: 'Done', primary: true, run: () => { answer = [...chosen]; s.close() } }
      ]
    })
    const draw = () => s.setBody(w.tags.length
      ? h('div', { class: 'pl-tag-list' }, w.tags.map(t => h('button', {
        class: `pl-tag${chosen.has(t.id) ? ' on' : ''}`,
        type: 'button',
        role: 'checkbox',
        'aria-checked': String(chosen.has(t.id)),
        'data-tag': String(t.id),
        on: { click: () => { if (chosen.has(t.id)) chosen.delete(t.id); else chosen.add(t.id); draw() } }
      }, h('span', { class: 'tag-chip', text: t.name, style: { color: argb(t.color), background: argb(t.color, 0.22) } }), chosen.has(t.id) ? icon('check', 'icon small accent-text') : null)))
      : h('div', { class: 'muted pl-empty-line', text: 'No tags yet' }))
    draw()
  })
}

/** Tag chips, as a row shows the tags picked. */
export const tagChips = ids => ids.map(id => S.wallet.tagById.get(id)).filter(Boolean)
  .map(t => h('span', { class: 'tag-chip', text: t.name, style: { color: argb(t.color), background: argb(t.color, 0.22) } }))

/**
 * One amount typed in the owner's number format (the phone's numeric InputDialog): [cents] to start
 * from, [code] the currency it is in. [actions] go before Cancel and Save, each {label, danger, run}.
 * Resolves the cents typed, null for an empty field when [allowEmpty], or undefined when closed.
 */
export function amountSheet({ title, cents = null, code = S.wallet.base, actions = [], allowEmpty = false }) {
  const w = S.wallet
  return new Promise(resolve => {
    let answer
    const input = h('input', { class: 'pl-amount-field', type: 'text', inputmode: 'decimal', value: amountText(w, cents), placeholder: '0', 'aria-label': title, autocomplete: 'off', maxlength: '24' })
    const problem = h('div', { class: 'field-problem', role: 'alert' })
    const symbol = w.symbol(code)
    const s = sheet({
      title,
      size: 'small',
      className: 'pl-amount-sheet',
      body: [h('label', { class: 'pl-amount-box' }, symbol ? h('span', { class: 'pl-amount-symbol', text: symbol }) : null, input), problem],
      actions: [
        ...actions.map(a => ({ label: a.label, danger: a.danger, run: () => { s.close(); a.run() } })),
        { label: 'Cancel', run: () => s.close() },
        {
          label: 'Save',
          primary: true,
          run: () => {
            const text = input.value.trim()
            const value = text ? parseAmount(w, text, code) : null
            if (value === null && !(allowEmpty && !text)) {
              problem.textContent = /^[\d\s.,]+$/.test(text) ? 'That amount is too large' : 'Please enter the amount'
              input.focus()
              return
            }
            answer = value
            s.close()
          }
        }
      ],
      onClose: () => resolve(answer)
    })
    requestAnimationFrame(() => input.select())
  })
}

/** A row of a planning form: its label, what it holds, and a chevron when it opens a picker. */
export function formRow({ label, value = null, valueClass = '', end = null, onClick = null, attrs = {} }) {
  const children = [h('span', { class: 'pl-row-label', text: label }),
    value !== null ? h('span', { class: `pl-row-value ${valueClass}`, text: value }) : null,
    end,
    onClick ? icon('next', 'icon small muted') : null]
  return onClick
    ? h('button', { class: 'pl-row', type: 'button', disabled: !!S.readOnly, on: { click: ev => onClick(ev.currentTarget) }, ...attrs }, children)
    : h('div', { class: 'pl-row', ...attrs }, children)
}

/** The foot of an editor page: Cancel back to [back], and Save (Enter). */
export const editorFoot = (back, save, busy) => h('div', { class: 'pl-foot' },
  h('a', { class: 'text-button', href: back, text: 'Cancel' }),
  h('button', { class: 'solid pl-save', type: 'button', text: 'Save', title: 'Save (Enter)', disabled: !!S.readOnly || busy, on: { click: save } }))

// ---- the rules --------------------------------------------------------------------------------

const ruleRepeat = row => ({ kind: row.repeatKind ?? 'MONTHLY', value: row.repeatValue ?? 1, every: row.every ?? 1 })

/** The card every rule is shown as (RecurringCard), its InfoLines under it. */
function ruleCardEl(row, { open = true } = {}) {
  const w = S.wallet
  const t = today()
  const c = ruleCard(w, row)
  const line = (label, value, cls = '') => h('div', { class: 'pl-info' }, h('span', { class: 'muted', text: label }), h('span', { class: `pl-info-value ${cls}`, text: value }))
  const body = [
    h('div', { class: 'pl-rule-top' },
      bubble(c.icon, 52),
      h('div', { class: 'pl-rule-name' }, h('div', { class: 'pl-rule-title', text: c.title }), c.note ? h('div', { class: 'muted pl-rule-note', text: c.note }) : null),
      h('div', { class: `pl-rule-amount ${row.type === EXPENSE ? 'expense' : row.type === TRANSFER ? '' : 'income'}`, text: c.perPeriod })),
    h('div', { class: 'pl-info-lines' },
      line('Start time', dateText(row.startEpochDay, t)),
      line('Repeat', longLabel(ruleRepeat(row))),
      line('Recorded', c.recorded),
      line('Remaining', c.remaining),
      c.next !== null && !c.accountGone ? line('Next', `${dateText(c.next, t)}, ${timeText(row.minuteOfDay ?? 480)}`) : null,
      line('Account', c.account, c.accountGone ? 'danger-text' : ''))
  ]
  if (!open) return h('div', { class: 'panel pl-rule', 'data-rule': String(row.id) }, body)
  const card = h('a', { class: 'panel pl-rule pl-hover', href: `#/recurring/${row.id}`, 'data-rule': String(row.id) }, body)
  return withMenu(card, () => [
    { label: 'Edit', icon: 'edit', run: () => go(`#/recurring/${row.id}/edit`) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteRule(row) }
  ])
}

async function deleteRule(row) {
  const ok = await confirmDialog({ title: 'Delete this recurring item?', text: 'Bills it already recorded stay. No new ones will be added.' })
  if (!ok) return
  if ((await write({ kind: 'recurring.delete', id: row.id })) === null) return
  toast('Recurring item deleted')
  if (location.hash !== '#/recurring') go('#/recurring')
}

/** The rules, those of archived ledgers last under "Archived": they record nothing (docs/archived.md). */
function listView() {
  const w = S.wallet
  const old = w.recurring.filter(r => w.archivedIds.has(r.ledgerId))
  return h('div', { class: 'pl-page' },
    pageHead({ title: 'Recurring Transactions', back: '#/mine', actions: [newButton('New recurring item', '#/recurring/new')] }),
    w.rulesInUse.length ? h('div', { class: 'pl-cards' }, w.rulesInUse.map(r => ruleCardEl(r))) : old.length ? null : emptyNote('Nothing recurring yet'),
    old.length ? [h('h2', { class: 'section-title', text: 'Archived' }), h('div', { class: 'pl-cards', 'data-group': 'archived' }, old.map(r => ruleCardEl(r)))] : null)
}

function ruleView(id) {
  const w = S.wallet
  const row = w.ruleById.get(id)
  if (!row) return h('div', { class: 'pl-page' }, pageHead({ title: 'Recurring Transactions', back: '#/recurring' }), emptyNote('This item no longer exists'))
  const bills = w.bills.filter(b => b.recurringId === id)
  return h('div', { class: 'pl-page' },
    pageHead({
      title: 'Recurring',
      back: '#/recurring',
      actions: S.readOnly ? [] : [
        h('a', { class: 'icon-button', href: `#/recurring/${id}/edit`, 'aria-label': 'Edit', title: 'Edit (E)' }, icon('edit')),
        h('button', { class: 'icon-button danger', type: 'button', 'aria-label': 'Delete', title: 'Delete', on: { click: () => deleteRule(row) } }, icon('trash'))
      ]
    }),
    h('div', { class: 'pl-cols' },
      h('div', { class: 'pl-col pl-sticky' }, ruleCardEl(row, { open: false })),
      h('div', { class: 'pl-col pl-bills' }, bills.length ? billDays(bills) : emptyNote('No bills yet'))))
}

// ---- the editor (RecurringEditScreen) ---------------------------------------------------------------

function newDraft() {
  const w = S.wallet
  const t = today()
  const shownId = shownLedger()
  return {
    tab: 0,
    categoryId: null,
    note: '',
    amount: '',
    currency: w.base,
    start: t,
    kind: 'MONTHLY',
    value: ymd(t).d,
    every: 1,
    inBudget: true,
    tagIds: [],
    minute: 480,
    times: 12,
    accountId: null,
    toAccountId: null,
    ledgerId: shownId !== ALL_LEDGERS && w.ledgerInUse(shownId) ? shownId : w.ledgersInUse[0]?.id ?? 0
  }
}

function draftFrom(row) {
  return {
    tab: row.type === TRANSFER ? 1 : 0,
    categoryId: row.categoryId ?? null,
    note: row.note ?? '',
    amount: amountText(S.wallet, row.amountCents),
    currency: row.currency,
    start: row.startEpochDay,
    kind: row.repeatKind ?? 'MONTHLY',
    value: row.repeatValue ?? 1,
    every: row.every ?? 1,
    inBudget: row.inBudget ?? true,
    tagIds: ruleTags(row),
    minute: row.minuteOfDay ?? 480,
    times: row.times ?? 12,
    accountId: row.accountId ?? null,
    toAccountId: row.toAccountId ?? null,
    ledgerId: row.ledgerId
  }
}

const NARROW_WEEKDAYS = WEEKDAY_NAMES.map(n => n[0])

/** The weekday or day-of-month grid (NumberGrid). */
function numberGrid(values, selected, label, onPick, name) {
  return h('div', { class: `pl-grid${values.length === 7 ? ' week' : ''}`, role: 'radiogroup', 'aria-label': name }, values.map(v => h('button', {
    class: `pl-grid-cell${v === selected ? ' on' : ''}`,
    type: 'button',
    role: 'radio',
    'aria-checked': String(v === selected),
    'aria-label': values.length === 7 ? WEEKDAY_NAMES[v - 1] : `Day ${v}`,
    'data-value': String(v),
    disabled: !!S.readOnly,
    text: label(v),
    on: { click: () => onPick(v) }
  })))
}

/** One side of a transfer (TransferEnd): the account's icon above its name. */
function transferEnd(title, accountId, onClick) {
  const w = S.wallet
  const account = accountId === null ? null : w.accountById.get(accountId)
  const gone = accountId !== null && !account
  return h('button', { class: 'pl-end', type: 'button', disabled: !!S.readOnly, title, 'data-end': title, on: { click: ev => onClick(ev.currentTarget) } },
    account ? accountBubble(account, 56) : h('span', { class: 'pl-end-empty' }, icon('plus')),
    h('span', { class: `pl-end-name${gone ? ' danger-text' : account ? '' : ' muted'}`, text: account ? account.name.trim() : gone ? 'Deleted' : title }))
}

const SIDE_TITLES = { from: 'Payment account', to: 'Receive account', account: 'Select Account' }

function editView(id) {
  const w = S.wallet
  const existing = id === null ? null : w.ruleById.get(id)
  const key = id === null ? 'recurring/new' : `recurring/${id}/edit`
  if (id !== null && !existing) return h('div', { class: 'pl-page' }, pageHead({ title: 'Recurring Transactions', back: '#/recurring' }), emptyNote('This item no longer exists'))
  const d = draftOf('recurring', key, () => (existing ? draftFrom(existing) : newDraft()))
  const back = existing ? `#/recurring/${id}` : '#/recurring'
  const off = !!S.readOnly
  const set = changed => { Object.assign(d, changed); render() }
  const gone = accountId => accountId !== null && !w.accountById.has(accountId)
  const transfer = d.tab === 1
  const rule = { kind: d.kind, value: d.value, every: d.every }

  const pickAccount = async side => {
    const picked = await accountDialog({ title: SIDE_TITLES[side], accounts: openAccounts(), selected: side === 'to' ? d.toAccountId : d.accountId, none: side === 'account' })
    if (picked !== undefined) set(side === 'to' ? { toAccountId: picked } : { accountId: picked })
  }

  // The top: a category and its note, or a transfer's two accounts and its notes.
  const category = w.categoryById.get(d.categoryId)
  const categoryGone = d.categoryId !== null && !category
  const top = transfer
    ? h('div', { class: 'pl-transfer' },
      transferEnd('Payment account', d.accountId, () => pickAccount('from')),
      h('button', { class: 'icon-button pl-swap', type: 'button', 'aria-label': 'Swap accounts', title: 'Swap accounts', disabled: off, on: { click: () => set({ accountId: d.toAccountId, toAccountId: d.accountId }) } }, icon('swap')),
      transferEnd('Receive account', d.toAccountId, () => pickAccount('to')))
    : h('button', { class: 'pl-pick-category', type: 'button', disabled: off, on: { click: async () => {
      const picked = await categoryDialog(d.categoryId)
      if (picked !== undefined) set({ categoryId: picked })
    } } }, bubble(category?.icon ?? '＋', 48), h('span', { class: `pl-category-name${category ? '' : categoryGone ? ' danger-text' : ' muted'}`, text: category?.name ?? (categoryGone ? 'Deleted' : 'Category') }), icon('next', 'icon small muted'))
  const note = h('input', { class: 'field-input', type: 'text', value: d.note, placeholder: transfer ? 'Notes' : 'Add a note', 'aria-label': transfer ? 'Notes' : 'Note', maxlength: '200', 'data-focus': 'rule-note', disabled: off, on: { input: ev => { d.note = ev.target.value } } })
  const amount = h('input', { class: 'pl-amount-input', type: 'text', inputmode: 'decimal', value: d.amount, placeholder: '0', 'aria-label': 'Amount per repetition', autocomplete: 'off', maxlength: '24', 'data-focus': 'rule-amount', disabled: off, on: { input: ev => { d.amount = ev.target.value } } })

  const left = h('div', { class: 'panel pl-form' },
    segmented([[0, 'Income/Expenses'], [1, 'Transfer']], d.tab, tab => set({ tab }), { label: 'Kind', className: 'pl-tabs' }),
    top,
    note,
    h('label', { class: 'pl-amount' }, h('span', { class: 'pl-row-label', text: 'Amount per repetition' }),
      h('span', { class: 'pl-amount-line' }, w.symbol(d.currency) ? h('span', { class: 'pl-amount-symbol', text: w.symbol(d.currency) }) : null, amount)),
    h('div', { class: 'pl-list' },
      formRow({ label: 'Currency', value: currencyLabel(d.currency), onClick: async () => {
        const picked = await currencyDialog(d.currency)
        if (picked !== undefined) set({ currency: picked })
      }, attrs: { 'data-row': 'currency' } }),
      h('div', { class: 'pl-row', 'data-row': 'ledger' }, h('span', { class: 'pl-row-label', text: 'Ledger' }), ledgerPicker(d.ledgerId, ledgerId => set({ ledgerId }), { all: false, keep: existing?.ledgerId ?? null })),
      transfer ? null : formRow({ label: 'Accounts', value: d.accountId === null ? 'None' : accountName(w, d.accountId), valueClass: gone(d.accountId) ? 'danger-text' : '', onClick: () => pickAccount('account'), attrs: { 'data-row': 'account' } }),
      transfer ? null : h('div', { class: 'pl-row', 'data-row': 'budget' }, h('span', { class: 'pl-row-label', text: 'Included in budget' }), toggle(d.inBudget, on => set({ inBudget: on }), 'Included in budget')),
      formRow({ label: 'Tags', end: h('span', { class: 'pl-row-tags' }, tagChips(d.tagIds)), onClick: async () => {
        const picked = await tagDialog(d.tagIds)
        if (picked !== undefined) set({ tagIds: picked })
      }, attrs: { 'data-row': 'tags' } })))

  // Repeat: Every N Days, Weeks, Months or Years (RepeatDialog), then the weekday or day of the month.
  const count = wheelCount(rule)
  const unit = wheelUnit(rule)
  const every = h('input', { class: 'field-input pl-every', type: 'number', min: '1', max: String(MAX_EVERY), value: String(count), 'aria-label': 'Every', 'data-focus': 'rule-every', disabled: off, on: { change: ev => {
    const n = Math.min(Math.max(Math.trunc(Number(ev.target.value)) || 1, 1), MAX_EVERY)
    set(ofWheel(n, unit, d.start))
  } } })
  const timeValue = `${String(Math.floor(d.minute / 60)).padStart(2, '0')}:${String(d.minute % 60).padStart(2, '0')}`
  const times = h('input', { class: 'field-input pl-times', type: 'number', min: '0', max: String(MAX_TIMES), value: d.times === 0 ? '' : String(d.times), placeholder: 'Forever', 'aria-label': 'Repeat times', 'data-focus': 'rule-times', disabled: off, on: {
    input: ev => {
      const n = Math.trunc(Number(ev.target.value))
      if (ev.target.value !== '' && Number.isFinite(n)) d.times = Math.min(Math.max(n, 0), MAX_TIMES)
    },
    change: () => render()
  } })
  const right = h('div', { class: 'panel pl-form' },
    h('div', { class: 'pl-list' },
      formRow({ label: 'Start date', value: dateText(d.start, today()), onClick: async anchor => {
        const day = await datePicker(anchor, { day: d.start, firstDayOfWeek: w.settings.firstDayOfWeek, today: today() })
        if (day === null) return
        const changed = { start: day }
        if (d.kind === 'MONTHLY') changed.value = ymd(day).d
        if (d.kind === 'WEEKLY') changed.value = weekday(day)
        set(changed)
      }, attrs: { 'data-row': 'start' } }),
      h('div', { class: 'pl-row pl-repeat', 'data-row': 'repeat' }, h('span', { class: 'pl-row-label', text: 'Repeat' }),
        h('span', { class: 'pl-repeat-controls' }, h('span', { class: 'muted', text: 'Every' }), every,
          segmented(REPEAT_UNITS.map(u => [u, UNIT_LABELS[u]]), unit, u => set(ofWheel(count, u, d.start)), { label: 'Unit', className: 'pl-units' }))),
      d.kind === 'MONTHLY' ? numberGrid(Array.from({ length: 31 }, (_, i) => i + 1), d.value, String, v => set({ value: v }), 'Day of the month') : null,
      d.kind === 'WEEKLY' ? numberGrid([1, 2, 3, 4, 5, 6, 7], d.value, v => NARROW_WEEKDAYS[v - 1], v => set({ value: v }), 'Weekday') : null,
      h('div', { class: 'pl-row pl-summary', 'data-row': 'summary' }, h('span', { class: 'pl-row-label muted', text: longLabel(rule) })),
      h('label', { class: 'pl-row', 'data-row': 'time' }, h('span', { class: 'pl-row-label', text: 'Time' }),
        h('input', { class: 'field-input pl-time', type: 'time', value: timeValue, 'aria-label': 'Time', 'data-focus': 'rule-time', disabled: off, on: { change: ev => {
          const m = /^(\d{2}):(\d{2})/.exec(ev.target.value)
          if (m) set({ minute: Number(m[1]) * 60 + Number(m[2]) })
        } } })),
      h('div', { class: 'pl-row', 'data-row': 'times' }, h('span', { class: 'pl-row-label', text: 'Repeat times' }),
        h('span', { class: 'pl-times-controls' }, times,
          h('button', { class: `pill pl-forever${d.times === 0 ? ' on' : ''}`, type: 'button', 'aria-pressed': String(d.times === 0), disabled: off, text: 'Forever', on: { click: () => set({ times: d.times === 0 ? 12 : 0 }) } })))))

  return h('div', { class: 'pl-page pl-editor', 'data-editor': 'recurring' },
    pageHead({ title: existing ? 'Edit recurring item' : 'New recurring item', back }),
    h('div', { class: 'pl-cols' }, h('div', { class: 'pl-col' }, left), h('div', { class: 'pl-col' }, right)),
    editorFoot(back, () => saveRule(d, existing), d.saving))
}

/**
 * The past-dates question (pendingPast): resolves 'add' or 'link' as the owner answers, or null when
 * the sheet is closed, which saves nothing.
 */
function askPast(q) {
  return new Promise(resolve => {
    let answer = null
    const s = sheet({
      title: q.title,
      size: 'small',
      className: 'pl-past',
      body: h('p', { class: 'dialog-text', text: q.text }),
      actions: [
        q.dismiss ? { label: q.dismiss, run: () => { answer = 'link'; s.close() } } : { label: 'Cancel', run: () => s.close() },
        { label: q.confirm, primary: true, run: () => { answer = q.answer; s.close() } }
      ],
      onClose: () => resolve(answer)
    })
  })
}

async function saveRule(d, existing) {
  if (d.saving || S.readOnly) return
  const w = S.wallet
  const transfer = d.tab === 1
  const cents = d.amount.trim() ? parseAmount(w, d.amount, d.currency) ?? 0 : 0
  const gone = id => id !== null && !w.accountById.has(id)
  const goneSide = gone(d.accountId) ? (transfer ? 'from' : 'account') : transfer && gone(d.toAccountId) ? 'to' : null
  const problem = recurringProblem({ transfer, cents, categoryId: d.categoryId, accountId: d.accountId, toAccountId: d.toAccountId, accountGone: goneSide !== null })
  if (problem) {
    toast(problem)
    // An account deleted since: another is asked for at once.
    if (goneSide && cents > 0 && (transfer || d.categoryId !== null)) {
      const picked = await accountDialog({ title: SIDE_TITLES[goneSide], accounts: openAccounts(), none: goneSide === 'account' })
      if (picked !== undefined) {
        Object.assign(d, goneSide === 'to' ? { toAccountId: picked } : { accountId: picked })
        render()
      }
    }
    return
  }
  const rule = {
    ledgerId: d.ledgerId,
    type: transfer ? TRANSFER : w.categoryById.get(d.categoryId)?.type ?? (existing && existing.type !== TRANSFER ? existing.type : EXPENSE),
    categoryId: transfer ? null : d.categoryId,
    accountId: d.accountId,
    toAccountId: transfer ? d.toAccountId : null,
    amountCents: cents,
    currency: d.currency,
    note: d.note.trim(),
    startEpochDay: d.start,
    repeatKind: d.kind,
    repeatValue: d.value,
    minuteOfDay: d.minute,
    times: d.times,
    every: d.every,
    inBudget: d.inBudget,
    tagIds: tagText(d.tagIds)
  }
  const at = Date.now()
  const before = existing ? (S.copy.doc.recurring ?? []).find(r => r.id === existing.id) ?? null : null
  const past = pastDates(w, { ...rule, id: before?.id ?? null, generated: before?.generated ?? 0 }, before, nowAt(at))
  let answer = null
  if (past) {
    answer = await askPast(pastQuestion(past))
    if (!answer) return
  }
  d.saving = true
  render()
  const id = await write({ kind: 'recurring.save', ...(existing ? { id: existing.id } : {}), rule, answer, at }, { quiet: true })
  d.saving = false
  if (id === null) return render()
  uiOf('recurring').draft = null
  toast(existing ? 'Saved' : 'Recurring item added')
  go(existing ? `#/recurring/${existing.id}` : '#/recurring')
}

// ---- routes and keys ----------------------------------------------------------------------------

function recurringView(args) {
  if (args[0] === 'new') return editView(null)
  const id = Number(args[0])
  if (args[0] !== undefined && Number.isSafeInteger(id)) return args[1] === 'edit' ? editView(id) : ruleView(id)
  return listView()
}

pageKeys('recurring', (ev, args) => {
  if (args[0] === 'new' || args[1] === 'edit') {
    const d = uiOf('recurring').draft
    if (!isSave(ev) || !d) return false
    // A number typed but not yet taken (Every, Repeat times) counts.
    document.activeElement?.dispatchEvent(new Event('change', { bubbles: true }))
    saveRule(d, args[0] === 'new' ? null : S.wallet.ruleById.get(Number(args[0])) ?? null)
    return true
  }
  if (S.readOnly) return false
  if (isNew(ev)) {
    go('#/recurring/new')
    return true
  }
  if (args[0] && S.wallet.ruleById.has(Number(args[0])) && isLetter(ev, 'e')) {
    go(`#/recurring/${args[0]}/edit`)
    return true
  }
  return false
})

export const routes = {
  recurring: { nav: 'mine', title: 'Recurring Transactions', view: recurringView }
}
