// Currencies and exchange rates (ui/Assist.kt's CurrenciesScreen) and the Exchange Rate converter
// (ExchangeScreen). The base currency, then each billing currency with what one unit is in the base:
// added from the full list with its rate typed, its rate changed, removed unless something is kept in
// it, and dragged into order. Changing the base rewrites every rate, bill and budget as the phone's
// Rebased.of does. Rates come from the page's own server each day (docs/next.md part 2, rates.js):
// Automatic turns that on or off, a rate typed is kept by hand (Manual) until given back, and each
// currency has its own page with its rate over 30 days, a year or every day the server has.

import { anyLayer, confirmDialog, emptyNote, listGroup, listRow, menu, segmented, sheet } from '../components.js'
import { problemText } from '../lib/api.js'
import { CURRENCIES, currencyName, currencySymbol, flag, moneyFormat } from '../lib/money.js'
import { dateText, shortDay, timeText } from '../lib/periods.js'
import { automatic, CHART_SPANS, chartRange, manualRates, seriesChange, withManual } from '../lib/rates.js'
import { converted, currencyInUse, parseRate, rateInput, rateText } from '../lib/settings.js'
import { book, updateRates } from '../rates.js'
import { go, readOnlyNow, render, S, today, uiOf, write } from '../state.js'
import { glyph, h, icon, toast } from '../ui.js'
import { rateChart } from './rate-chart.js'
import { moved, onMenu, settingsPage, sideCard, sortable, switchRow, valueRow } from './settings.js'

const ALL = Object.keys(CURRENCIES)

/** A currency's flag at [size] px, as the phone's lists show it. */
export const flagOf = (code, size = 26) => h('span', { class: 'flag' }, glyph(`e:${flag(code)}`, size))

// ---- dialogs ------------------------------------------------------------------------------------

/**
 * The phone's OptionDialog over every currency, with a search field: typing narrows the list, the
 * arrows move through it and Enter takes the first. Resolves the code, or undefined when closed.
 */
export function currencyPicker({ title, codes = ALL, selected = null }) {
  return new Promise(resolve => {
    let answer
    const search = h('input', { class: 'field-input', type: 'search', placeholder: 'Search', 'aria-label': 'Search currencies', maxlength: '30' })
    const list = h('div', { class: 'choice-list currency-list', role: 'listbox', 'aria-label': title })
    const s = sheet({ title, size: 'medium', className: 'currency-sheet', body: [search, list], onClose: () => resolve(answer) })
    const pick = code => {
      answer = code
      s.close()
    }
    const draw = () => {
      const q = search.value.trim().toLowerCase()
      const shown = codes.filter(c => !q || c.toLowerCase().includes(q) || currencyName(c).toLowerCase().includes(q))
      list.replaceChildren(...shown.map(code => h('button', {
        class: `choice${code === selected ? ' on' : ''}`,
        type: 'button',
        role: 'option',
        'aria-selected': String(code === selected),
        'data-code': code,
        on: { click: () => pick(code) }
      }, flagOf(code, 24), h('span', { class: 'choice-code', text: code }), h('span', { class: 'choice-label', text: currencyName(code) }),
      h('span', { class: 'choice-detail', text: currencySymbol(code) }), code === selected ? icon('check', 'icon small accent-text') : h('span', { class: 'check-gap' }))))
    }
    search.addEventListener('input', draw)
    search.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        // Taken here alone: the dialog that follows (a rate, a question) must not see it too.
        ev.preventDefault()
        ev.stopPropagation()
        const first = list.querySelector('.choice')
        if (first) pick(first.dataset.code)
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault()
        list.querySelector('.choice')?.focus()
      }
    })
    list.addEventListener('keydown', ev => {
      if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return
      ev.preventDefault()
      const items = [...list.querySelectorAll('.choice')]
      const at = items.indexOf(document.activeElement)
      if (ev.key === 'ArrowUp' && at <= 0) search.focus()
      else items[Math.min(items.length - 1, at + (ev.key === 'ArrowDown' ? 1 : -1))]?.focus()
    })
    draw()
    requestAnimationFrame(() => list.querySelector('.choice.on')?.scrollIntoView({ block: 'center' }))
  })
}

