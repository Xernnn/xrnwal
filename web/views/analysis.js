// Analysis (docs/next.md, part 7), on the laptop only: a grid of the bills the Filter keeps, rows by
// one thing and columns of periods, each cell spending, income, net, a count or an average, shaded
// by its size, with totals and each cell's change from the one before (on hover, or in every cell).
// A cell opens its bills under the grid, which can be picked and changed at once (select.js) or
// saved as CSV, as can the grid. Saved views (the views table) keep a grid with its filters, listed
// in the page's side panel (#/analysis/<id>); Duplicates (#/analysis/duplicates) lists bills that
// look entered twice, to merge or to keep apart. The figures are lib/analysis.js's.

import { anyLayer, emptyNote, menu, pageHead, promptDialog, typingIn } from '../components.js'
import {
  accountOrPerson, buildGrid, changeOf, changeText, columnHolding, defaultSpec, extrasOf, firstBillDay, gridBills, gridFileName, gridRows, isMoney, measureOf, ROW_NAMES, rowKinds,
  sameSpec, shadeOf, specOf, specText, stepColumn
} from '../lib/analysis.js'
import { blackFrom } from '../lib/colour.js'
import { duplicatePairs, keeperOf, pairKey, snapshotOf } from '../lib/bulk.js'
import { writeBills, writeCsv } from '../lib/csv.js'
import { isEmptyQuery } from '../lib/filter.js'
import { dateText, isoDay } from '../lib/periods.js'
import { argb, billCount, billDay } from '../lib/wallet.js'
import { coverBubble } from '../parts.js'
import { accountBubble, billDays, billRow } from '../rows.js'
import { selectable } from '../select.js'
import { ACCENTS, go, local, readOnlyNow, render, S, setLocal, today, uiOf, write } from '../state.js'
import { glyph, h, icon, toast } from '../ui.js'
import { download } from './data.js'
import { filterPills, setQuery } from './filter.js'
import { routeName } from './home.js'
import { saveOrder, sortable, withMenu } from './manage-kit.js'

