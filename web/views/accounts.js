// Accounts (ui/Accounts.kt): Net Assets, Assets and Debts with the eye, Net Assets over time, the
// accounts grouped as on the phone and dragged into another order, and the people after them, each
// opening their page (views/people.js); an account's page with its bills and balance corrections and
// its menu (Edit, Archive, Balance Correction, Delete); a correction's Details; and Create account,
// with its type picker, and Edit account.

import { colourGrid, confirmDialog, emptyNote, iconDialog, listRow, pageHead, promptDialog, sheet, toggle } from '../components.js'
import { accountColours, amountIn, compact, labelEvery, picksLook, presetGroups, scaleSpan } from '../lib/manage.js'
import { centsText, convert } from '../lib/money.js'
import { netWorth } from '../lib/networth.js'
import { browserOffset, localMinutes, monthLabel, MONTH_NAMES, monthNumber, shortDay, timeText, ymd } from '../lib/periods.js'
import { TAG_COLORS } from '../lib/seed.js'
import { billDay, CREDIT, PERSON, SAVINGS } from '../lib/wallet.js'
import { accountBubble, adjustmentDay, adjustmentRow, billRow, dayHead } from '../rows.js'
import { go, hidden, render, S, setLocal, shown, today, uiOf, write } from '../state.js'
import { h, icon, toast } from '../ui.js'
import { chooseCurrency, entered, focusSoon, isNew, moreButton, pageKeys, saveOrder, sortable, svg, withMenu } from './manage-kit.js'
import { addPerson, owedFigure, personMenu } from './people.js'

const ui = () => uiOf('accounts', () => ({ netPick: null }))

function setHide(on) {
  setLocal('hideAmounts', on)
  render()
}

// ---- the list ---------------------------------------------------------------------------------

function accountsView() {
  const w = S.wallet
  const sum = w.netAssets()
  const hide = hidden()
  const t = today()
  // Month by month, as the figure above counts; hidden with the amounts, since the line gives them away.
  const points = hide ? [] : netWorth(w, t)
  const page = h('div', { class: 'accounts' },
    h('div', { class: 'topbar' },
      h('button', { class: 'icon-button', type: 'button', 'aria-label': hide ? 'Show amounts' : 'Hide amounts', title: hide ? 'Show amounts' : 'Hide amounts', on: { click: () => setHide(!hide) } }, icon(hide ? 'eyeoff' : 'eye')),
      h('h1', { class: 'title', text: 'Accounts' }),
      h('span', { class: 'topbar-gap' }),
      S.readOnly ? null : h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Add person', title: 'Add person', 'data-focus': 'add-person', on: { click: addPerson } }, icon('person')),
      S.readOnly ? null : h('a', { class: 'icon-button', href: '#/accounts/new', 'aria-label': 'New account', title: 'New account (N)' }, icon('plus'))),
    h('div', { class: `accounts-top${points.length >= 2 ? '' : ' alone'}` },
      h('div', { class: 'panel ticket' },
        h('div', { class: 'muted', text: hide ? 'Prosperous' : 'Net Assets' }),
        h('div', { class: 'ticket-value', text: shown(w.money(sum.net)) }),
        h('div', { class: 'ticket-pair' },
          h('div', {}, h('div', { class: 'muted', text: 'Assets' }), h('div', { class: 'ticket-sub', text: shown(w.money(sum.assets)) })),
          h('div', {}, h('div', { class: 'muted', text: 'Debts' }), h('div', { class: 'ticket-sub', text: shown(w.money(sum.debts)) })))),
      points.length >= 2 ? netCard(points, t) : null),
    w.accounts.length || w.people.length ? w.accountGroups().map(([title, list]) => accountGroup(title, list)) : emptyNote('No accounts yet'))
  return pageKeys(page, (ev, typing) => {
    if (!isNew(ev, typing) || S.readOnly) return false
    go('#/accounts/new')
    return true
  })
}

function accountGroup(title, list) {
  const w = S.wallet
  const total = title === 'Archived' ? null : list.reduce((s, a) => s + w.balanceInBase(a), 0)
  const grid = h('div', { class: 'account-grid' }, list.map(a => (a.kind === PERSON ? personRow(a) : accountRow(a))))
  // People keep the order they were added in; your accounts are dragged into theirs.
  if (title !== 'People') sortable(grid, { items: '.account-row:not(.person-row)', onMove: ids => saveOrder('account.reorder', ids) })
  return h('section', { class: 'group', 'data-group': title },
    h('div', { class: 'group-head' }, h('h2', { class: 'section-title', text: title }), total !== null ? h('span', { class: 'group-total', text: shown(w.money(total)) }) : null),
    grid)
}

