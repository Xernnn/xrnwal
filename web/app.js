// The laptop page: the wallet the phone syncs, read from the home server and changed a bill at a
// time. The figures come from lib/wallet.js, worked out as the phone works them; the writes go
// through lib/api.js's commit, which never writes over a newer copy.

import { commit, LockedOut, makeApi, photoName, problemText, ReadOnly, SignedOut } from './lib/api.js'
import { amountOf, changes, EditProblem, feeCents, formOf, PROBLEMS, readOnlyReason } from './lib/doc.js'
import { backspace, centsText, convert, display, evaluate, flag, hasPendingSum, keypadText, parseMoney, percent, press, sumCents, wholeUnits } from './lib/money.js'
import { browserOffset, dayHeader, isoDay, localDay, localMinutes, monthLabel, monthOf, parseIsoDay, parseMonth, shortDay, timeText, today as todayHere } from './lib/periods.js'
import { ALL_LEDGERS, argb, billCount, billDay, billMinutes, budgetFace, EXPENSE, INCOME, TRANSFER, totals, Wallet } from './lib/wallet.js'
import { bubble, donut, glyph, h, icon, ring, toast } from './ui.js'

const VERSION = '0.1.0'
const ACCENTS = ['#FFD633', '#4F9DFF', '#4CD08A', '#FF7EB6', '#FF9F45']
const LEDGER_COVERS = ['📒', '⛄', '🌿', '🌸', '🌊', '🌙']
const RANK_DARK = ['#3987E5', '#D95926', '#199E70', '#C98500', '#D55181', '#0CA30C', '#9085E9', '#E66767']
const RANK_LIGHT = ['#2A78D6', '#EB6834', '#1BAF7A', '#EDA100', '#E87BA4', '#008300', '#6250D6', '#E34948']
const HIDE = 'xrnwal.hideAmounts'

const api = makeApi()
const root = document.getElementById('app')

const S = {
  copy: null, // {doc, text, version, tag} as last read or written
  wallet: null,
  readOnly: null,
  homeMonth: null,
  homeLedger: null, // null: the one the phone last showed
  search: '',
  lead: 0,
  reportMonth: null,
  reportLedger: ALL_LEDGERS,
  topLevel: true,
  expanded: { [EXPENSE]: false, [INCOME]: false },
  budgetMonth: null,
  hide: readHide(),
  saving: 0,
  editor: null,
  photos: new Map() // photo name -> blob: address
}

function readHide() {
  try {
    return localStorage.getItem(HIDE) === 'true'
  } catch {
    return false
  }
}

const today = () => todayHere()
const dark = () => matchMedia('(prefers-color-scheme: dark)').matches

// ---- start, sign-in ---------------------------------------------------------------------------

async function start() {
  let copy
  try {
    copy = await api.state()
  } catch (e) {
    if (e instanceof SignedOut) return signInView()
    if (e instanceof LockedOut) return gate('Too many wrong passwords')
    return gate("Can't reach the server", true)
  }
  setCopy(copy)
  if (!S.wallet) return gate('Nothing synced yet', true, true)
  const month = monthOf(today(), S.wallet.rules)
  S.homeMonth ??= month
  S.reportMonth ??= month
  S.budgetMonth ??= month
  render()
}

function setCopy(copy) {
  S.copy = copy
  S.wallet = copy.doc ? new Wallet(copy.doc) : null
  S.readOnly = copy.doc ? readOnlyReason(copy.doc, copy.text) : 'empty'
  if (S.wallet) theme(S.wallet.settings)
}

function theme(settings) {
  const style = document.documentElement.style
  style.setProperty('--accent', ACCENTS[settings.accent] ?? ACCENTS[0])
  style.setProperty('--expense', argb(settings.expenseColor))
  style.setProperty('--income', argb(settings.incomeColor))
  style.setProperty('--expense-arrow', argb(settings.expenseArrowColor))
  style.setProperty('--income-arrow', argb(settings.incomeArrowColor))
}

const tile = size => h('img', { class: 'tile', src: '/xrnwal/icon.svg', width: size, height: size, alt: 'xrnwal' })

function gate(text, retry = false, signOut = false) {
  root.dataset.view = 'gate'
  root.replaceChildren(h('div', { class: 'gate' }, h('div', { class: 'gate-box' }, tile(72), h('div', { class: 'line', text }),
    retry ? h('button', { class: 'solid', type: 'button', text: 'Try again', on: { click: start } }) : null,
    signOut ? h('button', { class: 'text-button', type: 'button', text: 'Sign out', on: { click: signOutNow } }) : null)))
}

function signInView() {
  root.dataset.view = 'signin'
  const name = h('input', { name: 'username', autocomplete: 'username', placeholder: 'Name', 'aria-label': 'Name', required: true })
  const pass = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', placeholder: 'Password', 'aria-label': 'Password', required: true })
  const message = h('div', { class: 'message', role: 'alert' })
  const button = h('button', { class: 'solid', type: 'submit', text: 'Sign in' })
  const form = h('form', { class: 'signin', on: { submit: async e => {
    e.preventDefault()
    button.disabled = true
    message.textContent = ''
    try {
      await api.signIn(name.value.trim(), pass.value)
      pass.value = ''
      return start()
    } catch (err) {
      message.textContent = err instanceof SignedOut ? 'Wrong name or password' : err instanceof LockedOut ? 'Too many wrong passwords' : "Can't reach the server"
    }
    button.disabled = false
  } } }, tile(72), name, pass, button, message)
  root.replaceChildren(h('div', { class: 'gate' }, form))
  name.focus()
}

async function signOutNow() {
  closeEditor()
  await api.signOut()
  S.copy = null
  S.wallet = null
  signInView()
}

// ---- the frame --------------------------------------------------------------------------------

function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/')
  if (parts[0] === 'accounts' && parts[1]) return { view: 'account', id: Number(parts[1]) }
  if (['accounts', 'reports', 'budget'].includes(parts[0])) return { view: parts[0] }
  return { view: 'home' }
}

