// Holdings (docs/next.md part 6; ui/Holdings.kt on the phone): the Holdings section of Accounts; the
// list by kind; a holding's page with what it is worth, its line over time and its lots or values;
// the lot sheet (Buy or Sell, through an account or none) and the value sheet; and New and Edit
// holding. The figures come from lib/holdings.js, as xrnhub works them out.

import { confirmDialog, datePicker, emptyNote, listRow, pageHead, segmented, sheet, toggle } from '../components.js'
import { bookOf, cleanSymbol, kindIcon, KINDS, kindName, lotAccountId, lotOfBill, lotUnits, parseUnits, priced, unitsText, validSymbol } from '../lib/holdings.js'
import { compact, labelEvery, scaleSpan } from '../lib/manage.js'
import { amountText, parseAmount } from '../lib/planning.js'
import { dateText, MONTH_NAMES, ymd } from '../lib/periods.js'
import { lotRate } from '../rates.js'
import { go, hidden, render, S, shown, shownLedger, today, uiOf, write } from '../state.js'
import { bubble, h, icon, toast } from '../ui.js'
import { moreButton, saveOrder, sortable, svg, withMenu } from './manage-kit.js'
import { accountDialog, currencyDialog, currencyLabel, draftOf, editorFoot, isLetter, isNew, isSave, openAccounts, pageKeys } from './recurring.js'

const ui = () => uiOf('holdings', () => ({ openLot: null, pick: null }))

// ---- figures as text --------------------------------------------------------------------------

/** [x] (a price) in the owner's marks, with at least two places and no more than it has. */
function numberText(x) {
  const f = S.wallet.format
  const fixed = Math.abs(x).toFixed(10).replace(/0+$/, '')
  let [whole, part = ''] = fixed.split('.')
  if (part.length < 2) part = part.padEnd(2, '0')
  whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, f.group)
  return (x < 0 ? '-' : '') + whole + f.decimal + part
}

/** Units in the owner's marks: "1.234,5". */
function unitsShown(d) {
  const f = S.wallet.format
  const [whole, part] = unitsText(d).split('.')
  const sign = whole.startsWith('-') ? '-' : ''
  const grouped = whole.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, f.group)
  return sign + grouped + (part ? f.decimal + part : '')
}

/** "101.37 AUD · 15 Dec": a price and its day. */
export function priceText(price, t = today()) {
  const w = S.wallet
  return `${w.symbol(price.currency) || ''}${numberText(price.price)}${w.symbol(price.currency) ? '' : ` ${price.currency}`} · ${dateText(price.epochDay, t)}`
}

const percentText = p => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(1).replace('.', S.wallet.format.decimal)}%`
const gainClass = c => (c > 0 ? 'income' : c < 0 ? 'expense' : '')

/** A holding's value in the base, and in its own currency when that differs. */
function valueLines(holding, v) {
  const w = S.wallet
  return [
    h('span', { class: 'account-balance', text: shown(w.money(v.valueBaseCents)) }),
    v.unpriced ? h('span', { class: 'small amber', text: 'No price' })
      : v.gainPercent !== null ? h('span', { class: `small ${gainClass(v.gainBaseCents)}`, text: shown(percentText(v.gainPercent)) })
        : v.currency !== w.base ? h('span', { class: 'muted small', text: shown(w.money(v.valueCents, v.currency)) }) : null
  ]
}

// ---- the rows, on Accounts and on Holdings ---------------------------------------------------

function holdingRow(holding, book, t) {
  const v = book.value(holding, t)
  const detail = priced(holding.kind) ? holding.symbol : v.valuedOn !== null ? dateText(v.valuedOn, t) : ''
  return withMenu(h('a', {
    class: 'panel account-row holding-row',
    href: `#/holdings/${holding.id}`,
    draggable: 'false',
    'data-holding': String(holding.id),
    'data-id': String(holding.id),
    'data-focus': `holding-${holding.id}`
  },
  bubble(kindIcon(holding.kind), 44),
  h('span', { class: 'account-text' }, h('span', { class: 'account-name', text: holding.name.trim() }), h('span', { class: 'muted small holding-detail', text: detail })),
  h('span', { class: `account-values${holding.includeInTotal ? '' : ' holding-left-out'}` }, valueLines(holding, v))), () => holdingMenu(holding))
}

const inTotal = (book, list, t) => list.filter(x => x.includeInTotal).reduce((s, x) => s + book.value(x, t).valueBaseCents, 0)