function accountRow(a) {
  const w = S.wallet
  return withMenu(h('a', {
    class: 'panel account-row',
    href: `#/accounts/${a.id}`,
    draggable: 'false',
    'data-account': String(a.id),
    'data-id': String(a.id),
    'data-focus': `account-${a.id}`
  },
  accountBubble(a, 44),
  h('span', { class: 'account-text' }, h('span', { class: 'account-name', text: a.name.trim() })),
  h('span', { class: 'account-values' },
    h('span', { class: 'account-balance', text: shown(w.money(w.balance(a), a.currency)) }),
    a.currency !== w.base ? h('span', { class: 'muted small', text: shown(w.money(w.balanceInBase(a))) }) : null)), () => accountMenu(a))
}

/** A person's row: what they owe you or you owe them, and which way. */
function personRow(p) {
  const owed = owedFigure(p)
  return withMenu(h('a', {
    class: 'panel account-row person-row',
    href: `#/people/${p.id}`,
    draggable: 'false',
    'data-person': String(p.id),
    'data-focus': `person-${p.id}`
  },
  accountBubble(p, 44),
  h('span', { class: 'account-text' }, h('span', { class: 'account-name', text: p.name.trim() })),
  h('span', { class: 'account-values' },
    owed.cents !== 0 ? h('span', { class: `account-balance ${owed.tone}`, text: owed.amount }) : null,
    h('span', { class: 'muted small', text: owed.label }))), () => personMenu(p))
}

/** An account's menu, on its row and its page. */
function accountMenu(a, { onPage = false } = {}) {
  return [
    onPage ? null : { label: 'Open', icon: 'next', run: () => go(`#/accounts/${a.id}`) },
    { label: 'Edit', icon: 'edit', run: () => go(`#/accounts/${a.id}/edit`) },
    { label: a.archived ? 'Unarchive' : 'Archive', icon: 'archive', run: () => write({ kind: 'account.archive', id: a.id, archived: !a.archived }) },
    { label: 'Balance Correction', icon: 'swap', run: () => correct(a) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteAccount(a) }
  ].filter((x, i) => x !== null || i > 0)
}

/** Balance Correction: the real balance, kept as a correction when it differs. */
async function correct(a) {
  const w = S.wallet
  const current = w.balance(a)
  const text = await promptDialog({
    title: 'Balance Correction',
    value: centsText(current),
    placeholder: 'Real balance',
    confirm: 'OK',
    inputmode: 'decimal',
    maxlength: 30,
    check: t => (!t || amountIn(t, a.currency, w.format) === null ? 'Please enter an amount' : null)
  })
  if (text === null) return
  const wanted = amountIn(text, a.currency, S.wallet.format)
  if (wanted !== S.wallet.balance(a)) await write({ kind: 'adjustment.add', accountId: a.id, wanted, at: Date.now() })
}

async function deleteAccount(a) {
  const ok = await confirmDialog({ title: `Delete ${a.name.trim()}?`, text: 'Its bills stay, but they will no longer be linked to an account. This cannot be undone.' })
  if (!ok) return
  if ((await write({ kind: 'account.delete', id: a.id }, { quiet: true })) === null) return
  toast('Account deleted')
  go('#/accounts')
}

// ---- Net Assets over time (ui/Charts.kt's NetWorthCard) ----------------------------------------

const GUTTER = 42
const SIDE = 12
const HEIGHT = 168