const READ_ONLY = {
  newer: 'Read only: made by a newer app',
  numbers: 'Read only: numbers too large for this page',
  settings: "Read only: settings this page can't read"
}

function render() {
  if (!S.wallet) return
  const r = route()
  const nav = (name, label, hash, active) => h('a', { class: `nav-item${active ? ' on' : ''}`, href: hash, 'aria-label': label, title: label }, icon(name), h('span', { class: 'nav-label', text: label }))
  const side = h('nav', { class: 'side' },
    h('div', { class: 'side-tile' }, tile(40)),
    nav('home', 'Home', '#/', r.view === 'home'),
    nav('accounts', 'Accounts', '#/accounts', r.view === 'accounts' || r.view === 'account'),
    nav('reports', 'Reports', '#/reports', r.view === 'reports'),
    nav('budget', 'Budget', '#/budget', r.view === 'budget'),
    h('button', { class: 'add-bill', type: 'button', 'aria-label': 'Add bill', title: 'Add bill (N)', disabled: !!S.readOnly, on: { click: () => openEditor() } }, icon('plus')),
    h('div', { class: 'side-foot' },
      h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Sign out', title: 'Sign out', on: { click: signOutNow } }, icon('signout')),
      h('div', { class: 'credit', text: 'Font: MiSans by Xiaomi' }),
      h('div', { class: 'credit', text: VERSION })))
  let page
  if (r.view === 'accounts') page = accountsView()
  else if (r.view === 'account') page = accountView(r.id)
  else if (r.view === 'reports') page = reportsView()
  else if (r.view === 'budget') page = budgetView()
  else page = homeView()
  const banner = S.readOnly ? h('div', { class: 'banner', role: 'status', text: READ_ONLY[S.readOnly] ?? 'Read only' }) : null
  const main = document.querySelector('.main')
  const scroll = main?.scrollTop ?? 0
  const sameView = root.dataset.view === r.view + (r.id ?? '')
  const searching = document.activeElement?.classList?.contains('search-input')
  root.dataset.view = r.view + (r.id ?? '')
  root.replaceChildren(h('div', { class: 'shell' }, side, h('main', { class: 'main' }, banner, page)))
  if (sameView) document.querySelector('.main').scrollTop = scroll
  if (searching) document.querySelector('.search-input')?.focus()
}

function monthSwitcher(ym, onChange, label = 'Month') {
  return h('div', { class: 'switcher', role: 'group', 'aria-label': label },
    h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Previous month', on: { click: () => onChange(ym - 1) } }, icon('prev')),
    h('span', { class: 'switcher-label', text: monthLabel(ym, today()) }),
    h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Next month', on: { click: () => onChange(ym + 1) } }, icon('next')))
}

const arrows = settings => ({ expense: settings.arrowsReversed ? '↓' : '↑', income: settings.arrowsReversed ? '↑' : '↓' })

function ledgerPicker(selected, onPick) {
  const w = S.wallet
  return h('label', { class: 'ledger-pick', title: 'Ledger' },
    glyph(ledgerCover(w.ledgerById.get(selected)), 24),
    h('select', { 'aria-label': 'Ledger', on: { change: e => onPick(Number(e.target.value)) } },
      h('option', { value: String(ALL_LEDGERS), text: 'All ledgers', selected: selected === ALL_LEDGERS }),
      w.ledgers.map(l => h('option', { value: String(l.id), text: l.name, selected: l.id === selected }))))
}

const ledgerCover = ledger => (ledger ? LEDGER_COVERS[ledger.cover] ?? LEDGER_COVERS[0] : '📚')

// ---- Home -------------------------------------------------------------------------------------

function shownLedger() {
  const w = S.wallet
  if (S.homeLedger !== null && (S.homeLedger === ALL_LEDGERS || w.ledgerById.has(S.homeLedger))) return S.homeLedger
  return w.homeLedger()
}

function homeView() {
  const w = S.wallet
  const t = today()
  const ledgerId = shownLedger()
  const page = w.home(S.homeMonth, ledgerId, t)
  const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Search', 'aria-label': 'Search', value: S.search, on: { input: e => {
    S.search = e.target.value
    document.querySelector('.home-list')?.replaceChildren(...homeList(page, t))
  } } })
  const top = h('div', { class: 'topbar' },
    ledgerPicker(ledgerId, id => { S.homeLedger = id; render() }),
    monthSwitcher(S.homeMonth, ym => { S.homeMonth = ym; render() }),
    h('label', { class: 'search' }, icon('search'), search))
  const status = w.overall(S.homeMonth, t)
  return h('div', { class: 'home' }, top,
    h('div', { class: 'home-grid' },
      h('div', { class: 'home-side' }, summaryCard(page, status)),
      h('div', { class: 'home-list' }, ...homeList(page, t))))
}

function homeList(page, t) {
  const w = S.wallet
  if (S.search.trim()) {
    const found = w.search(S.search)
    if (!found.length) return [h('div', { class: 'panel empty', text: 'No bills' })]
    const tt = totals(found)
    const a = arrows(w.settings)
    return [h('div', { class: 'found' }, h('span', { text: billCount(found.length) }),
      tt.expense ? h('span', { class: 'day-total' }, h('span', { class: 'arrow expense-arrow', text: a.expense }), ' ' + w.money(tt.expense)) : null,
      tt.income ? h('span', { class: 'day-total' }, h('span', { class: 'arrow income-arrow', text: a.income }), ' ' + w.money(tt.income)) : null),
    ...billDays(found)]
  }
  if (!page.days.length) return [h('div', { class: 'panel empty', text: 'No bills in this period' })]
  return page.days.map(d => (d.bills.length ? dayBlock(d.day, d.bills) : h('section', { class: 'day' }, dayHead(d.day, d.bills),
    h('div', { class: 'panel no-record' }, h('span', { text: 'No record for today' }),
      h('button', { class: 'round-add', type: 'button', 'aria-label': 'Add bill', disabled: !!S.readOnly, on: { click: () => openEditor(null, t) } }, icon('plus'))))))
}