/** Holdings on Accounts: those not archived, their total, and New. */
export function holdingsSection() {
  const w = S.wallet
  const t = today()
  const book = bookOf(w)
  const list = w.holdings.filter(x => !x.archived)
  const grid = h('div', { class: 'account-grid' }, list.map(x => holdingRow(x, book, t)))
  sortable(grid, { items: '.holding-row', onMove: ids => saveOrder('holding.reorder', ids) })
  return h('section', { class: 'group holdings-group', 'data-group': 'Holdings' },
    h('div', { class: 'group-head' },
      h('a', { class: 'section-title holdings-link', href: '#/holdings', text: 'Holdings' }),
      list.length ? h('span', { class: 'group-total', text: shown(w.money(inTotal(book, list, t))) }) : null,
      S.readOnly ? null : h('a', { class: 'icon-button', href: '#/holdings/new', 'aria-label': 'New holding', title: 'New holding' }, icon('plus'))),
    list.length ? grid : null)
}

// ---- the list ---------------------------------------------------------------------------------

function listView() {
  const w = S.wallet
  const t = today()
  const book = bookOf(w)
  const counted = w.holdings.filter(x => !x.archived && x.includeInTotal)
  const value = inTotal(book, counted, t)
  const withCost = counted.map(x => book.value(x, t)).filter(v => v.costBaseCents !== null)
  const cost = withCost.reduce((s, v) => s + v.costBaseCents, 0)
  const gain = withCost.reduce((s, v) => s + v.gainBaseCents, 0)
  const groups = KINDS.map(([kind, name]) => [name, w.holdings.filter(x => !x.archived && x.kind === kind)]).filter(([, l]) => l.length)
  const archived = w.holdings.filter(x => x.archived)
  if (archived.length) groups.push(['Archived', archived])
  return h('div', { class: 'accounts holdings' },
    pageHead({ title: 'Holdings', back: '#/accounts', actions: [S.readOnly ? null : h('a', { class: 'icon-button', href: '#/holdings/new', 'aria-label': 'New holding', title: 'New holding (N)' }, icon('plus'))] }),
    w.holdings.length ? h('div', { class: 'panel ticket holdings-ticket' },
      h('div', { class: 'muted', text: 'Value' }),
      h('div', { class: 'ticket-value', text: shown(w.money(value)) }),
      h('div', { class: 'ticket-pair' },
        h('div', {}, h('div', { class: 'muted', text: 'Cost' }), h('div', { class: 'ticket-sub', text: shown(w.money(cost)) })),
        h('div', {}, h('div', { class: 'muted', text: 'Gain' }), h('div', { class: `ticket-sub ${gainClass(gain)}`, text: shown(w.signed(gain, w.base)) })))) : null,
    groups.length ? groups.map(([name, list]) => {
      const grid = h('div', { class: 'account-grid' }, list.map(x => holdingRow(x, book, t)))
      sortable(grid, { items: '.holding-row', onMove: ids => saveOrder('holding.reorder', ids) })
      return h('section', { class: 'group', 'data-group': name },
        h('div', { class: 'group-head' }, h('h2', { class: 'section-title', text: name }),
          name === 'Archived' ? null : h('span', { class: 'group-total', text: shown(w.money(inTotal(book, list, t))) })),
        grid)
    }) : emptyNote('No holdings yet'))
}

function holdingMenu(x, { onPage = false } = {}) {
  return [
    onPage ? null : { label: 'Open', icon: 'next', run: () => go(`#/holdings/${x.id}`) },
    { label: 'Edit', icon: 'edit', run: () => go(`#/holdings/${x.id}/edit`) },
    { label: x.archived ? 'Unarchive' : 'Archive', icon: 'archive', run: () => write({ kind: 'holding.archive', id: x.id, archived: !x.archived }) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteHolding(x) }
  ].filter((v, i) => v !== null || i > 0)
}

async function deleteHolding(x) {
  const ok = await confirmDialog({ title: `Delete ${x.name.trim()}?`, text: 'Its lots, their transfers and its values go with it. This cannot be undone.' })
  if (!ok) return
  if ((await write({ kind: 'holding.delete', id: x.id }, { quiet: true })) === null) return
  toast('Holding deleted')
  go('#/holdings')
}

// ---- a holding's page -------------------------------------------------------------------------