function netCard(points, t) {
  const w = S.wallet
  const u = ui()
  let at = points.findIndex(p => p.ym === u.netPick)
  if (at < 0) at = points.length - 1
  const label = ym => monthLabel(ym, t)
  const aside = h('span', { class: 'muted' })
  const figures = h('div', { class: 'net-figures' })
  const plot = h('div', { class: 'net-plot', tabindex: '0', role: 'slider', 'aria-label': 'Net Assets by month', 'aria-valuemin': '0', 'aria-valuemax': String(points.length - 1) })
  let width = 0
  let drawn = -1
  const pick = i => {
    const next = Math.max(0, Math.min(points.length - 1, i))
    if (next === drawn) return
    at = drawn = next
    u.netPick = points[at].ym
    aside.textContent = label(points[at].ym)
    plot.setAttribute('aria-valuenow', String(at))
    plot.setAttribute('aria-valuetext', `${label(points[at].ym)}: ${w.money(points[at].cents)}`)
    figures.replaceChildren(
      h('div', { class: 'net-figure' }, h('div', { class: 'net-value', text: w.money(points[at].cents) }),
        h('div', { class: 'net-label' }, h('span', { class: 'net-mark' }), h('span', { class: 'muted', text: label(points[at].ym) }))),
      at > 0 ? h('div', { class: 'net-figure' }, h('div', { class: 'net-value', text: w.signed(points[at].cents - points[at - 1].cents, w.base) }),
        h('div', { class: 'net-label muted', text: `vs ${label(points[at - 1].ym)}` })) : null)
    if (width) plot.replaceChildren(netChart(points, at, width))
  }
  const indexAt = x => {
    const r = plot.getBoundingClientRect()
    return Math.round(((x - r.left - GUTTER) / (r.width - SIDE - GUTTER)) * (points.length - 1))
  }
  plot.addEventListener('pointermove', ev => pick(indexAt(ev.clientX)))
  plot.addEventListener('pointerdown', ev => pick(indexAt(ev.clientX)))
  plot.addEventListener('keydown', ev => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: points.length - 1 }[ev.key]
    if (to === undefined || ev.altKey || ev.ctrlKey || ev.metaKey) return
    ev.preventDefault()
    pick(to)
  })
  new ResizeObserver(entries => {
    const next = Math.round(entries[0].contentRect.width)
    if (next && next !== width) {
      width = next
      plot.replaceChildren(netChart(points, at, width))
    }
  }).observe(plot)
  pick(at)
  return h('section', { class: 'panel net-card', 'aria-label': 'Net Assets over time' },
    h('div', { class: 'net-head' }, h('span', { class: 'net-title', text: 'Net Assets' }), aside), figures, plot)
}

/** The line (NetWorthChart): the scale's levels, the months, and the month picked marked. */
function netChart(points, at, width) {
  const values = points.map(p => p.cents)
  const [lo, hi, step] = scaleSpan(Math.min(...values), Math.max(...values))
  const left = GUTTER
  const right = width - SIDE
  const top = 8
  const bottom = HEIGHT - 24
  const y = c => bottom - (bottom - top) * ((c - lo) / (hi - lo))
  const x = i => left + ((right - left) * i) / (values.length - 1)
  const parts = []
  for (let level = lo; level <= hi; level += step) {
    parts.push(svg('line', { x1: left, x2: right, y1: y(level), y2: y(level), class: level === 0 ? 'net-zero' : 'net-grid' }))
    const label = svg('text', { x: left - 7, y: y(level) + 3.5, class: 'net-scale' })
    label.textContent = compact(level)
    parts.push(label)
  }
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  parts.push(svg('path', { d: `${line} L${x(values.length - 1).toFixed(1)} ${bottom} L${x(0).toFixed(1)} ${bottom} Z`, class: 'net-area' }))
  parts.push(svg('path', { d: line, class: 'net-line' }))
  parts.push(svg('line', { x1: x(at), x2: x(at), y1: top, y2: bottom, class: 'net-cursor' }))
  parts.push(svg('circle', { cx: x(at), cy: y(values[at]), r: 6, class: 'net-dot-ring' }))
  parts.push(svg('circle', { cx: x(at), cy: y(values[at]), r: 4, class: 'net-dot' }))
  const every = labelEvery(values.length, right - left)
  points.forEach((p, i) => {
    if ((values.length - 1 - i) % every !== 0) return
    const name = svg('text', { x: x(i), y: HEIGHT - 6, class: `net-month${i === at ? ' on' : ''}` })
    name.textContent = MONTH_NAMES[monthNumber(p.ym) - 1].slice(0, 3)
    parts.push(name)
  })
  return svg('svg', { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, class: 'net-svg', 'aria-hidden': 'true' }, parts)
}

// ---- an account's page ------------------------------------------------------------------------