function summaryCard(page, status) {
  const w = S.wallet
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
    const lead = S.lead
    const others = [0, 1, 2].filter(i => i !== lead)
    body = h('button', { class: `stats-lead${style === 4 ? ' centered' : ''}`, type: 'button', 'aria-label': 'Switch figure', on: { click: () => { S.lead = (lead + 1) % 3; render() } } },
      label(figures[lead]), h('div', { class: 'lead-value', text: figures[lead][1] }),
      h('div', { class: 'lead-others' }, others.map(i => h('div', { class: 'lead-other' }, label(figures[i]), h('div', { class: 'stat-value', text: figures[i][1] })))))
  } else {
    body = h('div', { class: 'stats-row' }, figures.map(f => h('div', { class: 'stat' }, label(f), h('div', { class: 'stat-value', text: f[1] }))))
  }
  return h('div', { class: 'panel summary' }, body, status ? budgetBlock(status, true) : null)
}

function budgetLine(name, value, cls = '', accent = null) {
  return h('div', { class: 'budget-line' }, h('span', { class: 'muted', text: name }),
    h('span', { class: `budget-value ${cls}` }, accent ? h('span', { class: 'accent-text', text: `${accent} ` }) : null, value))
}

function budgetBlock(status, onHome) {
  const w = S.wallet
  const lines = [budgetLine('Budget', w.plain(status.setCents))]
  if (status.carriedCents !== 0) lines.push(budgetLine('Carried', w.signedPlain(status.carriedCents), status.carriedCents < 0 ? 'amber' : ''))
  if (status.remainingCents < 0) lines.push(budgetLine('Exceeded', w.plain(-status.remainingCents), 'amber'))
  else lines.push(budgetLine('Remaining', w.plain(status.remainingCents), '', onHome ? `(${status.remainingPercent}%)` : null))
  lines.push(budgetLine('Daily avg', w.plain(status.dailyAverageCents)))
  const inner = onHome
    ? h('div', { class: 'ring-face' }, glyph(budgetFace(status.remainingCents, status.remainingPercent), 36), h('span', { class: 'ring-percent', text: `${status.remainingPercent}%` }))
    : h('span', { class: 'ring-big', text: `${status.remainingPercent}%` })
  const block = h('div', { class: 'budget-block' }, ring(status.remainingPercent / 100, onHome ? 92 : 104, 8, inner), h('div', { class: 'budget-lines' }, lines))
  return onHome ? h('a', { class: 'budget-link', href: '#/budget', 'aria-label': 'Budget' }, block) : block
}

function dayHead(day, bills) {
  const w = S.wallet
  const t = totals(bills)
  const a = arrows(w.settings)
  return h('div', { class: 'day-head' },
    h('span', { class: 'day-name', text: (day === today() ? 'Today ' : '') + dayHeader(day) }),
    t.expense ? h('span', { class: 'day-total' }, h('span', { class: 'arrow expense-arrow', text: a.expense }), ' ' + w.money(t.expense)) : null,
    t.income ? h('span', { class: 'day-total' }, h('span', { class: 'arrow income-arrow', text: a.income }), ' ' + w.money(t.income)) : null)
}

function dayBlock(day, bills, account = null, adjustments = []) {
  const rows = [...bills.map(b => ({ at: b.atMillis, id: b.id, row: billRow(b, account) })),
    ...adjustments.map(a => ({ at: a.atMillis, id: a.id, row: adjustmentRow(a) }))]
  rows.sort((x, y) => y.at - x.at || y.id - x.id)
  return h('section', { class: 'day' }, dayHead(day, bills), h('div', { class: 'panel rows' }, rows.map(r => r.row)))
}

function billDays(bills) {
  const byDay = new Map()
  for (const b of bills) {
    const d = billDay(b)
    if (!byDay.has(d)) byDay.set(d, [])
    byDay.get(d).push(b)
  }
  return [...byDay].map(([day, list]) => dayBlock(day, list))
}

function accountBubble(account, size) {
  if (/^\s*cash\s*$/i.test(account.name)) return bubble('💵', size, argb(0xff4caf50))
  return bubble(account.icon, size, argb(account.color))
}

function billRow(bill, account = null) {
  const w = S.wallet
  const s = w.settings
  const iconText = bill.type === TRANSFER ? '🪙' : w.categoryById.get(bill.categoryId)?.icon ?? '⭐'
  let middle
  if (bill.type === TRANSFER) {
    middle = [h('div', { class: 'row-title', text: w.accountById.get(bill.accountId)?.name ?? 'No account' }),
      icon('down2', 'icon tiny accent-text'),
      h('div', { class: 'row-title', text: w.accountById.get(bill.toAccountId)?.name ?? 'No account' }),
      bill.note ? h('div', { class: 'row-detail', text: bill.note }) : null]
  } else {
    const accountName = s.showAccountOnCard ? w.accountById.get(bill.accountId)?.name?.trim() : null
    const detail = [accountName, bill.note || null].filter(Boolean).join('  ')
    middle = [h('div', { class: 'row-title', text: w.categoryLabel(bill.categoryId) }), detail ? h('div', { class: 'row-detail', text: detail }) : null]
  }
  const tags = w.tagsOf(bill.id)
  if (s.showTagsOnCard && tags.length) {
    middle.push(h('div', { class: 'tags' }, tags.map(t => h('span', { class: 'tag-chip', text: t.name, style: { color: argb(t.color), background: argb(t.color, 0.22) } }))))
  }
  let amount
  if (bill.type === TRANSFER && account) {
    const cents = w.effectOn(bill, account)
    const fee = bill.accountId === account.id && bill.feeCents !== 0 ? w.inAccountCurrency(bill, account, bill.feeCents) : 0
    amount = [h('div', { class: `row-amount ${cents < 0 ? 'expense' : 'income'}`, text: w.signed(cents, account.currency) }),
      fee ? h('div', { class: 'row-detail', text: `Fee ${w.money(fee, account.currency)}` }) : null]
  } else {
    const cents = bill.type === EXPENSE ? -bill.amountCents : bill.amountCents
    const cls = bill.type === EXPENSE ? 'expense' : bill.type === INCOME ? 'income' : ''
    amount = [h('div', { class: `row-amount ${cls}`, text: bill.type === TRANSFER ? w.money(cents, bill.currency) : w.signed(cents, bill.currency) })]
  }
  return h('button', { class: 'bill-row', type: 'button', 'data-bill': String(bill.id), on: { click: () => openEditor(bill.id) } },
    bubble(iconText, 46),
    h('div', { class: 'row-middle' }, middle),
    h('div', { class: 'row-end' }, amount, h('div', { class: 'row-detail', text: timeText(billMinutes(bill)) })))
}

