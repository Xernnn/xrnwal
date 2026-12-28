// Appearance, Start of Month, Balance Carryover and Preference Settings with its Card Type and Colors
// pages (ui/Assist.kt's AppearanceScreen, StartOfMonthScreen, CarryoverScreen, PreferencesScreen,
// CardStyleScreen, ColorsScreen), each change through the settings edit, previewed beside the list in
// the owner's own formats. The light or dark look is this laptop's own; the phone keeps its own.
// Also the pieces the other settings pages share: switch rows, choice rows, the two-column frame,
// right-click menus and dragging rows into order.

import { chooseDialog, colourGrid, dayCells, listGroup, listRow, pageHead, sheet, toggle, weekdayNames } from '../components.js'
import { words } from '../lib/colour.js'
import { money as moneyText, moneyFormat } from '../lib/money.js'
import { fyLabel, fyOf, fyRange, LONG_MONTHS, MONTH_NAMES, monthOf, monthRange, shortDay, timeText, ymd } from '../lib/periods.js'
import { BELONGING_LABELS, DECIMAL_LABELS, DEFAULT_EXPENSE, DEFAULT_INCOME, monthPreview, SEPARATOR_LABELS, SWATCHES, WEEKDAY_LONG, WEEKEND_LABELS } from '../lib/settings.js'
import { billDay, carriedBalance, totals } from '../lib/wallet.js'
import { ACCENT_NAMES, ACCENTS, arrows, go, render, S, setLocal, shownLedger, theme, themeChoice, today, write } from '../state.js'
import { bubble, h, icon, ring } from '../ui.js'

// ---- shared with the other settings pages ------------------------------------------------------

/** A synced setting changed, as the phone's store.update does: through the settings edit. */
export const setSettings = changed => write({ kind: 'settings', changed })

/** A row with a switch at its end; a click anywhere on it flips it. */
export function switchRow(title, on, onChange, { detail = null, icon: lead = null } = {}) {
  return listRow({ icon: lead, title, detail, end: toggle(on, v => onChange(v), title), className: 'switch-row', attrs: { on: { click: () => onChange(!on) }, 'data-switch': title } })
}

/** A row naming its value, which opens [pick]. */
export const valueRow = (title, value, pick, extra = {}) => listRow({ title, value, onClick: pick, ...extra })

/** A settings page: its head, then [main] beside [side] where the window is wide enough. */
export function settingsPage(cls, head, main, side = null) {
  return h('div', { class: `set-page ${cls}` }, pageHead(head),
    side ? h('div', { class: 'set-grid' }, h('div', { class: 'set-main' }, main), h('aside', { class: 'set-side' }, side)) : h('div', { class: 'set-main set-single' }, main))
}

/** A card with a small title over it, for the side column. */
export const sideCard = (title, ...body) => h('section', { class: 'side-card' }, title ? h('h2', { class: 'section-title', text: title }) : null, h('div', { class: 'panel side-panel' }, body.flat(Infinity)))

/**
 * Rows of [list] dragged into order by their [handle] (as the phone's held drag): the row follows the
 * pointer and the others make room; [onOrder] gets the rows' keys in their new order.
 */
export function sortable(list, { item = '[data-key]', handle = '.drag-handle', onOrder }) {
  list.addEventListener('pointerdown', ev => {
    const grip = ev.target.closest(handle)
    const row = grip?.closest(item)
    if (!row || ev.button !== 0 || S.readOnly) return
    ev.preventDefault()
    const rows = [...list.querySelectorAll(item)]
    const from = rows.indexOf(row)
    const boxes = rows.map(r => r.getBoundingClientRect())
    const step = rows.length > 1 ? boxes[1].top - boxes[0].top : boxes[0].height
    const startY = ev.clientY
    let to = from
    row.classList.add('dragging')
    list.classList.add('sorting')
    const move = e => {
      const dy = e.clientY - startY
      row.style.setProperty('transform', `translateY(${dy}px)`)
      const mid = boxes[from].top + boxes[from].height / 2 + dy
      to = rows.filter((r, i) => i !== from && boxes[i].top + boxes[i].height / 2 < mid).length
      rows.forEach((r, i) => {
        if (i === from) return
        const shift = from < to && i > from && i <= to ? -step : from > to && i >= to && i < from ? step : 0
        if (shift) r.style.setProperty('transform', `translateY(${shift}px)`)
        else r.style.removeProperty('transform')
      })
    }
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      rows.forEach(r => r.style.removeProperty('transform'))
      row.classList.remove('dragging')
      list.classList.remove('sorting')
      if (to === from) return
      const keys = rows.map(r => r.dataset.key)
      const [one] = keys.splice(from, 1)
      keys.splice(to, 0, one)
      onOrder(keys)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  })
}