function accountView(id) {
  const w = S.wallet
  const account = w.accountById.get(id)
  if (!account) return h('div', { class: 'account' }, pageHead({ title: 'Account', back: '#/accounts' }), emptyNote('This account no longer exists'))
  const days = new Map()
  const on = day => {
    if (!days.has(day)) days.set(day, { bills: [], adjustments: [] })
    return days.get(day)
  }
  for (const b of w.bills) if (b.accountId === id || b.toAccountId === id) on(billDay(b)).bills.push(b)
  for (const a of w.adjustmentsOf(id)) on(adjustmentDay(a)).adjustments.push(a)
  const saved = w.depositsInto(account)
  const paid = w.depositsOutOf(account)
  const card = withMenu(h('div', { class: 'panel account-card', tabindex: '-1' },
    h('div', { class: 'account-ticket' }, accountBubble(account, 56),
      h('div', { class: 'account-head-text' },
        h('div', { class: 'account-title', text: account.name.trim() }),
        h('div', { class: 'info-chips' },
          account.includeInTotal ? h('span', { class: 'info-chip', text: 'Included in total assets' }) : null,
          account.archived ? h('span', { class: 'info-chip', text: 'Archived' }) : null),
        account.note ? h('div', { class: 'muted account-note', text: account.note }) : null)),
    h('div', { class: 'list' },
      listRow({ title: 'Current balance', value: shown(w.money(w.balance(account), account.currency)), className: 'balance-row' }),
      account.currency !== w.base ? listRow({ title: `In ${w.base}`, value: shown(w.money(w.balanceInBase(account))) }) : null,
      saved !== 0 ? listRow({ title: 'From savings plans', value: shown(w.money(saved, account.currency)) }) : null,
      paid !== 0 ? listRow({ title: 'To savings plans', value: shown(w.money(-paid, account.currency)) }) : null)), () => accountMenu(account, { onPage: true }))
  const history = days.size
    ? [...days].sort((a, b) => b[0] - a[0]).map(([day, d]) => dayCard(day, d, account))
    : [emptyNote('No bills on this account')]
  const page = h('div', { class: 'account' },
    pageHead({
      title: account.name.trim(),
      back: '#/accounts',
      actions: S.readOnly ? [] : [
        h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Balance Correction', title: 'Balance Correction', on: { click: () => correct(account) } }, icon('swap')),
        h('a', { class: 'icon-button', href: `#/accounts/${id}/edit`, 'aria-label': 'Edit', title: 'Edit (E)' }, icon('edit')),
        moreButton(() => accountMenu(account, { onPage: true }))
      ]
    }),
    h('div', { class: 'split' }, h('aside', { class: 'split-side' }, card), h('div', { class: 'split-main account-history' }, history)))
  return pageKeys(page, (ev, typing) => {
    if (typing || ev.ctrlKey || ev.metaKey || ev.altKey || S.readOnly || (ev.key !== 'e' && ev.key !== 'E')) return false
    go(`#/accounts/${id}/edit`)
    return true
  })
}

/** A day of the account's history: its bills and corrections by time, a correction opening its Details. */
function dayCard(day, d, account) {
  const list = [...d.bills.map(b => ({ at: b.atMillis, id: b.id, row: billRow(b, { account }) })),
    ...d.adjustments.map(a => ({ at: a.atMillis, id: a.id, row: adjustmentRow(a, { onClick: adjustmentSheet }) }))]
  list.sort((x, y) => y.at - x.at || y.id - x.id)
  return h('section', { class: 'day', 'data-day': String(day) }, dayHead(day, d.bills), h('div', { class: 'panel rows' }, list.map(r => r.row)))
}

/** A correction's Details (AdjustmentScreen): what the balance was and became, when, and Delete. */
function adjustmentSheet(adj) {
  const w = S.wallet
  const account = w.accountById.get(adj.accountId)
  const currency = account?.currency ?? w.base
  const diff = adj.afterCents - adj.beforeCents
  const s = sheet({
    title: 'Details',
    size: 'small',
    className: 'adjust-sheet',
    body: [
      h('div', { class: 'panel adjust-head' }, account ? accountBubble(account, 50) : null,
        h('span', { class: 'adjust-name', text: account?.name?.trim() ?? 'No account' }),
        h('span', { class: `adjust-diff ${diff < 0 ? 'expense' : 'income'}`, text: shown(w.signed(diff, currency)) })),
      h('div', { class: 'panel list' },
        listRow({ title: 'Before adjust', value: shown(w.money(adj.beforeCents, currency)) }),
        listRow({ title: 'After adjust', value: shown(w.money(adj.afterCents, currency)) }),
        listRow({ title: 'Date', value: momentText(adj) }))
    ],
    actions: S.readOnly ? [] : [{
      label: 'Delete',
      danger: true,
      run: async () => {
        const ok = await confirmDialog({ title: 'Delete this correction?', text: 'The balance goes back to what it was without it.' })
        if (!ok) return
        s.close()
        await write({ kind: 'adjustment.delete', id: adj.id })
      }
    }]
  })
}