function holdingView(id) {
  const w = S.wallet
  const x = w.holdings.find(r => r.id === id)
  if (!x) return h('div', { class: 'account' }, pageHead({ title: 'Holding', back: '#/holdings' }), emptyNote('This holding no longer exists'))
  const t = today()
  const book = bookOf(w)
  const f = book.figures(x, t)
  const v = f.now
  const isPriced = priced(x.kind)
  const rows = []
  const row = (label, value, cls = '', key = label) => {
    const el = listRow({ title: label, value, className: `holding-figure${key === 'value' ? ' balance-row' : ''}`, attrs: { 'data-figure': key } })
    if (cls) el.querySelector('.row-value').classList.add(...cls.split(' '))
    rows.push(el)
  }
  row('Value', shown(w.money(v.valueBaseCents)), '', 'value')
  if (v.currency !== w.base) row(v.currency, shown(w.money(v.valueCents, v.currency)), '', 'own')
  if (isPriced) {
    row('Units', unitsShown(v.units), '', 'units')
    row('Price', v.price ? priceText(v.price, t) : 'No price', v.price ? '' : 'amber', 'price')
    if (v.costCents !== null) {
      row('Cost', shown(w.money(v.costCents, x.currency)), '', 'cost')
      row('Gain', shown(w.signed(v.gainBaseCents, w.base) + (v.gainPercent !== null ? `  ${percentText(v.gainPercent)}` : '')), gainClass(v.gainBaseCents), 'gain')
    }
  } else if (v.valuedOn !== null) {
    row('Valued', dateText(v.valuedOn, t), '', 'valued')
  }
  row('Since last month', shown(w.signed(f.changeBaseCents, w.base)), gainClass(f.changeBaseCents), 'change')
  const chips = [kindName(x.kind), isPriced ? x.symbol : null, x.currency !== w.base ? x.currency : null, x.includeInTotal ? null : 'Not in total', x.archived ? 'Archived' : null].filter(Boolean)
  const side = h('div', { class: 'split-side' },
    h('div', { class: 'panel account-card holding-card' },
      h('div', { class: 'account-ticket' },
        bubble(kindIcon(x.kind), 52),
        h('div', { class: 'account-head-text' },
          h('div', { class: 'account-title', text: x.name.trim() }),
          h('div', { class: 'info-chips' }, chips.map(c => h('span', { class: 'info-chip', text: c }))),
          x.note ? h('div', { class: 'muted account-note', text: x.note }) : null)),
      h('div', { class: 'list' }, rows)))
  const main = h('div', { class: 'split-main' },
    hidden() ? null : valueCard(x, book, t),
    isPriced ? lotsSection(x, book, t) : valuesSection(x, book, t))
  const page = h('div', { class: 'account holding' },
    pageHead({ title: x.name.trim(), back: '#/holdings', actions: [
      S.readOnly ? null : h('a', { class: 'icon-button', href: `#/holdings/${x.id}/edit`, 'aria-label': 'Edit', title: 'Edit (E)' }, icon('edit')),
      S.readOnly ? null : moreButton(() => holdingMenu(x, { onPage: true }))] }),
    h('div', { class: 'split' }, side, main))
  // A lot's transfer opened from a list (openLotOf): its sheet, once the page is drawn.
  const u = ui()
  if (u.openLot !== null) {
    const lot = w.lots.find(l => l.id === u.openLot && l.holdingId === x.id)
    u.openLot = null
    if (lot) requestAnimationFrame(() => lotSheet(x, lot))
  }
  return page
}

// ---- its line over time -----------------------------------------------------------------------

const GUTTER = 46
const SIDE = 12
const HEIGHT = 168