/** [keys] with [key] moved [by] places, or null when it can't go further. */
export function moved(keys, key, by) {
  const at = keys.indexOf(key)
  const to = at + by
  if (at < 0 || to < 0 || to >= keys.length) return null
  const out = [...keys]
  out.splice(at, 1)
  out.splice(to, 0, key)
  return out
}

/** Right-click, the menu key or Shift+F10 on [el] opens [open](at), as holding it does on the phone. */
export function onMenu(el, open) {
  el.addEventListener('contextmenu', ev => {
    ev.preventDefault()
    if (!S.readOnly) open({ x: ev.clientX, y: ev.clientY })
  })
  el.addEventListener('keydown', ev => {
    if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) {
      ev.preventDefault()
      if (!S.readOnly) open(el)
    }
  })
  return el
}

// ---- figures as the owner sees them -------------------------------------------------------------

/** Expenses, Income and Balance as Home has them this month, on the ledger it shows. */
function homeFigures(w = S.wallet) {
  const t = today()
  const p = w.home(monthOf(t, w.rules), shownLedger(), t)
  return { expense: p.expense, income: p.income, balance: p.balance }
}

/** The card Home shows its figures on, in [style] (1 to 4), as the Card Type page shows each. */
export function summaryPreview(style, figures, w = S.wallet) {
  const a = arrows(w.settings)
  const list = [['Expenses', w.money(figures.expense), a.expense, 'expense-arrow'], ['Income', w.money(figures.income), a.income, 'income-arrow'], ['Balance', w.money(figures.balance), null, null]]
  const label = ([name, , arrow, cls]) => h('span', { class: 'sp-label' }, arrow ? h('span', { class: `arrow ${cls}`, text: arrow }) : null, name)
  if (style === 2) return h('div', { class: 'sp sp-list' }, list.map(f => h('div', { class: 'sp-line' }, label(f), h('span', { class: 'sp-value', text: f[1] }))))
  if (style === 3 || style === 4) {
    return h('div', { class: `sp sp-lead${style === 4 ? ' centered' : ''}` },
      h('div', { class: 'sp-lead-label' }, label(list[0]), icon('swap', 'icon tiny accent-text')),
      h('div', { class: 'sp-big', text: list[0][1] }),
      h('div', { class: 'sp-others' }, [1, 2].map(i => h('div', { class: 'sp-other' }, label(list[i]), h('div', { class: 'sp-value', text: list[i][1] })))))
  }
  return h('div', { class: 'sp sp-row' }, list.map(f => h('div', { class: 'sp-stat' }, label(f), h('div', { class: 'sp-value', text: f[1] }))))
}

const nowText = () => {
  const d = new Date()
  return timeText(d.getHours() * 60 + d.getMinutes())
}

/** The Colors page's two made-up bills (PreviewBill), in the owner's colours and format. */
function previewBills(w = S.wallet) {
  const time = nowText()
  const bill = (iconText, name, amount, cls) => h('div', { class: 'pv-bill' }, bubble(iconText, 44), h('span', { class: 'pv-name', text: name }),
    h('span', { class: 'pv-end' }, h('span', { class: `pv-amount ${cls}`, text: amount }), h('span', { class: 'muted small', text: time })))
  return h('div', { class: 'pv-bills' }, bill('🥤', 'Beverages', `-${w.money(6000)}`, 'expense'), bill('👛', 'Salary', `+${w.money(10000)}`, 'income'))
}