/** The columns' and measures' names as the bar shows them: short. */
const COLUMN_TABS = [['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['fy', 'FY'], ['year', 'Year']]
const MEASURE_TABS = [['spending', 'Spending'], ['income', 'Income'], ['net', 'Net'], ['count', 'Count'], ['average', 'Average']]

/** A window wide enough for the side panel beside the grid; narrower, the views are a row of chips. */
const WIDE = typeof matchMedia === 'function' ? matchMedia('(min-width: 1280px)') : null

/**
 * Each grid's own state, kept while the page is open: 'new' for the one not saved, a view's id for a
 * saved one. [from] is the saved spec it was opened from, so a change made on another device shows
 * when this one has none of its own.
 */
const ui = () => uiOf('analysis', () => ({ grids: {}, filtering: false }))

function gridState(spec, from = null) {
  // Its ledger chips are the ledgers in use only: Analysis never counts an archived one (docs/archived.md).
  const f = { query: spec.query, minText: '', maxText: '', shown: null, inUseOnly: true }
  setQuery(spec.query, f)
  return { rows: spec.rows, cols: spec.cols, measure: spec.measure, end: null, f, change: false, cell: null, focus: null, scroll: null, from }
}

const specOfState = g => ({ rows: g.rows, cols: g.cols, measure: g.measure, query: g.f.query, end: g.end })

/** The saved views, in their order. */
const savedViews = () => [...(Array.isArray(S.copy?.doc?.views) ? S.copy.doc.views : [])].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id)

/** "Not duplicates", kept on this laptop: pairKey's. */
const dismissed = () => new Set(local('notDuplicates', []))

// ---- the page ---------------------------------------------------------------------------------------

function analysisView(args) {
  if (args[0] === 'duplicates') return duplicatesView()
  const views = savedViews()
  const id = args[0] === undefined ? null : Number(args[0])
  const saved = id === null ? null : views.find(v => v.id === id) ?? null
  if (id !== null && !saved) {
    // Deleted, here or on another device: the grid not saved instead.
    queueMicrotask(() => go('#/analysis'))
    return h('div', { class: 'analysis' })
  }
  const key = saved ? String(saved.id) : 'new'
  const u = ui()
  let g = u.grids[key]
  // Changed on another device while unchanged here: the stored one is shown.
  if (!g || (saved && g.from !== saved.spec && sameSpec(specOfState(g), specOf(g.from)))) {
    g = u.grids[key] = gridState(saved ? specOf(saved.spec) : defaultSpec(), saved?.spec ?? null)
  }
  const w = S.wallet
  const t = today()
  const extras = extrasOf(S.copy.doc)
  if (!rowKinds(w, extras).some(([k]) => k === g.rows)) g.rows = 'category'
  const spec = specOfState(g)
  const grid = buildGrid(w, extras, gridBills(w, spec.query, t), spec, t)
  const dirty = saved ? !sameSpec(spec, specOf(saved.spec)) : false
  const wide = !!WIDE?.matches
  return h('div', { class: `analysis${wide ? ' wide' : ''}` },
    head(saved, g, grid, dirty),
    h('div', { class: 'an-layout' },
      wide ? sidePanel(views, key) : null,
      h('div', { class: 'an-main' },
        wide ? null : viewChips(views, key),
        controls(g, grid),
        filters(g),
        gridCard(g, grid, extras),
        cellBills(g, grid))))
}

function head(saved, g, grid, dirty) {
  const actions = []
  if (!saved || dirty) actions.push(h('button', { class: 'pill an-save', type: 'button', disabled: !!S.readOnly, title: saved ? 'Save' : 'Save view', on: { click: () => saveView(saved, g) } }, icon(saved ? 'check' : 'bookmark', 'icon small'), saved ? 'Save' : 'Save view'))
  actions.push(h('button', { class: 'icon-button an-export', type: 'button', 'aria-label': 'Save as CSV', title: 'Save as CSV', on: { click: () => download(gridFileName(specOfState(g), today()), writeCsv(gridRows(grid, specOfState(g)))) } }, icon('download')))
  if (saved) {
    const more = h('button', { class: 'icon-button', type: 'button', 'aria-label': 'More', title: 'More', 'aria-haspopup': 'menu', disabled: !!S.readOnly, on: { click: () => menu(more, viewMenu(saved, g), { align: 'end' }) } }, icon('more'))
    actions.push(more)
  }
  return pageHead({ title: saved?.name ?? 'Analysis', actions })
}

// ---- saved views ------------------------------------------------------------------------------------

async function saveView(saved, g) {
  if (readOnlyNow()) return
  const spec = specText(specOfState(g))
  if (saved) {
    if (await write({ kind: 'view.save', id: saved.id, name: saved.name, spec })) g.from = spec
    return
  }
  saveAsNew(g)
}

async function saveAsNew(g) {
  const name = await promptDialog({ title: 'Save view', placeholder: 'Name', confirm: 'Save' })
  if (name === null) return
  const spec = specText(specOfState(g))
  const id = await write({ kind: 'view.save', name, spec }, { quiet: true })
  if (id === null) return
  // The new view opens as this grid stands, the keyboard and the open cell with it; its filters its own.
  ui().grids[String(id)] = { ...g, f: { ...g.f }, from: spec }
  go(`#/analysis/${id}`)
}

function viewMenu(v, g = null) {
  return [
    g ? { label: 'Save as new view', icon: 'bookmark', run: () => saveAsNew(g) } : null,
    { label: 'Rename', icon: 'edit', run: () => renameView(v) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteView(v) }
  ].filter((x, i, all) => x !== null || (i > 0 && all[i - 1] !== null))
}

async function renameView(v) {
  const name = await promptDialog({ title: 'Rename', value: v.name, confirm: 'Save' })
  if (name !== null && name !== v.name) write({ kind: 'view.save', id: v.id, name, spec: v.spec })
}

async function deleteView(v) {
  const row = JSON.parse(JSON.stringify(v))
  if ((await write({ kind: 'view.delete', id: v.id }, { quiet: true })) === null) return
  delete ui().grids[String(v.id)]
  if (routeName() === 'analysis' && location.hash === `#/analysis/${v.id}`) go('#/analysis')
  else render()
  toast(`${v.name} deleted`, { label: 'Undo', run: () => write({ kind: 'view.restore', row }) }, 6000)
}

/** The side panel: the grid not saved, each saved view (dragged, or Alt and the arrows, to reorder), and Duplicates. */
function sidePanel(views, key) {
  return h('aside', { class: 'panel an-side', 'aria-label': 'Views' }, viewLinks(views, key, 'an-view'))
}

/** The same, as a row of chips over the grid in a narrower window. */
function viewChips(views, key) {
  return h('nav', { class: 'an-chips', 'aria-label': 'Views' }, viewLinks(views, key, 'pill an-chip'))
}

function viewLinks(views, key, cls) {
  const link = (href, on, label, lead, attrs = {}, end = null) =>
    h('a', { class: `${cls}${on ? ' on' : ''}`, href, 'aria-current': on ? 'page' : null, ...attrs }, lead, h('span', { class: 'an-view-name', text: label }), end)
  const list = h('div', { class: 'an-view-list' }, views.map(v =>
    withMenu(link(`#/analysis/${v.id}`, key === String(v.id), v.name, icon('bookmark', 'icon small'), { 'data-id': String(v.id), title: v.name }), () => viewMenu(v))))
  sortable(list, { items: '[data-id]', onMove: ids => saveOrder('view.reorder', ids) })
  const pairs = duplicatePairs(S.wallet, dismissed()).length
  return [
    link('#/analysis', key === 'new', 'Analysis', icon('analysis', 'icon small'), { 'data-view': 'new' }),
    list,
    link('#/analysis/duplicates', key === 'duplicates', 'Duplicates', icon('copy', 'icon small'), { 'data-view': 'duplicates' },
      pairs ? h('span', { class: 'an-badge', text: String(pairs) }) : null)
  ]
}

// ---- the bar over the grid --------------------------------------------------------------------------

function controls(g, grid) {
  const t = today()
  const fixed = g.f.query.start !== null || g.f.query.end !== null
  const cols = grid.columns
  const since = firstBillDay(S.wallet)
  const oldest = since === null || cols[0].range.start <= since
  const span = cols.length > 1 ? `${cols[0].label} – ${cols.at(-1).label}` : cols[0]?.label ?? ''
  const step = by => {
    g.end = stepColumn(cols.at(-1).period, by)
    g.cell = null
    g.scroll = null
    render()
  }
  return h('div', { class: 'an-controls' },
    h('div', { class: 'switcher an-span', role: 'group', 'aria-label': 'Columns shown' },
      h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Earlier', title: 'Earlier (←)', disabled: fixed || oldest, on: { click: () => step(-1) } }, icon('prev')),
      h('button', { class: 'switcher-label an-span-label', type: 'button', text: span, title: 'Today (T)', disabled: fixed, on: { click: () => { g.end = columnHolding(g.cols, t, S.wallet.rules); g.scroll = null; render() } } }),
      h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Later', title: 'Later (→)', disabled: fixed, on: { click: () => step(1) } }, icon('next'))),
    choice('Columns', COLUMN_TABS, g.cols, v => { g.cols = v; g.end = null; g.cell = null; g.focus = null; g.scroll = null; render() }, 'an-cols'),
    choice('Figure', MEASURE_TABS, g.measure, v => { g.measure = v; render() }, 'an-measure'),
    h('span', { class: 'topbar-gap' }),
    h('button', { class: `pill filter-button an-filter${filtering(g) ? ' on' : ''}`, type: 'button', title: 'Filter (F)', 'aria-expanded': String(ui().filtering), 'data-focus': 'an-filter', on: { click: () => { ui().filtering = !ui().filtering; render() } } }, icon('filter', 'icon small'), 'Filter'))
}

/** What the columns or the figures are, as a pill that opens a menu of what else they can be. */
function choice(label, options, value, onPick, cls) {
  const name = options.find(([v]) => v === value)?.[1] ?? ''
  const b = h('button', { class: `pill filter-pill ${cls}`, type: 'button', 'aria-haspopup': 'menu', 'aria-label': `${label}: ${name}`, title: label, 'data-focus': cls, on: {
    click: () => menu(b, options.map(([v, text]) => ({ label: text, checked: v === value, run: () => { if (v !== value) onPick(v) } })))
  } }, h('span', { text: name }), icon('down', 'icon tiny'))
  return b
}

const filtering = g => !isEmptyQuery(g.f.query)

/** The Filter's pills and words under its button: all of them while it is open, else only those in use. */
function filters(g) {
  const open = ui().filtering
  if (!open && !filtering(g)) return null
  return h('div', { class: `an-filters${open ? '' : ' folded'}` }, filterPills(g.f), open || g.f.query.text ? searchBox(g) : null)
}

/** The Filter's words, as its search matches them, at the end of the pills. */
function searchBox(g) {
  const set = text => {
    g.f.query = { ...g.f.query, text }
    g.cell = null
    render()
  }
  const input = h('input', {
    type: 'search',
    class: 'an-search-input',
    placeholder: 'Search',
    'aria-label': 'Search',
    'data-focus': 'an-search',
    value: g.f.query.text,
    on: {
      input: e => set(e.target.value),
      keydown: e => {
        if (e.key === 'Escape' && input.value) {
          e.preventDefault()
          e.stopPropagation()
          set('')
        }
      }
    }
  })
  return h('label', { class: 'search an-search' }, h('span', { class: 'search-glass' }, icon('search')), input)
}

// ---- the grid ---------------------------------------------------------------------------------------

const figure = (value, measure) => (isMoney(measure) ? S.wallet.plain(value) : String(value))
const moneyText = (value, measure) => (isMoney(measure) ? S.wallet.money(value) : String(value))

/** The colour of a change: more spending reads as the expense colour, more income or net as the income's. */
function changeClass(change, measure) {
  if (!change || change.diff === 0 || !['spending', 'income', 'net'].includes(measure)) return ''
  const up = change.diff > 0
  return (measure === 'spending') === up ? 'expense' : 'income'
}

/** What leads a row's name: the category's icon, the account's or person's circle, the ledger's cover, the tag's colour. */
function rowLead(kind, ref) {
  const w = S.wallet
  if (ref === null || ref === undefined) return null
  if (kind === 'category' || kind === 'top') {
    const c = w.categoryById.get(ref)
    return c ? glyph(c.icon, 20) : null
  }
  if (kind === 'account' || kind === 'person') {
    const a = accountOrPerson(w, ref)
    return a ? accountBubble(a, 22) : null
  }
  if (kind === 'ledger') {
    const l = w.ledgerById.get(ref)
    return l ? coverBubble(l, 22) : null
  }
  if (kind === 'tag') {
    const t = w.tagById.get(ref)
    return t ? h('span', { class: 'tag-dot', style: { background: argb(t.color) } }) : null
  }
  return null
}

/** The acc of cell ([r] a row's index or the totals' row, rows.length; [c] a column's or the total's, columns.length). */
function accAt(grid, r, c) {
  const n = grid.columns.length
  if (r < grid.rows.length) return c < n ? grid.rows[r].cells[c] : grid.rows[r].total
  return c < n ? grid.totals[c] : grid.grand
}

function cellName(grid, r, c) {
  const n = grid.columns.length
  const row = r < grid.rows.length ? grid.rows[r].label : 'Total'
  const col = c < n ? grid.columns[c].label : 'Total'
  return `${row} · ${col}`
}

function gridCard(g, grid, extras) {
  const w = S.wallet
  const m = g.measure
  const n = grid.columns.length
  const rows = grid.rows.length
  if (!rows) {
    return h('section', { class: 'panel an-card' }, h('div', { class: 'an-head-row' }, rowsPicker(g, extras)), h('div', { class: 'empty', text: 'No bills' }))
  }
  // Where the keyboard is: kept in range as the grid changes under it.
  const focus = g.focus ?? { r: 0, c: n - 1 }
  focus.r = Math.min(Math.max(focus.r, 0), rows)
  focus.c = Math.min(Math.max(focus.c, 0), n)
  g.focus = focus
  const open = g.cell
  // How deep a shade takes black figures, which on a dark page the white ones no longer read on.
  const black = blackFrom(ACCENTS[w.settings.accent] ?? ACCENTS[0])

  const readName = h('span', { class: 'an-read-name' })
  const readValue = h('span', { class: 'an-read-value' })
  const readChange = h('span', { class: 'an-read-change' })
  const readout = (r, c) => {
    readName.textContent = cellName(grid, r, c)
    readValue.textContent = moneyText(measureOf(accAt(grid, r, c), m), m)
    const ch = c > 0 && c < n ? changeOf(r < rows ? grid.rows[r].cells : grid.totals, c, m) : null
    const pct = changeText(ch)
    readChange.textContent = ch && ch.diff !== 0 ? `${isMoney(m) ? w.signed(ch.diff) : (ch.diff > 0 ? '+' : '') + ch.diff}${pct ? `  ${pct}` : ''}  vs ${grid.columns[c].against ?? grid.columns[c - 1].label}` : ''
    readChange.className = `an-read-change ${changeClass(ch, m)}`
  }

  const td = (r, c, total = false) => {
    const acc = accAt(grid, r, c)
    const value = measureOf(acc, m)
    const body = r < rows && c < n
    const shade = body && value !== 0 ? shadeOf(value, grid.max) : 0
    const pct = Math.round(8 + 64 * shade)
    const ch = g.change && c > 0 && c < n ? changeOf(r < rows ? grid.rows[r].cells : grid.totals, c, m) : null
    const on = !!open && open.c === c && (r < rows ? open.r === grid.rows[r].key : open.r === null)
    const isFocus = focus.r === r && focus.c === c
    return h('td', {
      class: `an-cell${total ? ' an-total' : ''}${shade ? ' shaded' : ''}${shade && pct >= black ? ' strong' : ''}${on ? ' on' : ''}`,
      role: 'gridcell',
      tabindex: isFocus ? '0' : '-1',
      'data-r': String(r),
      'data-c': String(c),
      ...(isFocus ? { 'data-focus': 'an-cell' } : {}),
      style: shade ? { background: `color-mix(in srgb, var(--accent) ${pct}%, transparent)` } : null,
      'aria-label': `${cellName(grid, r, c)}  ${moneyText(value, m)}`
    },
    h('span', { class: 'an-value', text: value === 0 && acc.count === 0 ? '' : figure(value, m) }),
    g.change && body ? h('span', { class: `an-change ${changeClass(ch, m)}`, text: changeText(ch) ?? '' }) : null)
  }

  const table = h('table', { class: 'an-grid', role: 'grid', 'aria-label': 'Analysis', 'aria-rowcount': String(rows + 2), 'aria-colcount': String(n + 2) },
    h('thead', {}, h('tr', {},
      h('th', { class: 'an-corner', scope: 'col' }, rowsPicker(g, extras)),
      grid.columns.map(c => h('th', { class: 'an-col', scope: 'col', text: c.label })),
      h('th', { class: 'an-col an-total', scope: 'col', text: 'Total' }))),
    h('tbody', {}, grid.rows.map((row, r) => h('tr', { 'data-row': row.key },
      h('th', { class: 'an-row', scope: 'row', title: row.label }, h('span', { class: 'an-row-in' }, rowLead(g.rows, row.ref), h('span', { class: 'an-row-name', text: row.label }))),
      grid.columns.map((_, c) => td(r, c)),
      td(r, n, true)))),
    h('tfoot', {}, h('tr', {},
      h('th', { class: 'an-row an-total', scope: 'row', text: 'Total' }),
      grid.columns.map((_, c) => td(rows, c, true)),
      td(rows, n, true))))

  const cellOf = el => el?.closest?.('td.an-cell')
  const at = el => ({ r: Number(el.dataset.r), c: Number(el.dataset.c) })
  const openCell = (r, c) => {
    g.focus = { r, c }
    g.cell = { r: r < rows ? grid.rows[r].key : null, c }
    render()
    requestAnimationFrame(() => document.querySelector('.an-bills')?.scrollIntoView({ block: 'nearest' }))
  }
  table.addEventListener('click', ev => {
    const el = cellOf(ev.target)
    if (!el) return
    const { r, c } = at(el)
    el.dataset.focus = 'an-cell'
    openCell(r, c)
  })
  table.addEventListener('pointerover', ev => {
    const el = cellOf(ev.target)
    if (el) readout(...Object.values(at(el)))
  })
  table.addEventListener('pointerleave', () => readout(g.focus.r, g.focus.c))
  table.addEventListener('focusin', ev => {
    const el = cellOf(ev.target)
    if (el) readout(...Object.values(at(el)))
  })
  table.addEventListener('keydown', ev => {
    const el = cellOf(ev.target)
    if (!el || ev.altKey || ev.ctrlKey || ev.metaKey) return
    const { r, c } = at(el)
    const moves = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }
    let to = null
    if (ev.key in moves) to = { r: r + moves[ev.key][0], c: c + moves[ev.key][1] }
    else if (ev.key === 'Home') to = { r, c: 0 }
    else if (ev.key === 'End') to = { r, c: n }
    else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault()
      openCell(r, c)
      return
    }
    if (!to) return
    ev.preventDefault()
    ev.stopPropagation()
    to.r = Math.min(Math.max(to.r, 0), rows)
    to.c = Math.min(Math.max(to.c, 0), n)
    const next = table.querySelector(`td[data-r="${to.r}"][data-c="${to.c}"]`)
    if (!next) return
    el.tabIndex = -1
    delete el.dataset.focus
    next.tabIndex = 0
    next.dataset.focus = 'an-cell'
    g.focus = to
    next.focus()
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })

  // Opened on the latest columns, and kept there; once scrolled back, drawn again where it was.
  const scroller = h('div', { class: 'an-scroll', on: { scroll: ev => {
    const el = ev.currentTarget
    g.scroll = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2 ? null : el.scrollLeft
  } } }, table)
  requestAnimationFrame(() => {
    if (!scroller.isConnected) return
    scroller.scrollLeft = g.scroll ?? scroller.scrollWidth
  })
  readout(focus.r, focus.c)
  const toggle = h('button', { class: `pill an-change-toggle${g.change ? ' on' : ''}`, type: 'button', 'aria-pressed': String(g.change), title: 'Change from the column before', on: { click: () => { g.change = !g.change; render() } } }, '±', h('span', { text: 'Change' }))
  return h('section', { class: 'panel an-card', 'aria-label': 'Grid' },
    h('div', { class: 'an-card-head' }, h('div', { class: 'an-readout', 'aria-live': 'polite' }, readName, readValue, readChange), toggle),
    scroller)
}