/** What [x] was worth each day of the last year, or since its first lot or value. */
function valueCard(x, book, t) {
  const first = book.firstDay(x)
  if (first === null || first > t) return null
  const series = book.series(x, Math.max(first, t - 365), t)
  if (series.length < 2) return null
  const w = S.wallet
  const u = ui()
  let at = series.findIndex(([d]) => d === u.pick)
  if (at < 0) at = series.length - 1
  const head = h('div', { class: 'net-figures' })
  const plot = h('div', { class: 'net-plot', tabindex: '0', role: 'slider', 'aria-label': 'Value by day', 'aria-valuemin': '0', 'aria-valuemax': String(series.length - 1) })
  let width = 0
  let drawn = -1
  const pick = i => {
    const next = Math.max(0, Math.min(series.length - 1, i))
    if (next === drawn) return
    at = drawn = next
    const [day, cents] = series[at]
    u.pick = day
    plot.setAttribute('aria-valuenow', String(at))
    plot.setAttribute('aria-valuetext', `${dateText(day, t)}: ${w.money(cents)}`)
    head.replaceChildren(h('div', { class: 'net-figure' }, h('div', { class: 'net-value', text: w.money(cents) }), h('div', { class: 'net-label muted', text: dateText(day, t) })),
      at > 0 ? h('div', { class: 'net-figure' }, h('div', { class: 'net-value', text: w.signed(cents - series[0][1], w.base) }), h('div', { class: 'net-label muted', text: `since ${dateText(series[0][0], t)}` })) : null)
    if (width) plot.replaceChildren(lineChart(series, at, width))
  }
  const indexAt = px => {
    const r = plot.getBoundingClientRect()
    return Math.round(((px - r.left - GUTTER) / (r.width - SIDE - GUTTER)) * (series.length - 1))
  }
  plot.addEventListener('pointermove', ev => pick(indexAt(ev.clientX)))
  plot.addEventListener('pointerdown', ev => pick(indexAt(ev.clientX)))
  plot.addEventListener('keydown', ev => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, PageUp: at - 30, PageDown: at + 30, Home: 0, End: series.length - 1 }[ev.key]
    if (to === undefined || ev.altKey || ev.ctrlKey || ev.metaKey) return
    ev.preventDefault()
    pick(to)
  })
  new ResizeObserver(entries => {
    const next = Math.round(entries[0].contentRect.width)
    if (next && next !== width) {
      width = next
      plot.replaceChildren(lineChart(series, at, width))
    }
  }).observe(plot)
  pick(at)
  return h('section', { class: 'panel net-card holding-chart', 'aria-label': 'Value over time' },
    h('div', { class: 'net-head' }, h('span', { class: 'net-title', text: 'Value' })), head, plot)
}

function lineChart(series, at, width) {
  const values = series.map(([, c]) => c)
  const [lo, hi, step] = scaleSpan(Math.min(0, ...values), Math.max(...values))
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
  // A step a day: a value holds until the next price or value.
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  parts.push(svg('path', { d: `${line} L${x(values.length - 1).toFixed(1)} ${y(Math.max(lo, 0))} L${x(0).toFixed(1)} ${y(Math.max(lo, 0))} Z`, class: 'net-area' }))
  parts.push(svg('path', { d: line, class: 'net-line' }))
  parts.push(svg('line', { x1: x(at), x2: x(at), y1: top, y2: bottom, class: 'net-cursor' }))
  parts.push(svg('circle', { cx: x(at), cy: y(values[at]), r: 6, class: 'net-dot-ring' }))
  parts.push(svg('circle', { cx: x(at), cy: y(values[at]), r: 4, class: 'net-dot' }))
  // Month names where months begin.
  const starts = series.map(([d], i) => [d, i]).filter(([d], i) => i > 0 && ymd(d).d === 1)
  const every = labelEvery(starts.length || 1, right - left, 34)
  starts.forEach(([d, i], j) => {
    if ((starts.length - 1 - j) % every !== 0) return
    const name = svg('text', { x: x(i), y: HEIGHT - 6, class: 'net-month' })
    name.textContent = MONTH_NAMES[ymd(d).m - 1].slice(0, 3)
    parts.push(name)
  })
  return svg('svg', { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, class: 'net-svg', 'aria-hidden': 'true' }, parts)
}

// ---- lots -------------------------------------------------------------------------------------

function lotsSection(x, book, t) {
  const w = S.wallet
  const lots = [...book.lotsOf(x.id)].reverse()
  return h('section', { class: 'holding-lots' },
    h('div', { class: 'pl-section' }, h('h2', { class: 'section-title', text: 'Lots' }),
      S.readOnly ? null : h('div', { class: 'holding-actions' },
        h('button', { class: 'pill', type: 'button', 'data-action': 'buy', title: 'Buy (B)', on: { click: () => lotSheet(x, null, false) } }, icon('plus', 'icon small'), h('span', { text: 'Buy' })),
        h('button', { class: 'pill', type: 'button', 'data-action': 'sell', title: 'Sell (S)', on: { click: () => lotSheet(x, null, true) } }, icon('minus', 'icon small'), h('span', { text: 'Sell' })))),
    lots.length ? h('div', { class: 'panel pl-list' }, lots.map(lot => {
      const units = lotUnits(lot)
      const sale = units.signum() < 0
      const bill = lot.billId === null || lot.billId === undefined ? null : w.billById.get(lot.billId)
      const account = w.accountById.get(lotAccountId(bill))
      return h('button', { class: 'pl-row holding-lot', type: 'button', 'data-lot': String(lot.id), disabled: !!S.readOnly, on: { click: () => lotSheet(x, lot) } },
        h('span', { class: 'holding-lot-day muted', text: dateText(lot.epochDay, t) }),
        h('span', { class: 'pl-row-label' },
          h('span', { class: 'holding-lot-units', text: `${sale ? 'Sell' : 'Buy'} ${unitsShown(units).replace(/^-/, '')}` }),
          account ? h('span', { class: 'muted small holding-lot-account', text: account.name.trim() }) : null),
        h('span', { class: 'pl-row-value pl-figure', text: shown(w.money(Math.abs(lot.cents), x.currency)) }))
    })) : null)
}