/** Arrow then amount, each in its own colour, as the Preferences row and the Colors page's preview show them. */
function colourPair(w = S.wallet) {
  const a = arrows(w.settings)
  return h('span', { class: 'colour-pair' },
    h('span', {}, h('span', { class: 'arrow expense-arrow', text: a.expense }), h('span', { class: 'expense', text: w.money(6000) })),
    h('span', {}, h('span', { class: 'arrow income-arrow', text: a.income }), h('span', { class: 'income', text: w.money(10000) })))
}

// ---- Appearance ---------------------------------------------------------------------------------

const THEMES = [['light', 'Light'], ['dark', 'Dark'], [null, 'Automatically follow system']]

function appearanceView() {
  const w = S.wallet
  const chosen = themeChoice()
  const accent = w.settings.accent
  const pickTheme = value => {
    setLocal('theme', value)
    theme()
    render()
  }
  const themes = listGroup(null, THEMES.map(([value, label]) => listRow({
    title: label,
    end: chosen === value ? icon('check', 'icon small accent-text') : h('span', { class: 'check-gap' }),
    onClick: () => pickTheme(value),
    attrs: { role: 'radio', 'aria-checked': String(chosen === value), 'data-theme-choice': value ?? 'system' }
  })))
  const accents = h('section', { class: 'list-group' }, h('h2', { class: 'section-title', text: 'Colour theme' }),
    h('div', { class: 'panel accents', role: 'radiogroup', 'aria-label': 'Colour theme' }, ACCENTS.map((colour, i) => h('button', {
      class: `accent-choice${accent === i ? ' on' : ''}`,
      type: 'button',
      role: 'radio',
      'aria-checked': String(accent === i),
      'data-accent': String(i),
      on: { click: () => { if (accent !== i) setSettings({ accent: i }) } }
    }, h('span', { class: 'accent-dot', style: { background: colour } }, accent === i ? icon('check', 'icon') : null), h('span', { class: 'accent-name', text: ACCENT_NAMES[i] })))))
  const t = today()
  const status = w.overall(monthOf(t, w.rules), t)
  const percent = status ? status.remainingPercent : 64
  const side = sideCard('Preview',
    summaryPreview(w.settings.cardStyle, homeFigures()),
    h('div', { class: 'look-sample' },
      ring(percent / 100, 76, 7, h('span', { class: 'look-ring', text: `${percent}%` })),
      h('div', { class: 'look-controls' },
        h('div', { class: 'look-line' }, h('span', { class: 'pill on', text: 'Expenses' }), h('span', { class: 'pill', text: 'Income' })),
        h('div', { class: 'look-line' }, toggle(true, () => {}, 'On'), toggle(false, () => {}, 'Off'), h('span', { class: 'look-add', 'aria-hidden': 'true' }, icon('plus'))))))
  side.querySelectorAll('.switch').forEach(b => { b.tabIndex = -1 })
  return settingsPage('appearance', { title: 'Appearance', back: '#/mine' }, [themes, accents], side)
}

// ---- Start of Month -----------------------------------------------------------------------------

function dayDialog(current) {
  let s = null
  const pick = d => {
    s.close()
    if (d !== current) setSettings({ startDay: d })
  }
  const grid = h('div', { class: 'day-grid', role: 'listbox', 'aria-label': 'Start of Month' }, Array.from({ length: 31 }, (_, i) => i + 1).map(d => h('button', {
    class: `day-choice${d === current ? ' on' : ''}`, type: 'button', role: 'option', 'aria-selected': String(d === current), text: String(d), on: { click: () => pick(d) }
  })))
  grid.addEventListener('keydown', ev => {
    const days = [...grid.children]
    const at = days.indexOf(document.activeElement)
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }[ev.key]
    if (at >= 0 && by) {
      ev.preventDefault()
      days[Math.max(0, Math.min(days.length - 1, at + by))].focus()
    }
  })
  s = sheet({ title: 'Start of Month', size: 'small', body: grid })
  requestAnimationFrame(() => grid.querySelector('.on')?.focus())
}