/**
 * "1 USD in AUD": the rate typed, as the phone's InputDialog and its edit card take it (a comma is a
 * point). With [onRemove], the edit card's Remove too. [suggested], a promise of the server's rate
 * today, fills the field once it comes if nothing was typed yet. Resolves the rate, or null.
 */
function rateDialog(code, value = '', onRemove = null, suggested = null) {
  return new Promise(resolve => {
    let answer = null
    const base = S.wallet.base
    const input = h('input', { class: 'field-input rate-input', type: 'text', inputmode: 'decimal', value, 'aria-label': `1 ${code} in ${base}`, maxlength: '24' })
    const problem = h('div', { class: 'field-problem', role: 'alert' })
    const s = sheet({
      title: `1 ${code} in ${base}`,
      size: 'small',
      className: 'rate-sheet',
      body: [h('div', { class: 'rate-line' }, flagOf(code, 30), input, h('span', { class: 'rate-base', text: base })), problem],
      actions: [
        onRemove ? { label: 'Remove', danger: true, run: () => { s.close(); onRemove() } } : { label: 'Cancel', run: () => s.close() },
        {
          label: onRemove ? 'Save' : 'Add',
          primary: true,
          run: () => {
            const rate = parseRate(input.value)
            if (rate === null) {
              problem.textContent = 'Please enter a rate'
              input.focus()
              return
            }
            answer = rate
            s.close()
          }
        }
      ],
      onClose: () => resolve(answer)
    })
    // The rate shown is selected to be typed over, unless typing has already begun.
    requestAnimationFrame(() => { if (input.value === value) input.select() })
    suggested?.then(rate => {
      if (rate === null || input.value !== value || !input.isConnected) return
      input.value = rateInput(rate)
      if (document.activeElement === input) input.select()
    })
  })
}

/** The server's rate of [code] today in the base, or null without one. */
async function serverRate(code) {
  try {
    return (await book.day(S.wallet.base, today(), [code]))?.rates?.[code] ?? null
  } catch {
    return null
  }
}

/**
 * A new currency's rate: the server's when it is kept as offered, so it follows the server (rate.auto);
 * one typed otherwise, kept by hand (rate.typed).
 */
async function askRate(code) {
  const offered = serverRate(code)
  const rate = await rateDialog(code, '', null, offered)
  if (rate === null) return null
  return write({ kind: rate === (await offered) ? 'rate.auto' : 'rate.typed', code, rate })
}

// ---- what the rows do ---------------------------------------------------------------------------

async function addCurrency() {
  if (readOnlyNow()) return
  const w = S.wallet
  const taken = new Set([w.base, ...w.rates.map(r => r.code)])
  const code = await currencyPicker({ title: 'Add currency', codes: ALL.filter(c => !taken.has(c)) })
  if (!code) return
  askRate(code)
}

/** A rate for [code] typed and kept, as adding a currency does once it is picked. */
export async function addRateFor(code) {
  if (readOnlyNow()) return
  return askRate(code)
}

/** A rate typed over the one kept: from now on kept by hand, which the daily update leaves alone. */
async function editRate(r) {
  if (readOnlyNow()) return
  const rate = await rateDialog(r.code, rateInput(r.rate), () => removeRate(r))
  if (rate !== null && rate !== r.rate) write({ kind: 'rate.typed', code: r.code, rate })
}

/**
 * [code] kept by hand ([on]), or following the server again, with today's rate from it at once when
 * the server has one (rate.auto).
 */
async function setManual(code, on) {
  if (readOnlyNow()) return
  const w = S.wallet
  if (on) return write({ kind: 'settings', changed: { ratesManual: withManual(w.settings.ratesManual, code, true) } })
  const rate = await serverRate(code)
  return write(rate === null ? { kind: 'rate.auto', code } : { kind: 'rate.auto', code, rate })
}

/** Rates updating by themselves, or not; switched on, today's come at once. */
async function setAuto(on) {
  if (readOnlyNow()) return
  if ((await write({ kind: 'settings', changed: { ratesAuto: on } })) !== null && on) updateRates({ force: true })
}

/** The refresh button: today's rates now, but for those kept by hand. */
async function refreshRates() {
  if (readOnlyNow()) return
  toast((await updateRates({ force: true })) ? 'Rates updated' : 'No rates from the server')
}