/**
 * The lot sheet (LotEditScreen): Buy or Sell, the date, the units, what they cost or made in the
 * holding's currency, and the account the money went through (or none). A new one is a purchase
 * unless [sale].
 */
function lotSheet(x, lot, sale = false) {
  const w = S.wallet
  const t = today()
  const bill = lot?.billId === null || lot?.billId === undefined ? null : w.billById.get(lot.billId)
  const d = {
    sale: lot ? lotUnits(lot).signum() < 0 : sale,
    day: lot?.epochDay ?? t,
    units: lot ? unitsText(lotUnits(lot)).replace(/^-/, '') : '',
    amount: lot ? amountText(w, Math.abs(lot.cents)) : '',
    accountId: lot ? lotAccountId(bill) : w.billStart().accountId // the bill editor's own start
  }
  if (d.accountId !== null && !w.accountById.has(d.accountId)) d.accountId = null
  const problem = h('div', { class: 'field-problem', role: 'alert' })
  const units = h('input', { class: 'field-input holding-units', type: 'text', inputmode: 'decimal', value: d.units, placeholder: '0', 'aria-label': 'Units', autocomplete: 'off', maxlength: '24', on: { input: ev => { d.units = ev.target.value } } })
  const symbol = w.symbol(x.currency)
  const amount = h('input', { class: 'pl-amount-field holding-amount', type: 'text', inputmode: 'decimal', value: d.amount, placeholder: '0', 'aria-label': 'Amount', autocomplete: 'off', maxlength: '24', on: { input: ev => { d.amount = ev.target.value } } })
  const body = h('div', { class: 'holding-lot-form' })
  const draw = () => body.replaceChildren(
    segmented([[false, 'Buy'], [true, 'Sell']], d.sale, v => { d.sale = v; draw() }, { label: 'Buy or sell', className: 'pl-tabs' }),
    h('label', { class: 'field' }, h('span', { class: 'field-label', text: x.symbol ? `Units of ${x.symbol}` : 'Units' }), units),
    h('label', { class: 'field' }, h('span', { class: 'field-label', text: d.sale ? 'Received' : 'Cost' }),
      h('span', { class: 'pl-amount-box' }, symbol ? h('span', { class: 'pl-amount-symbol', text: symbol }) : h('span', { class: 'pl-amount-symbol', text: x.currency }), amount)),
    h('div', { class: 'pl-list holding-lot-rows' },
      h('button', { class: 'pl-row', type: 'button', 'data-row': 'date', on: { click: async ev => {
        const day = await datePicker(ev.currentTarget, { day: d.day, firstDayOfWeek: w.settings.firstDayOfWeek, today: t })
        if (day !== null) { d.day = day; draw() }
      } } }, h('span', { class: 'pl-row-label', text: 'Date' }), h('span', { class: 'pl-row-value', text: dateText(d.day, t) }), icon('next', 'icon small muted')),
      h('button', { class: 'pl-row', type: 'button', 'data-row': 'account', on: { click: async () => {
        const picked = await accountDialog({ title: d.sale ? 'Into account' : 'From account', accounts: openAccounts(), selected: d.accountId, none: true })
        if (picked !== undefined) { d.accountId = picked; draw() }
      } } }, h('span', { class: 'pl-row-label', text: d.sale ? 'Into account' : 'From account' }),
      h('span', { class: 'pl-row-value', text: w.accountById.get(d.accountId)?.name?.trim() ?? 'None' }), icon('next', 'icon small muted'))),
    problem)
  draw()
  const save = async () => {
    const typed = parseUnits(d.units)
    if (!typed) { problem.textContent = 'Please enter the units'; units.focus(); return }
    const cents = d.amount.trim() ? parseAmount(w, d.amount, x.currency) : 0
    if (cents === null || cents < 0) { problem.textContent = 'Please enter the amount'; amount.focus(); return }
    s.close()
    // Its bill at the lot day's rate, as a bill's editor gives it (rates.js lotRate).
    const rate = x.currency === w.base || d.accountId === null ? null : await lotRate(x.currency, d.day, bill)
    const edit = { kind: 'lot.save', holdingId: x.id, sale: d.sale, epochDay: d.day, units: d.units, cents, accountId: d.accountId, at: Date.now(), shown: shownLedger(), ...(rate === null ? {} : { rate }) }
    if (lot) edit.id = lot.id
    if ((await write(edit)) !== null) toast(lot ? 'Saved' : d.sale ? 'Sale added' : 'Purchase added')
  }
  const s = sheet({
    title: lot ? 'Edit lot' : d.sale ? 'Sell' : 'Buy',
    size: 'small',
    className: 'holding-lot-sheet',
    body,
    actions: [
      lot ? { label: 'Delete', danger: true, run: async () => {
        s.close()
        if ((await write({ kind: 'lot.delete', id: lot.id })) !== null) toast('Lot deleted')
      } } : null,
      { label: 'Cancel', run: () => s.close() },
      { label: 'Save', primary: true, run: save }
    ].filter(Boolean)
  })
  requestAnimationFrame(() => (lot ? amount : units).focus())
}