/** The accounting month holding today, in weeks, its first and last days marked. */
function monthStrip(w, month) {
  const t = today()
  const first = w.settings.firstDayOfWeek
  return h('div', { class: 'som-grid' }, weekdayNames(first).map(n => h('span', { class: 'som-weekday', text: n.slice(0, 2) })),
    dayCells(month.start, month.end, first).map(d => {
      if (d === null) return h('span', { class: 'som-day blank' })
      const { m, d: dom } = ymd(d)
      const edge = d === month.start ? ' start' : d === month.end ? ' end' : ''
      return h('span', { class: `som-day in${edge}${d === t ? ' today' : ''}`, title: `${MONTH_NAMES[m - 1]} ${dom}` },
        dom === 1 || d === month.start ? h('span', { class: 'som-month-name', text: MONTH_NAMES[m - 1] }) : null, h('span', { class: 'som-num', text: String(dom) }))
    }))
}

function startOfMonthView() {
  const w = S.wallet
  const s = w.settings
  const t = today()
  const months = monthPreview(s, t, 2)
  const pick = async (title, key, labels) => {
    const v = await chooseDialog({ title, selected: s[key], options: labels.map((label, i) => ({ value: i, label })) })
    if (v !== undefined && v !== s[key]) setSettings({ [key]: v })
  }
  const list = listGroup(null, [
    valueRow('Start of Month', String(s.startDay), () => dayDialog(s.startDay), { attrs: { 'data-row': 'start-day' } }),
    valueRow('On weekends', WEEKEND_LABELS[s.weekendRule] ?? WEEKEND_LABELS[0], () => pick('On weekends', 'weekendRule', WEEKEND_LABELS), { attrs: { 'data-row': 'weekend' } }),
    valueRow('Belonging month', BELONGING_LABELS[s.belonging] ?? BELONGING_LABELS[0], () => pick('Belonging month', 'belonging', BELONGING_LABELS), { attrs: { 'data-row': 'belonging' } })
  ])
  // The month a financial year starts in (docs/next.md part 4; tax-subs).
  const pickFyStart = async () => {
    const v = await chooseDialog({ title: 'Financial year starts', selected: w.rules.fyStartMonth, options: LONG_MONTHS.map((label, i) => ({ value: i + 1, label })) })
    if (v !== undefined && v !== w.rules.fyStartMonth) setSettings({ fyStartMonth: v })
  }
  const fyList = listGroup(null, [valueRow('Financial year starts', LONG_MONTHS[w.rules.fyStartMonth - 1], pickFyStart, { attrs: { 'data-row': 'fy-start' } })])
  const fy = fyOf(t, w.rules)
  const fyDays = fyRange(fy, w.rules)
  const d = ymd(t)
  const side = sideCard('Preview',
    h('div', { class: 'som-today' }, h('span', { class: 'muted', text: 'Today' }), h('span', { class: 'som-today-date', text: `${MONTH_NAMES[d.m - 1]} ${d.d}` })),
    h('div', { class: 'som-months' }, months.map((m, i) => h('div', { class: `som-range${i === 0 ? ' current' : ''}`, 'data-month': String(i) },
      h('span', { class: 'som-range-name', text: m.label }), h('span', { class: 'som-range-days', text: m.text })))),
    monthStrip(w, months[0]),
    h('div', { class: 'som-fy', 'data-fy': String(fy) }, h('span', { class: 'som-fy-name', text: fyLabel(fy, w.rules) }),
      h('span', { class: 'som-fy-days', text: `${shortDay(fyDays.start)}, ${ymd(fyDays.start).y} - ${shortDay(fyDays.end)}, ${ymd(fyDays.end).y}` })))
  return settingsPage('start-of-month', { title: 'Start of Month', back: '#/mine' }, [list, fyList], side)
}

// ---- Balance Carryover --------------------------------------------------------------------------