function momentText(adj) {
  const day = adjustmentDay(adj)
  const minutes = localMinutes(adj.atMillis, adj.offsetSeconds ?? browserOffset(adj.atMillis))
  const year = ymd(day).y
  return `${shortDay(day)}${year !== ymd(today()).y ? `, ${year}` : ''} ${timeText(minutes)}`
}

// ---- Create account and Edit account (AccountEditScreen) --------------------------------------

const editUi = () => uiOf('accountEdit', () => ({}))

function startEdit(key, existing) {
  const w = S.wallet
  const u = editUi()
  if (u.key === key && !entered(key)) return u
  const shownBalance = existing ? centsText(w.balance(existing)) : ''
  Object.assign(u, {
    key,
    choosing: !existing,
    preset: null,
    name: existing?.name?.trim() ?? '',
    icon: existing?.icon ?? '💳',
    color: existing?.color ?? 0xff3a3a3f,
    baseColor: existing?.color ?? 0xff3a3a3f,
    kind: existing?.kind ?? SAVINGS,
    currency: existing?.currency ?? w.base,
    balance: shownBalance,
    shownBalance,
    note: existing?.note ?? '',
    included: existing?.includeInTotal ?? true,
    busy: false
  })
  if (existing) focusSoon('[data-focus="account-name"]')
  return u
}

function editView(id) {
  const w = S.wallet
  const existing = id === null ? null : w.accountById.get(id)
  if (id !== null && !existing) return h('div', { class: 'account-edit' }, pageHead({ title: 'Edit account', back: '#/accounts' }), emptyNote('This account no longer exists'))
  if (S.readOnly) return h('div', { class: 'account-edit' }, pageHead({ title: existing ? 'Edit account' : 'Add account', back: '#/accounts' }), emptyNote('Read only'))
  const u = startEdit(id === null ? 'accounts/new' : `accounts/${id}/edit`, existing)
  return u.choosing ? typePicker(u) : accountForm(u, existing)
}

/** Create account's first step: the types, Savings and Credit. */
function typePicker(u) {
  const choose = preset => {
    Object.assign(u, { choosing: false, preset, icon: preset.icon, color: preset.color, baseColor: preset.color, kind: preset.kind, name: preset.custom ? '' : preset.name })
    render()
    document.querySelector('[data-focus="account-name"]')?.focus()
  }
  const page = h('div', { class: 'account-edit' },
    pageHead({ title: 'Add account', back: '#/accounts' }),
    h('div', { class: 'type-groups' }, presetGroups().map(([title, list]) => h('section', { class: 'type-group' },
      h('h2', { class: 'section-title', text: title }),
      h('div', { class: 'panel list type-list' }, list.map((p, i) => h('button', {
        class: 'list-row type-row',
        type: 'button',
        'data-preset': `${p.kind}-${i}`,
        'data-focus': `preset-${p.kind}-${i}`,
        on: { click: () => choose(p) }
      }, accountBubble({ name: p.name, icon: p.icon, color: p.color }, 42), h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: p.name })), icon('next', 'icon small muted'))))))))
  return pageKeys(page, (ev, typing) => {
    if (ev.key !== 'Escape' || typing) return false
    go('#/accounts')
    return true
  })
}