// ---- values -----------------------------------------------------------------------------------

function valuesSection(x, book, t) {
  const w = S.wallet
  const values = [...book.valuesOf(x.id)].reverse()
  return h('section', { class: 'holding-values' },
    h('div', { class: 'pl-section' }, h('h2', { class: 'section-title', text: 'Values' }),
      S.readOnly ? null : h('div', { class: 'holding-actions' },
        h('button', { class: 'pill', type: 'button', 'data-action': 'value', title: 'Add value (N)', on: { click: () => valueSheet(x, null) } }, icon('plus', 'icon small'), h('span', { text: 'Add value' })))),
    values.length ? h('div', { class: 'panel pl-list' }, values.map(v => h('button', { class: 'pl-row holding-valuation', type: 'button', 'data-day': String(v.epochDay), disabled: !!S.readOnly, on: { click: () => valueSheet(x, v) } },
      h('span', { class: 'pl-row-label', text: dateText(v.epochDay, t) }),
      h('span', { class: 'pl-row-value pl-figure', text: shown(w.money(v.valueCents, x.currency)) })))) : null)
}

/** The value sheet (ValueEditScreen): what [x] was worth from a day on. */
function valueSheet(x, value) {
  const w = S.wallet
  const t = today()
  const d = { day: value?.epochDay ?? t }
  const problem = h('div', { class: 'field-problem', role: 'alert' })
  const symbol = w.symbol(x.currency)
  const amount = h('input', { class: 'pl-amount-field holding-amount', type: 'text', inputmode: 'decimal', value: value ? amountText(w, value.valueCents) : '', placeholder: '0', 'aria-label': 'Value', autocomplete: 'off', maxlength: '24' })
  const dateRow = h('button', { class: 'pl-row', type: 'button', 'data-row': 'date' })
  const drawDate = () => dateRow.replaceChildren(h('span', { class: 'pl-row-label', text: 'Date' }), h('span', { class: 'pl-row-value', text: dateText(d.day, t) }), icon('next', 'icon small muted'))
  dateRow.addEventListener('click', async () => {
    const day = await datePicker(dateRow, { day: d.day, firstDayOfWeek: w.settings.firstDayOfWeek, today: t })
    if (day !== null) { d.day = day; drawDate() }
  })
  drawDate()
  const s = sheet({
    title: value ? 'Edit value' : 'Add value',
    size: 'small',
    className: 'holding-value-sheet',
    body: [h('label', { class: 'pl-amount-box' }, h('span', { class: 'pl-amount-symbol', text: symbol || x.currency }), amount), h('div', { class: 'pl-list holding-lot-rows' }, dateRow), problem],
    actions: [
      value ? { label: 'Delete', danger: true, run: async () => {
        s.close()
        if ((await write({ kind: 'valuation.delete', holdingId: x.id, epochDay: value.epochDay })) !== null) toast('Value deleted')
      } } : null,
      { label: 'Cancel', run: () => s.close() },
      { label: 'Save', primary: true, run: async () => {
        const cents = parseAmount(w, amount.value.trim(), x.currency)
        if (cents === null || !amount.value.trim()) { problem.textContent = 'Please enter the value'; amount.focus(); return }
        s.close()
        if ((await write({ kind: 'valuation.save', holdingId: x.id, epochDay: d.day, valueCents: cents, was: value?.epochDay ?? null })) !== null) toast('Saved')
      } }
    ].filter(Boolean)
  })
  requestAnimationFrame(() => amount.select())
}