function adjustmentRow(adj) {
  const w = S.wallet
  const account = w.accountById.get(adj.accountId)
  const currency = account?.currency ?? w.base
  const diff = adj.afterCents - adj.beforeCents
  return h('div', { class: 'bill-row adjustment' },
    h('span', { class: 'adjust-bubble' }, account ? accountBubble(account, 46) : bubble('💳', 46), h('span', { class: 'adjust-mark' }, icon('swap', 'icon tiny'))),
    h('div', { class: 'row-middle' }, h('div', { class: 'row-title', text: account?.name?.trim() ?? 'No account' }),
      h('div', { class: 'row-detail', text: `After adjust: ${w.plain(adj.afterCents)}` })),
    h('div', { class: 'row-end' }, h('div', { class: `row-amount ${diff < 0 ? 'expense' : 'income'}`, text: w.signed(diff, currency) }),
      h('div', { class: 'row-detail', text: timeText(localMinutes(adj.atMillis, adj.offsetSeconds ?? browserOffset(adj.atMillis))) })))
}

// ---- Accounts ---------------------------------------------------------------------------------

function setHide(on) {
  S.hide = on
  try {
    localStorage.setItem(HIDE, String(on))
  } catch {
    // No storage: hidden until the page reloads.
  }
  render()
}

function accountsView() {
  const w = S.wallet
  const sum = w.netAssets()
  const shown = text => (S.hide ? '****' : text)
  return h('div', { class: 'accounts' },
    h('div', { class: 'topbar' },
      h('button', { class: 'icon-button', type: 'button', 'aria-label': S.hide ? 'Show amounts' : 'Hide amounts', title: S.hide ? 'Show amounts' : 'Hide amounts', on: { click: () => setHide(!S.hide) } }, icon(S.hide ? 'eyeoff' : 'eye')),
      h('h1', { class: 'title', text: 'Accounts' })),
    h('div', { class: 'panel ticket' },
      h('div', { class: 'muted', text: S.hide ? 'Prosperous' : 'Net Assets' }),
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
  const back = h('a', { class: 'icon-button', href: '#/accounts', 'aria-label': 'Accounts' }, icon('back'))
  if (!account) return h('div', { class: 'account' }, h('div', { class: 'topbar' }, back, h('h1', { class: 'title', text: 'Account' })), h('div', { class: 'panel empty', text: 'This account no longer exists' }))
  const days = new Map()
  const at = day => {
    if (!days.has(day)) days.set(day, { bills: [], adjustments: [] })
    return days.get(day)
  }
  for (const b of w.bills) if (b.accountId === id || b.toAccountId === id) at(billDay(b)).bills.push(b)
  for (const a of w.adjustmentsOf(id)) at(localDay(a.atMillis, a.offsetSeconds ?? browserOffset(a.atMillis))).adjustments.push(a)
  const shown = text => (S.hide ? '****' : text)
  return h('div', { class: 'account' },
    h('div', { class: 'topbar' }, back, h('h1', { class: 'title', text: account.name.trim() })),
    h('div', { class: 'panel ticket account-ticket' }, accountBubble(account, 52),
      h('div', {}, h('div', { class: 'muted', text: 'Balance' }), h('div', { class: 'ticket-value', text: shown(w.money(w.balance(account), account.currency)) }),
        account.currency !== w.base ? h('div', { class: 'muted', text: shown(w.money(w.balanceInBase(account))) }) : null)),
    days.size ? [...days].sort((a, b) => b[0] - a[0]).map(([day, d]) => dayBlock(day, d.bills, account, d.adjustments)) : h('div', { class: 'panel empty', text: 'No bills' }))
}

// ---- Reports ----------------------------------------------------------------------------------

function reportsView() {
  const w = S.wallet
  const t = today()
  const ledgers = S.reportLedger === ALL_LEDGERS || !w.ledgerById.has(S.reportLedger) ? [] : [S.reportLedger]
  const bills = w.reportBills(S.reportMonth, t, ledgers)
  const tt = totals(bills)
  const a = arrows(w.settings)
  const colours = dark() ? RANK_DARK : RANK_LIGHT
  const other = dark() ? '#8E9399' : '#A3A8AE'
  const colourOf = i => colours[i] ?? other
  const card = type => {
    const ranks = w.ranking(bills, type, S.topLevel)
    const shown = S.expanded[type] ? ranks : ranks.slice(0, 5)
    return h('section', { class: 'panel ranking', 'aria-label': type === EXPENSE ? 'Expenses ranking' : 'Income ranking' },
      h('div', { class: 'card-head' }, h('h2', { class: 'card-title', text: type === EXPENSE ? 'Expenses' : 'Income' }),
        h('span', { class: 'card-figure', text: w.money(type === EXPENSE ? tt.expense : tt.income) })),
      ranks.length ? h('div', { class: 'pie' }, donut(ranks.map(r => r.share), ranks.map((_, i) => colourOf(i)))) : h('div', { class: 'empty', text: 'No bills' }),
      shown.map((r, i) => h('div', { class: 'rank-row' }, bubble(r.category?.icon ?? '⭐', 44),
        h('div', { class: 'rank-body' },
          h('div', { class: 'rank-line' }, h('span', { class: 'rank-name', text: `${i + 1} ${r.category?.name ?? 'Uncategorised'}` }), h('span', { class: 'rank-amount', text: w.money(type === EXPENSE ? -r.cents : r.cents) })),
          h('div', { class: 'rank-line muted' }, h('span', { class: 'rank-share', text: percent(r.share) }), h('span', { text: billCount(r.count) })),
          h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: { width: `${Math.max(1, Math.min(100, r.share))}%`, background: colourOf(i) } }))))),
      ranks.length > 5 ? h('button', { class: 'more', type: 'button', 'aria-label': S.expanded[type] ? 'Show fewer' : 'Show all', on: { click: () => { S.expanded[type] = !S.expanded[type]; render() } } }, icon(S.expanded[type] ? 'up2' : 'down2')) : null)
  }
  return h('div', { class: 'reports' },
    h('div', { class: 'topbar' },
      ledgerPicker(ledgers[0] ?? ALL_LEDGERS, id => { S.reportLedger = id; render() }),
      monthSwitcher(S.reportMonth, ym => { S.reportMonth = ym; S.expanded = { [EXPENSE]: false, [INCOME]: false }; render() }),
      h('button', { class: 'pill', type: 'button', text: S.topLevel ? 'Top level category' : 'All categories', on: { click: () => { S.topLevel = !S.topLevel; render() } } })),
    h('div', { class: 'panel stats-row report-totals' },
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, h('span', { class: 'arrow expense-arrow', text: a.expense }), 'Expenses'), h('div', { class: 'stat-value', text: w.money(tt.expense) })),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, h('span', { class: 'arrow income-arrow', text: a.income }), 'Income'), h('div', { class: 'stat-value', text: w.money(tt.income) })),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Balance' }), h('div', { class: 'stat-value', text: w.money(tt.income - tt.expense) }))),
    h('div', { class: 'report-grid' }, card(EXPENSE), card(INCOME)))
}