/** Taken away at once, as the phone's swipe does, with Undo putting it back where it was. */
async function removeRate(r) {
  const w = S.wallet
  if (currencyInUse(w, r.code)) {
    toast(`${r.code} is in use, so it cannot be removed`)
    return
  }
  const order = w.rates.map(x => x.code)
  if (await write({ kind: 'rate.delete', code: r.code })) {
    if (location.hash === `#/currency/${r.code}`) go('#/currencies')
    toast(`${r.code} removed`, {
      label: 'Undo',
      run: async () => {
        if (await write({ kind: 'rate.save', code: r.code, rate: r.rate }, { quiet: true })) write({ kind: 'rate.reorder', codes: order })
      }
    })
  }
}

const reorder = codes => write({ kind: 'rate.reorder', codes })

/**
 * The phone's confirm, worded as it is. A currency without a rate can't be the base; where the phone
 * only says so, the page goes on to ask for its rate.
 */
async function changeBase(code) {
  const w = S.wallet
  if (code === w.base) return
  if (w.knownRate(code) === null) {
    const add = await confirmDialog({ title: `Change base currency to ${code}?`, text: `Add ${code} as a billing currency with a rate first, so totals can be converted.`, confirm: 'Add rate', danger: false })
    if (!add) return
    const rate = await rateDialog(code)
    if (rate === null || !(await write({ kind: 'rate.save', code, rate }))) return
  }
  const sure = await confirmDialog({ title: `Change base currency to ${code}?`, text: `Every total and budget will be shown in ${code}, using today's rate between the two.`, confirm: 'Change', danger: false })
  if (sure) write({ kind: 'base.change', code })
}

async function pickBase() {
  if (readOnlyNow()) return
  const code = await currencyPicker({ title: 'Base currency', selected: S.wallet.base })
  if (code) changeBase(code)
}

function rateMenu(r, at) {
  const w = S.wallet
  const codes = w.rates.map(x => x.code)
  const up = moved(codes, r.code, -1)
  const down = moved(codes, r.code, 1)
  const manual = manualRates(w.settings).has(r.code)
  menu(at, [
    { label: 'Change rate', icon: 'edit', run: () => editRate(r) },
    ...(w.settings.ratesAuto !== false ? [{ label: manual ? 'Automatic' : 'Manual', icon: manual ? 'history' : 'pin', run: () => setManual(r.code, !manual) }] : []),
    { label: 'Move up', icon: 'up', disabled: !up, run: () => reorder(up) },
    { label: 'Move down', icon: 'down', disabled: !down, run: () => reorder(down) },
    { label: 'Make base currency', icon: 'swap', run: () => changeBase(r.code) },
    null,
    { label: 'Remove', icon: 'trash', danger: true, run: () => removeRate(r) }
  ])
}

// ---- Currencies ---------------------------------------------------------------------------------

function rateRow(w, r) {
  const codes = w.rates.map(x => x.code)
  const main = h('button', {
    class: 'rate-main',
    type: 'button',
    'data-focus': `rate-${r.code}`,
    on: {
      click: () => go(`#/currency/${r.code}`),
      keydown: ev => {
        // Alt+Up and Alt+Down move it, as dragging does.
        if (ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
          ev.preventDefault()
          const order = moved(codes, r.code, ev.key === 'ArrowUp' ? -1 : 1)
          if (order) reorder(order)
        }
      }
    }
  }, flagOf(r.code), h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: `${r.code} ${currencySymbol(r.code)}` }), h('span', { class: 'row-sub', text: currencyName(r.code) })),
  w.settings.ratesAuto !== false && !automatic(w.settings, r.code) ? h('span', { class: 'manual-mark', text: 'Manual' }) : null,
  h('span', { class: 'rate-value', text: `${rateText(r.rate)} ${w.base}` }))
  const row = h('div', { class: 'rate-row', 'data-key': r.code },
    h('span', { class: 'drag-handle', title: 'Drag to reorder' }, icon('drag', 'icon small')),
    main,
    h('button', { class: 'icon-button row-more', type: 'button', 'aria-label': `${r.code} actions`, title: 'More', on: { click: ev => { if (!readOnlyNow()) rateMenu(r, ev.currentTarget) } } }, icon('more', 'icon small')))
  return onMenu(row, at => rateMenu(r, at))
}