// ---- New and Edit holding ---------------------------------------------------------------------

function editView(id) {
  const w = S.wallet
  const existing = id === null ? null : w.holdings.find(r => r.id === id) ?? null
  if (id !== null && !existing) return h('div', { class: 'account' }, pageHead({ title: 'Holding', back: '#/holdings' }), emptyNote('This holding no longer exists'))
  const back = existing ? `#/holdings/${existing.id}` : '#/holdings'
  const t = today()
  const d = draftOf('holdings', existing ? `holdings/${existing.id}/edit` : 'holdings/new', () => ({
    kind: existing?.kind ?? 0,
    name: existing?.name ?? '',
    symbol: existing?.symbol ?? '',
    currency: existing?.currency ?? w.base,
    currencyPicked: !!existing,
    includeInTotal: existing?.includeInTotal ?? true,
    note: existing?.note ?? '',
    value: ''
  }))
  const book = bookOf(w)
  const hasLots = existing ? book.lotsOf(existing.id).length > 0 : false
  const hasValues = existing ? book.valuesOf(existing.id).length > 0 : false
  const allowed = kind => !(hasLots && !priced(kind)) && !(hasValues && priced(kind))
  const set = changed => { Object.assign(d, changed); render() }
  const name = h('input', { class: 'field-input pl-name', type: 'text', value: d.name, placeholder: 'Name', 'aria-label': 'Name', maxlength: '60', 'data-focus': 'holding-name', on: { input: ev => { d.name = ev.target.value } } })
  const isPriced = priced(d.kind)
  const symbolLine = h('div', { class: 'holding-symbol-line small' })
  const drawSymbolLine = () => {
    const s = cleanSymbol(d.symbol)
    const p = validSymbol(s) ? book.latestPrice(s) : null
    symbolLine.className = `holding-symbol-line small ${!s ? '' : !validSymbol(s) ? 'expense' : p ? 'muted' : 'amber'}`
    symbolLine.textContent = !s ? '' : !validSymbol(s) ? 'Not a symbol' : p ? priceText(p, t) : 'No price'
  }
  drawSymbolLine()
  const symbol = isPriced ? h('input', { class: 'field-input holding-symbol', type: 'text', value: d.symbol, placeholder: 'VAS.AX', 'aria-label': 'Symbol', maxlength: '20', autocapitalize: 'characters', spellcheck: 'false', 'data-focus': 'holding-symbol', on: {
    input: ev => { d.symbol = ev.target.value; drawSymbolLine() },
    change: () => {
      // A symbol with prices brings their currency, unless one was picked.
      const p = validSymbol(cleanSymbol(d.symbol)) ? book.latestPrice(cleanSymbol(d.symbol)) : null
      if (p && !d.currencyPicked && p.currency !== d.currency && w.currencyChoices().includes(p.currency)) set({ currency: p.currency })
    }
  } }) : null
  const note = h('textarea', { class: 'field-input pl-notes', placeholder: 'Notes', 'aria-label': 'Notes', rows: '3', maxlength: '500', 'data-focus': 'holding-note', on: { input: ev => { d.note = ev.target.value } } })
  note.value = d.note
  const valueInput = !existing && !isPriced ? h('input', { class: 'pl-amount-input', type: 'text', inputmode: 'decimal', value: d.value, placeholder: '0', 'aria-label': 'Value', autocomplete: 'off', maxlength: '24', 'data-focus': 'holding-value', on: { input: ev => { d.value = ev.target.value } } }) : null
  const kinds = h('div', { class: 'holding-kinds', role: 'radiogroup', 'aria-label': 'Kind' }, KINDS.map(([kind, label, glyphText]) => h('button', {
    class: `holding-kind${kind === d.kind ? ' on' : ''}`,
    type: 'button',
    role: 'radio',
    'aria-checked': String(kind === d.kind),
    'data-kind': String(kind),
    disabled: !allowed(kind),
    on: { click: () => set({ kind }) }
  }, bubble(glyphText, 40), h('span', { text: label }))))
  const form = h('div', { class: 'panel pl-form holding-form' },
    kinds,
    h('div', { class: 'pl-name-line' }, bubble(kindIcon(d.kind), 52), name),
    isPriced ? h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Symbol' }), symbol, symbolLine) : null,
    valueInput ? h('label', { class: 'pl-amount' }, h('span', { class: 'pl-row-label', text: 'Value' }),
      h('span', { class: 'pl-amount-line' }, h('span', { class: 'pl-amount-symbol', text: w.symbol(d.currency) || d.currency }), valueInput)) : null,
    h('div', { class: 'pl-list' },
      h('button', { class: 'pl-row', type: 'button', 'data-row': 'currency', on: { click: async () => {
        const picked = await currencyDialog(d.currency)
        if (picked !== undefined) set({ currency: picked, currencyPicked: true })
      } } }, h('span', { class: 'pl-row-label', text: 'Currency' }), h('span', { class: 'pl-row-value', text: currencyLabel(d.currency) }), icon('next', 'icon small muted')),
      h('div', { class: 'pl-row', 'data-row': 'total' }, h('span', { class: 'pl-row-label', text: 'Count in net assets' }),
        toggle(d.includeInTotal, on => { d.includeInTotal = on; render() }, 'Count in net assets'))),
    note)
  return h('div', { class: 'pl-page pl-editor holding-editor', 'data-editor': 'holding' },
    pageHead({ title: existing ? 'Edit holding' : 'New holding', back }),
    h('div', { class: 'pl-cols single' }, h('div', { class: 'pl-col' }, form)),
    editorFoot(back, () => saveHolding(d, existing), d.saving))
}