/** Create account's second step, and Edit account. */
function accountForm(u, existing) {
  const w = S.wallet
  const canLook = !!existing || picksLook(u.preset)
  const back = existing ? `#/accounts/${existing.id}` : '#/accounts'
  const leave = () => {
    if (existing) return go(back)
    u.choosing = true
    render()
  }
  const save = async () => {
    if (u.busy) return
    const name = u.name.trim()
    if (!name) {
      toast('Please enter a name')
      document.querySelector('[data-focus="account-name"]')?.focus()
      return
    }
    const wanted = amountIn(u.balance, u.currency, w.format)
    if (wanted === null) {
      toast('Please enter an amount')
      document.querySelector('[data-focus="account-balance"]')?.focus()
      return
    }
    u.busy = true
    const done = await write({
      kind: 'account.save',
      id: existing?.id ?? null,
      name,
      accountKind: u.kind,
      icon: u.icon,
      color: u.color,
      currency: u.currency,
      note: u.note,
      includeInTotal: u.included,
      balance: wanted,
      corrected: u.balance.trim() !== u.shownBalance,
      at: Date.now()
    }, { quiet: true })
    u.busy = false
    if (done === null) return
    u.key = null
    go(back)
  }
  const field = (label, control) => h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), control)
  const bubbleButton = h('button', {
    class: 'look-button',
    type: 'button',
    'aria-label': 'Icon',
    title: canLook ? 'Icon' : null,
    disabled: !canLook,
    on: { click: async () => { const picked = await iconDialog({ selected: u.icon }); if (picked) { u.icon = picked; render() } } }
  })
  const previewBox = h('div', { class: 'preview-row' })
  const preview = () => {
    const cents = amountIn(u.balance, u.currency, w.format) ?? 0
    const look = { name: u.name, icon: u.icon, color: u.color }
    bubbleButton.replaceChildren(accountBubble(look, 56))
    previewBox.replaceChildren(h('div', { class: 'panel account-row' }, accountBubble(look, 44),
      h('span', { class: 'account-text' }, h('span', { class: `account-name${u.name.trim() ? '' : ' muted'}`, text: u.name.trim() || 'Account name' })),
      h('span', { class: 'account-values' }, h('span', { class: 'account-balance', text: w.money(cents, u.currency) }),
        u.currency !== w.base ? h('span', { class: 'muted small', text: w.money(convert(cents, w.rate(u.currency))) }) : null)))
  }
  preview()
  const name = h('input', { class: 'field-input', type: 'text', value: u.name, placeholder: 'Account name', 'aria-label': 'Account name', maxlength: '60', 'data-focus': 'account-name', on: { input: ev => { u.name = ev.target.value; preview() } } })
  const balance = h('input', { class: 'field-input amount-input', type: 'text', inputmode: 'decimal', value: u.balance, placeholder: '0', 'aria-label': 'Current balance', maxlength: '30', 'data-focus': 'account-balance', on: { input: ev => { u.balance = ev.target.value; preview() } } })
  const note = h('textarea', { class: 'field-input', rows: '3', placeholder: 'Notes', 'aria-label': 'Notes', maxlength: '200', 'data-focus': 'account-note', on: { input: ev => { u.note = ev.target.value } } })
  note.value = u.note
  const page = h('div', { class: 'account-edit' },
    h('div', { class: 'topbar page-head' },
      existing ? h('a', { class: 'icon-button', href: back, 'aria-label': 'Back', title: 'Back' }, icon('back'))
        : h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Back', title: 'Back', on: { click: leave } }, icon('back')),
      h('h1', { class: 'title', text: existing ? 'Edit account' : 'Add account' })),
    h('div', { class: 'split form-split' },
      h('div', { class: 'split-main' },
        h('div', { class: 'panel account-form' },
          h('div', { class: 'form-identity' }, bubbleButton, field('Account name', name)),
          canLook ? colourGrid(accountColours(u.baseColor, TAG_COLORS), u.color, c => { u.color = c; render() }, { label: 'Colour' }) : null,
          field('Current balance', balance),
          h('div', { class: 'list form-list' },
            listRow({ title: 'Currency', value: u.currency, attrs: { 'data-focus': 'account-currency' }, onClick: async () => { const c = await chooseCurrency(w.currencyChoices(), u.currency); if (c && c !== u.currency) { u.currency = c; render() } } }),
            listRow({ title: 'Included in total assets', end: toggle(u.included, on => { u.included = on; render() }, 'Included in total assets') })),
          field('Notes', note),
          h('div', { class: 'form-actions' },
            h('button', { class: 'text-button', type: 'button', text: 'Cancel', on: { click: () => go(back) } }),
            h('button', { class: 'solid', type: 'button', text: 'Save', 'data-save': '', on: { click: save } })))),
      h('aside', { class: 'split-side form-preview' },
        h('h2', { class: 'section-title', text: u.kind === CREDIT ? 'Credit Account' : 'Savings Account' }),
        previewBox)))
  return pageKeys(page, (ev, typing) => {
    if (ev.key === 'Escape' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      leave()
      return true
    }
    if (ev.key === 'Enter' && !ev.shiftKey && ((typing && ev.target.tagName !== 'TEXTAREA') || ev.target?.matches?.('[role=radio]'))) {
      save()
      return true
    }
    return false
  })
}

export const routes = {
  accounts: {
    nav: 'accounts',
    title: 'Accounts',
    view: args => {
      if (args[0] === 'new') return editView(null)
      if (args[0] && args[1] === 'edit') return editView(Number(args[0]))
      return args[0] ? accountView(Number(args[0])) : accountsView()
    }
  }
}