/** The rows' kind, in the grid's corner: a menu of what the rows can be. */
function rowsPicker(g, extras) {
  const b = h('button', { class: 'an-rows', type: 'button', 'aria-haspopup': 'menu', title: 'Rows', on: {
    click: () => menu(b, rowKinds(S.wallet, extras).map(([kind, name]) => ({ label: name, checked: kind === g.rows, run: () => { if (kind !== g.rows) { g.rows = kind; g.cell = null; g.focus = null; render() } } })))
  } }, h('span', { text: ROW_NAMES[g.rows] }), icon('down', 'icon tiny'))
  return b
}

// ---- a cell's bills ---------------------------------------------------------------------------------

function cellBills(g, grid) {
  const w = S.wallet
  const open = g.cell
  const n = grid.columns.length
  const r = open ? (open.r === null ? grid.rows.length : grid.rows.findIndex(row => row.key === open.r)) : -1
  if (!open || r < 0 || open.c > n) {
    g.cell = null
    selectable([])
    return null
  }
  const acc = accAt(grid, r, open.c)
  const bills = acc.ids.map(id => w.billById.get(id)).filter(Boolean)
  selectable(bills.map(b => b.id))
  const m = g.measure
  const close = () => {
    g.cell = null
    render()
    requestAnimationFrame(() => document.querySelector('td.an-cell[tabindex="0"]')?.focus({ preventScroll: true }))
  }
  return h('section', { class: 'an-bills', 'aria-label': cellName(grid, r, open.c) },
    h('div', { class: 'an-bills-head' },
      h('h2', { class: 'an-bills-title', text: cellName(grid, r, open.c) }),
      h('span', { class: 'an-bills-figure', text: moneyText(measureOf(acc, m), m) }),
      h('span', { class: 'muted an-bills-count', text: billCount(bills.length) }),
      h('span', { class: 'topbar-gap' }),
      h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Save as CSV', title: 'Save as CSV', on: { click: () => download(`xrnwal-${isoDay(today())}.csv`, writeBills(w, [...bills].reverse())) } }, icon('download')),
      h('button', { class: 'icon-button an-bills-close', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', on: { click: close } }, icon('close'))),
    bills.length ? billDays(bills) : emptyNote('No bills'))
}

// ---- duplicates -------------------------------------------------------------------------------------

function duplicatesView() {
  const w = S.wallet
  const views = savedViews()
  const pairs = duplicatePairs(w, dismissed())
  selectable([])
  const wide = !!WIDE?.matches
  return h('div', { class: `analysis duplicates${wide ? ' wide' : ''}` },
    pageHead({ title: 'Duplicates' }),
    h('div', { class: 'an-layout' },
      wide ? sidePanel(views, 'duplicates') : null,
      h('div', { class: 'an-main' },
        wide ? null : viewChips(views, 'duplicates'),
        pairs.length ? h('div', { class: 'dup-list' }, pairs.map(pairCard)) : emptyNote('No duplicates'))))
}

function pairCard({ a, b }) {
  const w = S.wallet
  const [keep, drop] = keeperOf(w, a, b)
  const side = bill => h('div', { class: `dup-bill${bill === keep ? ' kept' : ''}`, 'data-bill-side': String(bill.id) },
    h('div', { class: 'dup-when' }, h('span', { text: dateText(billDay(bill), today()) }), bill === keep ? h('span', { class: 'dup-keep', text: 'Kept' }) : null),
    h('div', { class: 'panel rows' }, billRow(bill)))
  return h('section', { class: 'panel dup-pair', 'data-pair': pairKey(a.id, b.id) },
    h('div', { class: 'dup-bills' }, side(a), side(b)),
    h('div', { class: 'dup-actions' },
      h('button', { class: 'text-button', type: 'button', text: 'Not duplicates', on: { click: () => keepApart(a, b) } }),
      h('button', { class: 'solid', type: 'button', text: 'Merge', disabled: !!S.readOnly, on: { click: () => merge(keep, drop) } })))
}

async function merge(keep, drop) {
  if (readOnlyNow()) return
  const snapshot = snapshotOf(S.copy.doc, [keep.id, drop.id])
  if ((await write({ kind: 'bills.merge', keep: keep.id, drop: drop.id })) === null) return
  toast('Merged', { label: 'Undo', run: () => write({ kind: 'bills.restore', snapshot, gone: [drop.id] }) }, 6000)
}

function keepApart(a, b) {
  const kept = [...dismissed(), pairKey(a.id, b.id)]
  setLocal('notDuplicates', kept)
  render()
  toast('Not duplicates', { label: 'Undo', run: () => { setLocal('notDuplicates', kept.filter(k => k !== pairKey(a.id, b.id))); render() } }, 6000)
}

// ---- keys -------------------------------------------------------------------------------------------

/** The grid on show, when the page is the grid. */
function shownGrid() {
  if (routeName() !== 'analysis') return null
  const arg = location.hash.split('/')[2]
  if (arg === 'duplicates') return null
  return ui().grids[arg === undefined || arg === '' ? 'new' : arg] ?? null
}

if (typeof document !== 'undefined') {
  // ← and → move the columns a period, T back to today's, F opens the filters, Escape closes a cell's bills; the grid's own
  // cells take the arrows, Home, End and Enter themselves.
  document.addEventListener('keydown', ev => {
    if (ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey) return
    if (!S.wallet || anyLayer() || S.editor || typingIn(ev.target)) return
    const g = shownGrid()
    if (!g) return
    if (ev.target?.closest?.('.an-grid, [role=tablist], .an-view-list')) {
      if (ev.key !== 'Escape') return
    }
    const fixed = g.f.query.start !== null || g.f.query.end !== null
    if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && !fixed) {
      ev.preventDefault()
      document.querySelector(`.an-span .icon-button:${ev.key === 'ArrowLeft' ? 'first-child' : 'last-child'}`)?.click()
    } else if ((ev.key === 't' || ev.key === 'T') && !fixed) {
      ev.preventDefault()
      g.end = null
      g.scroll = null
      render()
    } else if (ev.key === 'f' || ev.key === 'F') {
      ev.preventDefault()
      document.querySelector('.an-filter')?.click()
    } else if (ev.key === 'Escape' && g.cell) {
      ev.preventDefault()
      document.querySelector('.an-bills-close')?.click()
    }
  })
  WIDE?.addEventListener('change', () => {
    if (S.wallet && routeName() === 'analysis' && !anyLayer() && !S.editor) render()
  })
}

export const routes = {
  analysis: { nav: 'analysis', title: 'Analysis', view: analysisView }
}