async function saveHolding(d, existing) {
  if (d.saving || S.readOnly) return
  const w = S.wallet
  if (!d.name.trim()) return toast('Please enter a name')
  const isPriced = priced(d.kind)
  const symbol = cleanSymbol(d.symbol)
  if (isPriced && !validSymbol(symbol)) return toast('Please enter a symbol')
  const holding = { name: d.name.trim(), kind: d.kind, symbol: isPriced ? symbol : '', currency: d.currency, includeInTotal: d.includeInTotal, note: d.note.trim() }
  const edit = { kind: 'holding.save', holding }
  if (existing) edit.id = existing.id
  if (!existing && !isPriced && d.value.trim()) {
    const cents = parseAmount(w, d.value, d.currency)
    if (cents === null) return toast('Please enter the value')
    edit.value = { epochDay: today(), valueCents: cents }
  }
  d.saving = true
  render()
  const id = await write(edit, { quiet: true })
  d.saving = false
  if (id === null) return render()
  uiOf('holdings').draft = null
  toast(existing ? 'Saved' : 'Holding added')
  go(`#/holdings/${existing ? existing.id : id}`)
}

// ---- a lot's transfer, opened from a list -----------------------------------------------------

/**
 * Opens the lot [billId] recorded, on its holding's page, in place of the bill editor: such a transfer
 * has one side by design, which the bill editor can't save. True when [billId] is a lot's.
 */
export function openLotOf(billId) {
  const found = lotOfBill(S.wallet, billId)
  if (!found) return false
  ui().openLot = found.lot.id
  go(`#/holdings/${found.holding.id}`)
  return true
}

// ---- routes and keys ----------------------------------------------------------------------------

function holdingsView(args) {
  if (args[0] === 'new') return editView(null)
  const id = Number(args[0])
  if (args[0] !== undefined && Number.isSafeInteger(id)) return args[1] === 'edit' ? editView(id) : holdingView(id)
  return listView()
}

pageKeys('holdings', (ev, args) => {
  if (args[0] === 'new' || args[1] === 'edit') {
    const d = uiOf('holdings').draft
    if (!isSave(ev) || !d) return false
    document.activeElement?.dispatchEvent(new Event('change', { bubbles: true }))
    saveHolding(d, args[0] === 'new' ? null : S.wallet.holdings.find(r => r.id === Number(args[0])) ?? null)
    return true
  }
  if (S.readOnly) return false
  const x = args[0] ? S.wallet.holdings.find(r => r.id === Number(args[0])) : null
  if (!x) {
    if (!isNew(ev)) return false
    go('#/holdings/new')
    return true
  }
  if (isLetter(ev, 'e')) { go(`#/holdings/${x.id}/edit`); return true }
  if (priced(x.kind) && (isNew(ev) || isLetter(ev, 'b'))) { lotSheet(x, null, false); return true }
  if (priced(x.kind) && isLetter(ev, 's')) { lotSheet(x, null, true); return true }
  if (!priced(x.kind) && isNew(ev)) { valueSheet(x, null); return true }
  return false
})

export const routes = {
  holdings: { nav: 'accounts', title: 'Holdings', view: holdingsView }
}