// ---- Budget -----------------------------------------------------------------------------------

function budgetView() {
  const w = S.wallet
  const t = today()
  const head = h('div', { class: 'topbar' }, h('h1', { class: 'title', text: 'Budget' }))
  if (!w.settings.budgetEnabled) return h('div', { class: 'budget' }, head, h('div', { class: 'panel empty', text: 'Budget is off' }))
  const status = w.overall(S.budgetMonth, t) ?? w.budget(S.budgetMonth, t, 0)
  const from = parseMonth(w.settings.rolloverFrom)
  const lines = w.categoryBudgets(S.budgetMonth, t)
  return h('div', { class: 'budget' }, head,
    h('div', { class: 'panel budget-card' }, monthSwitcher(S.budgetMonth, ym => { S.budgetMonth = ym; render() }), budgetBlock(status, false)),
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

// ---- the bill editor --------------------------------------------------------------------------

const topCategories = type => S.wallet.categories.filter(c => c.type === type && c.parentId === null && c.active)
const nowMinutes = ms => localMinutes(ms, browserOffset(ms))

function openEditor(billId = null, day = null) {
  if (S.readOnly || S.editor || !S.wallet) return
  const w = S.wallet
  const existing = billId === null ? null : w.billById.get(billId) ?? null
  if (billId !== null && !existing) return
  const openedAt = Date.now()
  let form
  if (existing) {
    form = formOf(w, existing)
  } else {
    const start = w.billStart()
    form = {
      type: EXPENSE,
      categoryId: topCategories(EXPENSE)[0]?.id ?? null,
      accountId: start.accountId,
      toAccountId: null,
      amountCents: 0,
      currency: start.currency,
      feeCents: 0,
      note: '',
      ledgerId: w.newBillLedger(shownLedger()),
      inBudget: true,
      when: null,
      tagIds: []
    }
  }
  S.editor = {
    existing,
    original: existing ? formOf(w, existing) : null,
    openedAt,
    form,
    amount: existing ? centsText(existing.amountCents) : '0',
    fee: existing && existing.feeCents ? display(centsText(existing.feeCents), '', w.format.decimal) : '',
    at: existing ? { day: billDay(existing), minutes: billMinutes(existing) } : { day: day ?? today(), minutes: nowMinutes(openedAt) },
    timeTouched: !existing && day !== null && day !== today(),
    busy: false
  }
  drawEditor()
}

function closeEditor() {
  if (!S.editor) return
  S.editor = null
  document.querySelector('.editor-veil')?.remove()
}

/** The editor's fields as a bill's: what Save would record. */
function currentForm() {
  const e = S.editor
  const f = { ...e.form, tagIds: [...e.form.tagIds] }
  f.amountCents = sumCents(e.amount) ?? 0
  f.feeCents = f.type === TRANSFER ? feeCents(e.fee, text => parseMoney(text, S.wallet.format.decimal, wholeUnits(f.currency))) : e.existing?.feeCents ?? 0
  return f
}

function editorDirty() {
  const e = S.editor
  if (!e) return false
  if (e.busy) return true
  const form = currentForm()
  if (!e.existing) return e.amount !== '0' || form.note !== '' || form.tagIds.length > 0
  return Object.keys(changes(e.original, form)).length > 0
}

function setType(type) {
  const e = S.editor
  e.form.type = type
  if (type !== TRANSFER && S.wallet.categoryById.get(e.form.categoryId)?.type !== type) e.form.categoryId = topCategories(type)[0]?.id ?? null
  drawEditor()
}

function keyIn(key) {
  const e = S.editor
  e.amount = press(e.amount, key)
  drawAmount()
}

function equals() {
  const e = S.editor
  const v = evaluate(e.amount)
  if (v) e.amount = keypadText(v)
  drawAmount()
}

async function saveEditor() {
  const e = S.editor
  if (!e || e.busy) return
  const a = amountOf(e.amount, evaluate)
  if (a.problem) return toast(PROBLEMS[a.problem])
  const form = currentForm()
  if (form.type === TRANSFER) {
    if (form.accountId === null || form.toAccountId === null) return toast(PROBLEMS.accounts)
    if (form.accountId === form.toAccountId) return toast(PROBLEMS.same)
  }
  const moved = e.existing ? e.at.day !== billDay(e.existing) || e.at.minutes !== billMinutes(e.existing) : e.timeTouched
  form.when = moved ? { ...e.at } : null
  let edit
  if (e.existing) {
    const changed = changes(e.original, form)
    if (!Object.keys(changed).length) return closeEditor()
    edit = { kind: 'update', id: e.existing.id, changed }
  } else {
    edit = { kind: 'add', form, at: e.openedAt }
  }
  e.busy = true
  drawEditor()
  const ok = await write(edit)
  if (S.editor !== e) return
  e.busy = false
  if (ok) closeEditor()
  else drawEditor()
}

async function deleteBill() {
  const e = S.editor
  if (!e?.existing || e.busy) return
  const raw = S.copy.doc.bills.find(r => r.id === e.existing.id)
  const tagIds = S.wallet.tagIdsOf(e.existing.id)
  e.busy = true
  drawEditor()
  const ok = await write({ kind: 'delete', id: e.existing.id })
  if (S.editor === e) {
    e.busy = false
    if (ok) closeEditor()
    else drawEditor()
  }
  if (ok && raw) toast('Bill deleted', { label: 'Undo', run: () => write({ kind: 'restore', row: raw, tagIds }) }, 6000)
}

/** Does [edit] to the server's copy; false, with the reason shown, when it couldn't be. */
async function write(edit) {
  S.saving++
  document.body.classList.add('saving')
  try {
    setCopy(await commit(api, S.copy, edit))
    render()
    return true
  } catch (err) {
    if (err instanceof SignedOut) {
      closeEditor()
      signInView()
    } else if (err instanceof EditProblem) {
      toast(PROBLEMS[err.code] ?? 'Not saved')
    } else if (err instanceof ReadOnly) {
      toast(READ_ONLY[err.message] ?? 'Read only')
    } else {
      toast(problemText(err))
    }
    return false
  } finally {
    S.saving--
    if (!S.saving) document.body.classList.remove('saving')
  }
}

function drawAmount() {
  const e = S.editor
  const box = document.querySelector('.amount-box')
  if (!e || !box) return
  const w = S.wallet
  const currency = e.form.currency
  const shown = display(e.amount, w.format.group, w.format.decimal)
  const text = box.querySelector('.amount-text')
  text.textContent = shown
  text.classList.toggle('long', shown.length > 11)
  // What a foreign amount comes to in the base, at the rate the bill will be saved at.
  const rate = e.existing && e.existing.currency === currency ? e.existing.rate : w.knownRate(currency)
  let estimate = ''
  if (currency !== w.base && rate !== null) {
    const cents = sumCents(e.amount) ?? sumCents(e.amount.replace(/[+\-×÷]+$/, ''))
    if (cents !== null && cents > 0) estimate = `≈ ${w.money(convert(cents, rate))}`
  }
  box.querySelector('.estimate').textContent = estimate
  const ok = document.querySelector('.key-ok')
  if (ok) ok.textContent = hasPendingSum(e.amount) ? '=' : '✓'
}

function select(label, value, options, onChange, cls = '') {
  return h('select', { class: `chip-select ${cls}`, 'aria-label': label, title: label, on: { change: ev => onChange(ev.target.value) } },
    options.map(([v, text]) => h('option', { value: String(v), text, selected: String(v) === String(value) })))
}

function drawEditor() {
  const e = S.editor
  if (!e) return
  const w = S.wallet
  const form = e.form
  const usable = w.accounts.filter(a => !a.archived)
  const accountOptions = (first, current) => {
    const list = usable.map(a => [a.id, a.name.trim()])
    const kept = current !== null && !usable.some(a => a.id === current) ? w.accountById.get(current) : null
    if (kept) list.push([kept.id, kept.name.trim()])
    return [['', first], ...list]
  }
  const toId = v => (v === '' ? null : Number(v))
  const takeCurrency = id => {
    const a = w.accountById.get(id)
    if (a) form.currency = a.currency
  }

  const tabs = h('div', { class: 'tabs', role: 'tablist' }, [['Expenses', EXPENSE], ['Income', INCOME], ['Transfer', TRANSFER]].map(([name, type]) =>
    h('button', { class: `tab${form.type === type ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(form.type === type), text: name, on: { click: () => setType(type) } })))

  let pick
  if (form.type === TRANSFER) {
    const from = w.accountById.get(form.accountId)
    const to = w.accountById.get(form.toAccountId)
    // Across currencies the phone moves the bill's currency with the accounts: not here yet.
    const canSwap = (!from || from.currency === form.currency) && (!to || to.currency === form.currency)
    const side = (label, account, value, onChange) => h('div', { class: 'transfer-side' }, h('div', { class: 'muted', text: label }),
      account ? accountBubble(account, 54) : h('div', { class: 'transfer-empty' }, icon('plus')),
      select(label, value ?? '', accountOptions('Choose', value), onChange))
    pick = h('div', { class: 'panel transfer' },
      side('Payment account', from, form.accountId, v => { form.accountId = toId(v); takeCurrency(form.accountId); drawEditor() }),
      h('button', { class: 'icon-button swap', type: 'button', 'aria-label': 'Swap accounts', disabled: !canSwap, on: { click: () => { [form.accountId, form.toAccountId] = [form.toAccountId, form.accountId]; drawEditor() } } }, icon('swap')),
      side('Receive account', to, form.toAccountId, v => { form.toAccountId = toId(v); drawEditor() }))
  } else {
    const chosenTop = w.topCategory(form.categoryId)?.id ?? null
    const grid = h('div', { class: 'category-grid' }, topCategories(form.type).map(c => h('button', { class: `category${c.id === chosenTop ? ' on' : ''}`, type: 'button', 'data-category': String(c.id), on: { click: () => { form.categoryId = c.id; drawEditor() } } },
      bubble(c.icon, 52), h('span', { class: 'category-name', text: c.name }))))
    const parent = w.topCategory(form.categoryId)
    const subs = parent ? w.categories.filter(c => c.parentId === parent.id && c.active) : []
    const subRow = subs.length ? h('div', { class: 'sub-row', role: 'group', 'aria-label': 'Subcategory' }, [parent, ...subs].map(c => h('button', { class: `pill${c.id === form.categoryId ? ' on' : ''}`, type: 'button', 'data-category': String(c.id), on: { click: () => { form.categoryId = c.id; drawEditor() } } }, glyph(c.icon, 18), h('span', { text: c.name })))) : null
    pick = h('div', { class: 'categories' }, grid, subRow)
  }

  const tagRow = w.tags.length ? h('div', { class: 'tag-picks', role: 'group', 'aria-label': 'Tags' }, icon('tag', 'icon small muted'), w.tags.map(t => {
    const on = form.tagIds.includes(t.id)
    return h('button', { class: `tag-chip pick${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on), text: t.name, style: { color: argb(t.color), background: argb(t.color, on ? 0.32 : 0.1), 'border-color': on ? argb(t.color) : 'transparent' },
      on: { click: () => { form.tagIds = on ? form.tagIds.filter(x => x !== t.id) : [...form.tagIds, t.id]; drawEditor() } } })
  })) : null

  const chips = h('div', { class: 'chips' },
    form.type !== TRANSFER ? select('Account', form.accountId ?? '', accountOptions('No account', form.accountId), v => { form.accountId = toId(v); takeCurrency(form.accountId); drawEditor() }, 'accent-chip') : null,
    form.type === TRANSFER ? h('label', { class: 'fee accent-chip' }, h('span', { text: 'Fee' }), h('input', { class: 'fee-input', inputmode: 'decimal', 'aria-label': 'Fee', value: e.fee, placeholder: '0', on: { input: ev => { e.fee = ev.target.value } } })) : null,
    h('span', { class: 'chips-gap' }),
    form.type !== TRANSFER ? h('button', { class: `icon-chip${form.inBudget ? '' : ' lit'}`, type: 'button', 'aria-pressed': String(!form.inBudget), 'aria-label': form.inBudget ? 'Counted in the budget' : 'Left out of the budget', title: form.inBudget ? 'Counted in the budget' : 'Left out of the budget',
      on: { click: () => { form.inBudget = !form.inBudget; toast(form.inBudget ? 'Counted in the budget' : 'Left out of the budget', null, 2000); drawEditor() } } }, icon('donut')) : null)

  const photo = e.existing ? photoName(e.existing.photo) : null
  if (photo) loadPhoto(photo).then(url => {
    const b = document.querySelector('.photo-thumb')
    if (url && b && S.editor === e) b.replaceChildren(h('img', { src: url, alt: '' }))
  })
  const note = h('input', { class: 'note-input', type: 'text', placeholder: 'Add a note', 'aria-label': 'Note', value: form.note, maxlength: '500', on: { input: ev => { form.note = ev.target.value } } })
  const currencies = w.currencyChoices()
  if (!currencies.includes(form.currency)) currencies.push(form.currency)
  const amountBox = h('div', { class: 'amount-box' },
    photo ? h('button', { class: 'photo-thumb', type: 'button', 'aria-label': 'Photo', on: { click: () => showPhoto(photo) } }, icon('photo')) : null,
    note,
    h('div', { class: 'amount-side' },
      h('div', { class: 'amount-text', 'aria-label': 'Amount', role: 'status' }),
      h('div', { class: 'amount-sub' }, h('span', { class: 'estimate' }),
        select('Currency', form.currency, currencies.map(c => [c, `${flag(c)} ${c}`]), v => { form.currency = v; drawEditor() }, 'currency-select'))))

  const t = today()
  const latest = Math.max(t, e.existing ? billDay(e.existing) : t)
  const dateInput = h('input', { type: 'date', class: 'date-input', 'aria-label': 'Date', value: isoDay(e.at.day), max: isoDay(latest),
    on: { change: ev => { const d = parseIsoDay(ev.target.value); if (d !== null && d <= latest) { e.at = { ...e.at, day: d }; e.timeTouched = true; drawEditor() } } } })
  const hh = String(Math.floor(e.at.minutes / 60)).padStart(2, '0')
  const mm = String(e.at.minutes % 60).padStart(2, '0')
  const timeInput = h('input', { type: 'time', class: 'time-input', 'aria-label': 'Time', value: `${hh}:${mm}`,
    on: { change: ev => { const m = /^(\d{2}):(\d{2})/.exec(ev.target.value); if (m) { e.at = { ...e.at, minutes: +m[1] * 60 + +m[2] }; e.timeTouched = true } } } })

  const key = (label, run, cls = '', aria = null) => h('button', { class: `key ${cls}`, type: 'button', tabindex: '-1', 'aria-label': aria ?? label, text: label, on: { click: run } })
  const keypad = h('div', { class: 'keypad' },
    key('1', () => keyIn('1')), key('2', () => keyIn('2')), key('3', () => keyIn('3')),
    h('button', { class: 'key', type: 'button', tabindex: '-1', 'aria-label': 'Backspace', on: { click: () => { e.amount = backspace(e.amount); drawAmount() } } }, icon('backspace')),
    key('4', () => keyIn('4')), key('5', () => keyIn('5')), key('6', () => keyIn('6')),
    h('div', { class: 'key-pair' }, key('+', () => keyIn('+')), key('×', () => keyIn('×'))),
    key('7', () => keyIn('7')), key('8', () => keyIn('8')), key('9', () => keyIn('9')),
    h('div', { class: 'key-pair' }, key('-', () => keyIn('-')), key('÷', () => keyIn('÷'))),
    key(w.format.decimal, () => keyIn('.'), '', 'Decimal point'), key('0', () => keyIn('0')),
    key(e.at.day === t ? 'Today' : shortDay(e.at.day), () => { try { dateInput.showPicker() } catch { dateInput.focus() } }, 'key-date', 'Pick date'),
    h('button', { class: 'key key-ok', type: 'button', tabindex: '-1', 'aria-label': 'Save', disabled: e.busy, on: { click: () => (hasPendingSum(e.amount) ? equals() : saveEditor()) } }, '✓'))

  const head = h('div', { class: 'editor-head' },
    h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', on: { click: closeEditor } }, icon('close')),
    tabs,
    h('div', { class: 'editor-actions' },
      e.existing ? h('button', { class: 'icon-button danger', type: 'button', 'aria-label': 'Delete', title: 'Delete', disabled: e.busy, on: { click: deleteBill } }, icon('trash')) : null,
      select('Ledger', form.ledgerId, w.ledgers.map(l => [l.id, l.name]), v => { form.ledgerId = Number(v) }, 'ledger-select')))

  const sheet = h('div', { class: `editor${e.busy ? ' busy' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': e.existing ? 'Edit bill' : 'Add bill', tabindex: '-1' },
    head,
    h('div', { class: 'editor-body' },
      h('div', { class: 'editor-pick' }, pick),
      h('div', { class: 'editor-entry' }, chips, tagRow, amountBox, h('div', { class: 'when' }, icon('calendar', 'icon small muted'), dateInput, timeInput), keypad)))

  const focused = ['note-input', 'fee-input'].find(c => document.activeElement?.classList?.contains(c))
  let veil = document.querySelector('.editor-veil')
  if (!veil) {
    veil = h('div', { class: 'editor-veil', on: { mousedown: ev => { if (ev.target === veil) closeEditor() } } })
    document.body.append(veil)
  }
  veil.replaceChildren(sheet)
  drawAmount()
  if (focused) sheet.querySelector(`.${focused}`)?.focus()
  else sheet.focus()
}

function loadPhoto(name) {
  if (S.photos.has(name)) return Promise.resolve(S.photos.get(name))
  return api.photo(name).then(blob => {
    if (!blob) return null
    const url = URL.createObjectURL(blob)
    S.photos.set(name, url)
    return url
  }).catch(() => null)
}

async function showPhoto(name) {
  const url = await loadPhoto(name)
  if (!url) return toast("The photo can't be read")
  const veil = h('div', { class: 'photo-veil', role: 'dialog', 'aria-label': 'Photo', on: { click: () => veil.remove() } }, h('img', { src: url, alt: '' }))
  document.body.append(veil)
}

// ---- keys -------------------------------------------------------------------------------------

const typing = el => !!el && (el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio'].includes(el.type)))
const KEY_OPS = { '*': '×', x: '×', X: '×', '/': '÷', '+': '+', '-': '-' }

document.addEventListener('keydown', ev => {
  if (ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey) return
  const photo = document.querySelector('.photo-veil')
  if (photo) {
    if (ev.key === 'Escape') photo.remove()
    return
  }
  if (S.editor) {
    if (ev.key === 'Escape') {
      ev.preventDefault()
      return closeEditor()
    }
    if (ev.key === 'Enter') {
      ev.preventDefault()
      return saveEditor()
    }
    if (typing(ev.target)) return
    const k = ev.key
    if (/^\d$/.test(k)) keyIn(k)
    else if (k === '.' || k === ',') keyIn('.')
    else if (KEY_OPS[k]) keyIn(KEY_OPS[k])
    else if (k === '=') equals()
    else if (k === 'Backspace') {
      S.editor.amount = backspace(S.editor.amount)
      drawAmount()
    } else return
    ev.preventDefault()
    return
  }
  if (typing(ev.target)) {
    if (ev.key === 'Escape' && ev.target.classList.contains('search-input')) ev.target.blur()
    return
  }
  if ((ev.key === 'n' || ev.key === 'N') && S.wallet) {
    ev.preventDefault()
    openEditor()
  } else if (ev.key === '/' && document.querySelector('.search-input')) {
    ev.preventDefault()
    document.querySelector('.search-input').focus()
  }
})

// Unsaved work: the window holding this page asks before it closes or moves on.
addEventListener('beforeunload', ev => {
  if (S.saving || editorDirty()) {
    ev.preventDefault()
    ev.returnValue = ''
  }
})

addEventListener('hashchange', () => {
  closeEditor()
  render()
})

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render())

// ---- keeping up with the phone ----------------------------------------------------------------

let refreshing = false
async function refresh() {
  if (refreshing || !S.copy || S.editor || S.saving || document.hidden) return
  refreshing = true
  try {
    const copy = await api.state()
    if (copy.version !== S.copy.version || copy.tag !== S.copy.tag) {
      setCopy(copy)
      if (!S.editor && S.wallet) render()
    }
  } catch (e) {
    if (e instanceof SignedOut) {
      closeEditor()
      signInView()
    }
  } finally {
    refreshing = false
  }
}

addEventListener('focus', () => refresh())
document.addEventListener('visibilitychange', () => refresh())
setInterval(refresh, 60_000)

// A day turning over while the page is open moves Today with it.
let shownDay = today()
setInterval(() => {
  if (today() !== shownDay) {
    shownDay = today()
    if (!S.editor) render()
  }
}, 60_000)

start()