function carryoverView() {
  const w = S.wallet
  const t = today()
  const range = monthRange(monthOf(t, w.rules), w.rules)
  const counted = w.counted(w.inLedger(shownLedger()), t)
  const month = totals(counted.filter(b => billDay(b) >= range.start && billDay(b) <= range.end))
  const figures = [[true, 'On', carriedBalance(counted, range.end)], [false, 'Off', month.income - month.expense]]
  const side = sideCard('Balance',
    h('div', { class: 'carry-figures' }, figures.map(([on, label, cents]) => h('div', { class: `carry-figure${w.settings.carryover === on ? ' on' : ''}`, 'data-carry': label },
      h('span', { class: 'carry-label', text: label }), h('span', { class: 'carry-value', text: w.money(cents) })))))
  return settingsPage('carryover', { title: 'Balance Carryover', back: '#/mine' },
    listGroup(null, [switchRow('Balance Carryover', w.settings.carryover, on => setSettings({ carryover: on }))]), side)
}

// ---- Preference Settings --------------------------------------------------------------------------

/** An amount as other settings would write it, for the choices' details. */
const sample = (w, cents, separators, decimals) => moneyText(cents, w.symbol(), moneyFormat(separators, decimals))

function preferencesView(args) {
  if (args[0] === 'card-style') return cardStyleView()
  if (args[0] === 'colors') return colorsView()
  const w = S.wallet
  const s = w.settings
  const choose = async (title, key, options) => {
    const v = await chooseDialog({ title, selected: s[key], options })
    if (v !== undefined && v !== s[key]) setSettings({ [key]: v })
  }
  const rows = [
    switchRow('Show base currency symbol', s.showBaseSymbol, on => setSettings({ showBaseSymbol: on })),
    valueRow('Thousands Separator', SEPARATOR_LABELS[s.separators], () => choose('Thousands Separator', 'separators',
      SEPARATOR_LABELS.map((label, i) => ({ value: i, label, detail: i === 2 ? sample(w, 100001, 2, 2) : null }))), { attrs: { 'data-row': 'separators' } }),
    valueRow('Decimal places', DECIMAL_LABELS[s.decimals], () => choose('Decimal places', 'decimals',
      DECIMAL_LABELS.map((label, i) => ({ value: i, label, detail: [1250, 1200].map(c => sample(w, c, s.separators, i)).join('   ') }))), { attrs: { 'data-row': 'decimals' } }),
    valueRow('First Day of Week', WEEKDAY_LONG[s.firstDayOfWeek - 1]?.slice(0, 3), () => choose('First Day of Week', 'firstDayOfWeek',
      WEEKDAY_LONG.map((label, i) => ({ value: i + 1, label }))), { attrs: { 'data-row': 'week' } }),
    listRow({ title: 'Income-Expense Card Type', value: `Style ${s.cardStyle}`, onClick: () => go('#/preferences/card-style'), attrs: { 'data-row': 'card-style' } }),
    switchRow('Enable note recommendations', s.noteSuggestions ?? false, on => setSettings({ noteSuggestions: on })),
    switchRow('Show account on bill card', s.showAccountOnCard, on => setSettings({ showAccountOnCard: on })),
    listRow({ title: 'Income-Expense Colors', end: h('span', { class: 'row-end-group' }, colourPair(w), icon('next', 'icon small muted')), onClick: () => go('#/preferences/colors'), attrs: { 'data-row': 'colors' } }),
    valueRow('Income-Expense Arrow Direction', s.arrowsReversed ? 'Reverse' : 'Default', () => choose('Arrow Direction', 'arrowsReversed',
      [false, true].map(r => ({ value: r, label: r ? 'Reverse' : 'Default', detail: r ? '↓ Expenses   ↑ Income' : '↑ Expenses   ↓ Income' }))), { attrs: { 'data-row': 'arrows' } }),
    switchRow('Include future bills', s.includeFuture, on => setSettings({ includeFuture: on }))
  ]
  const side = sideCard('Preview', summaryPreview(s.cardStyle, homeFigures()), previewBills(w))
  return settingsPage('preferences', { title: 'Preference Settings', back: '#/mine' }, listGroup(null, rows), side)
}