function currenciesView() {
  const w = S.wallet
  const base = listGroup(null, [listRow({
    icon: flagOf(w.base, 30),
    title: 'Base currency',
    detail: currencyName(w.base),
    value: `${w.base} ${currencySymbol(w.base)}`,
    onClick: pickBase,
    attrs: { 'data-row': 'base' }
  }), switchRow('Automatic', w.settings.ratesAuto !== false, setAuto, { detail: updatedText(w) })])
  const list = h('div', { class: 'panel rate-list', role: 'list', 'aria-label': 'Billing currencies' }, w.rates.map(r => rateRow(w, r)))
  sortable(list, { onOrder: reorder })
  const billing = h('section', { class: 'list-group' }, h('h2', { class: 'section-title', text: 'Billing currencies' }),
    w.rates.length ? list : h('div', { class: 'panel empty', text: 'None yet' }))
  return settingsPage('currencies', {
    title: 'Currencies',
    back: '#/mine',
    actions: [h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Add currency', title: 'Add currency', 'data-add': '', on: { click: addCurrency } }, icon('plus'))]
  }, [base, billing], sideCard('Exchange Rate', converter(w, true)))
}

// ---- Exchange Rate ------------------------------------------------------------------------------

/**
 * One field per currency (the base, then the billing ones): typing in one works out every other at
 * the rates kept, in the owner's number format, as ExchangeScreen's converted() does.
 */
function converter(w, compact = false) {
  const state = uiOf('exchange', () => ({ active: null, text: '100' }))
  if (state.active === null || !w.currencyChoices().includes(state.active)) state.active = w.base
  const format = moneyFormat(w.settings.separators, w.settings.decimals)
  const rateOf = code => w.rate(code)
  const valueOf = code => (code === state.active ? state.text : converted(state.text, state.active, code, rateOf, format))
  const inputs = []
  const rows = w.currencyChoices().map(code => {
    const input = h('input', {
      class: 'field-input convert-input',
      type: 'text',
      inputmode: 'decimal',
      value: valueOf(code),
      'aria-label': code,
      maxlength: '24',
      'data-code': code,
      'data-focus': `convert-${compact ? 'side' : 'page'}-${code}`,
      on: {
        input: ev => {
          state.active = code
          state.text = ev.target.value
          for (const other of inputs) if (other !== ev.target) other.value = valueOf(other.dataset.code)
        }
      }
    })
    inputs.push(input)
    return h('label', { class: `convert-row${compact ? '' : ' panel'}` }, flagOf(code, compact ? 24 : 28),
      h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: code }), h('span', { class: 'row-sub', text: currencyName(code) })), input)
  })
  return h('div', { class: `converter${compact ? ' compact' : ''}` }, rows)
}

/** "Updated Dec 17 08:12": when the copy's rates last came from the server, or null before they have. */
function updatedText(w) {
  const updated = Number(w.settings.ratesUpdatedAt) || 0
  if (updated <= 0) return null
  const d = new Date(updated)
  const day = Math.floor((updated - d.getTimezoneOffset() * 60000) / 86400000)
  return `Updated ${shortDay(day)} ${timeText(d.getHours() * 60 + d.getMinutes())}`
}

function exchangeView() {
  const w = S.wallet
  const text = updatedText(w)
  const stamp = text ? h('p', { class: 'muted small exchange-stamp', text }) : null
  return settingsPage('exchange', {
    title: 'Exchange Rate',
    back: '#/mine',
    actions: [
      h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Refresh rates', title: 'Refresh rates', 'data-refresh': '', on: { click: refreshRates } }, icon('history')),
      h('a', { class: 'icon-button', href: '#/currencies', 'aria-label': 'Currencies', title: 'Currencies' }, icon('edit'))
    ]
  }, [converter(w), stamp])
}

// ---- a currency's page --------------------------------------------------------------------------

/** The rate of [code] in [w]'s base over the span chosen, loaded once a day per span and drawn again when it comes. */
function seriesFor(w, code, span) {
  const state = uiOf('currency', () => ({ span: 'year', pinned: null, series: new Map() }))
  const t = today()
  const key = `${w.base}|${code}|${span}|${t}`
  let found = state.series.get(key)
  if (!found) {
    found = { status: 'loading', points: [] }
    state.series.set(key, found)
    const { from, to } = chartRange(span, t)
    book.series(w.base, code, from, to).then(points => {
      state.series.set(key, { status: 'ok', points })
    }, err => {
      state.series.set(key, { status: 'failed', points: [], text: problemText(err) })
    }).then(() => {
      if (location.hash === `#/currency/${code}` && !S.editor && !anyLayer()) render()
    })
  }
  return found
}

/** "+2.9%", "−0.4%", "0.0%": a change to one decimal, and which way it went once rounded. */
function percentOf(fraction) {
  const pct = Math.round(fraction * 1000) / 10
  return { text: `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(1)}%`, way: pct > 0 ? ' up' : pct < 0 ? ' down' : '' }
}

/** #/currency/USD: the rate today and over time, the rate kept, Manual, and the rest of the row's menu. */
function currencyView([code]) {
  const w = S.wallet
  const row = w.rates.find(r => r.code === code)
  if (!row || code === w.base) return settingsPage('currency', { title: code ?? 'Currency', back: '#/currencies' }, [emptyNote('Not a billing currency')])
  const state = uiOf('currency', () => ({ span: 'year', pinned: null, series: new Map() }))
  if (state.code !== code) {
    state.code = code
    state.pinned = null
  }
  const found = seriesFor(w, code, state.span)
  const points = found.points
  const t = today()
  const rateFigure = h('div', { class: 'rate-figure' })
  const dayFigure = h('div', { class: 'rate-day muted' })
  const show = i => {
    const p = points[i] ?? null
    rateFigure.textContent = p ? `${rateText(p.rate)} ${w.base}` : `${rateText(row.rate)} ${w.base}`
    dayFigure.textContent = p ? dateText(p.day, t) : ''
  }
  const change = seriesChange(points)
  const head = h('div', { class: 'panel currency-head' },
    h('div', { class: 'currency-name' }, flagOf(code, 34), h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: `1 ${code}` }), h('span', { class: 'row-sub', text: currencyName(code) }))),
    h('div', { class: 'currency-figures' }, rateFigure, h('div', { class: 'rate-sub' }, dayFigure,
      change === null ? null : h('span', { class: `rate-change${percentOf(change).way}`, text: percentOf(change).text, title: 'Change' }))))
  const spans = segmented(CHART_SPANS, state.span, v => {
    state.span = v
    state.pinned = null
    render()
  }, { label: 'Span', className: 'rate-spans' })
  let chart
  if (found.status === 'loading') chart = h('div', { class: 'panel rate-chart-card loading' }, h('span', { class: 'spinner' }))
  else if (found.status === 'failed') chart = emptyNote(found.text)
  else if (!points.length) chart = emptyNote('None yet')
  else {
    chart = h('div', { class: 'panel rate-chart-card' }, rateChart({
      points,
      span: state.span,
      pinned: () => state.pinned,
      pin: i => { state.pinned = i },
      show,
      valueText: i => `${dateText(points[i].day, t)}: ${rateText(points[i].rate)} ${w.base}`
    }))
  }
  show(points.length ? points.length - 1 : -1)
  const auto = w.settings.ratesAuto !== false
  const manual = manualRates(w.settings).has(code)
  const kept = listGroup(null, [
    valueRow('Rate', `${rateText(row.rate)} ${w.base}`, () => editRate(row), { attrs: { 'data-row': 'rate' } }),
    auto ? switchRow('Manual', manual, v => setManual(code, v)) : null,
    listRow({ title: 'Make base currency', onClick: () => { if (!readOnlyNow()) changeBase(code) }, attrs: { 'data-row': 'make-base' } }),
    listRow({ title: 'Remove', danger: true, onClick: async () => { if (!readOnlyNow()) await removeRate(row) }, attrs: { 'data-row': 'remove' } })
  ])
  return settingsPage('currency', { title: code, back: '#/currencies' }, [head, spans, chart], kept)
}

export const routes = {
  'currencies': { nav: 'mine', title: 'Currencies and exchange rates', view: currenciesView },
  'currency': { nav: 'mine', title: 'Currency', view: currencyView },
  'exchange': { nav: 'mine', title: 'Exchange Rate', view: exchangeView }
}