function cardStyleView() {
  const s = S.wallet.settings
  const figures = { expense: 143200, income: 286400, balance: 143200 }
  return h('div', { class: 'set-page card-style' }, pageHead({ title: 'Income-Expense Card Type', back: '#/preferences' }),
    h('div', { class: 'style-grid', role: 'radiogroup', 'aria-label': 'Card type' }, [1, 2, 3, 4].map(style => h('button', {
      class: `style-choice${s.cardStyle === style ? ' on' : ''}`,
      type: 'button',
      role: 'radio',
      'aria-checked': String(s.cardStyle === style),
      'data-style': String(style),
      on: { click: () => { if (s.cardStyle !== style) setSettings({ cardStyle: style }) } }
    }, h('span', { class: 'style-head' }, h('span', { class: 'style-name', text: `Style ${style}` }), s.cardStyle === style ? icon('check', 'icon small accent-text') : null),
    h('span', { class: 'panel style-card' }, summaryPreview(style, figures))))))
}

const COLOUR_SLOTS = [
  ['expenseArrowColor', 'Expense Arrow', w => arrows(w.settings).expense],
  ['incomeArrowColor', 'Income Arrow', w => arrows(w.settings).income],
  ['expenseColor', 'Expense Amount', w => w.money(6000)],
  ['incomeColor', 'Income Amount', w => w.money(10000)]
]

/** ColorDialog: the twelve colours, the one picked shown on [sampleText] until Confirm. */
function colourDialog(key, title, sampleText) {
  const w = S.wallet
  let choice = w.settings[key] >>> 0
  const s = sheet({ title: 'Select color', size: 'small', className: 'colour-sheet' })
  const draw = () => {
    s.setBody([
      h('div', { class: 'colour-sample' }, h('span', { class: 'muted', text: title }), h('span', { class: 'colour-sample-text', text: sampleText, style: { color: words(choice) } })),
      colourGrid(SWATCHES, choice, c => {
        choice = c >>> 0
        draw()
        s.el.querySelector('.swatch.on')?.focus()
      }, { label: title })
    ])
  }
  draw()
  s.setActions([{ label: 'Cancel', run: () => s.close() }, {
    label: 'Confirm',
    primary: true,
    run: () => {
      s.close()
      if (choice !== (w.settings[key] >>> 0)) setSettings({ [key]: choice })
    }
  }])
}

function colorsView() {
  const w = S.wallet
  const s = w.settings
  const reset = () => setSettings({ expenseColor: DEFAULT_EXPENSE, incomeColor: DEFAULT_INCOME, expenseArrowColor: DEFAULT_EXPENSE, incomeArrowColor: DEFAULT_INCOME })
  const isDefault = s.expenseColor === DEFAULT_EXPENSE && s.incomeColor === DEFAULT_INCOME && s.expenseArrowColor === DEFAULT_EXPENSE && s.incomeArrowColor === DEFAULT_INCOME
  const rows = COLOUR_SLOTS.map(([key, title, text]) => listRow({
    title,
    end: h('span', { class: 'row-end-group' }, h('span', { class: 'slot-value', text: text(w), style: { color: words(s[key]) } }), icon('next', 'icon small muted')),
    onClick: () => colourDialog(key, title, text(w)),
    attrs: { 'data-slot': key }
  }))
  const side = sideCard('Preview', h('div', { class: 'pv-head' }, colourPair(w)), previewBills(w))
  return settingsPage('colors', {
    title: 'Income-Expense Colors',
    back: '#/preferences',
    actions: [h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Reset colors', title: 'Reset colors', disabled: isDefault || !!S.readOnly, on: { click: reset } }, icon('history'))]
  }, listGroup(null, rows), side)
}

export const routes = {
  'appearance': { nav: 'mine', title: 'Appearance', view: appearanceView },
  'start-of-month': { nav: 'mine', title: 'Start of Month', view: startOfMonthView },
  'carryover': { nav: 'mine', title: 'Balance Carryover', view: carryoverView },
  'preferences': { nav: 'mine', title: 'Preference Settings', view: preferencesView }
}
