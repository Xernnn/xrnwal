// Filter (ui/Assist.kt's FilterScreen, DropPanel, FilterPanel, AmountDialog, QueryDialogs and
// SummaryCell): every bill, narrowed by words, bill type, category, ledger, account, tags, amount and
// time, with Records, Expenses and Income over what is left and the bills by day. On a wide window
// the filters sit in a panel beside the results and answer at once; on a narrow one they are the
// phone's row of pills, each opening its choices. The query stays while the page is open. Other pages
// open it with a query through its address (lib/filter.js's filterHash).

import { anyLayer, datePicker, emptyNote, pageHead, periodPicker, popover } from '../components.js'
import { AMOUNT_PRESETS, applyQuery, BILL_TYPES, categoryChoices, emptyQuery, isEmptyQuery, presetLabel, presetOf, queryOfArgs, readAmount, toggled, typedAmount } from '../lib/filter.js'
import { byDay, fitClass, hasBills } from '../lib/home.js'
import { dateText, monthOf, periodRange } from '../lib/periods.js'
import { argb, totals } from '../lib/wallet.js'
import { coverBubble } from '../parts.js'
import { accountBubble, dayBlock } from '../rows.js'
import { selectable } from '../select.js'
import { render, S, today, uiOf } from '../state.js'
import { glyph, h, icon } from '../ui.js'
import { lazyBlocks, routeName } from './home.js'

const ui = () => uiOf('filter', () => ({ query: emptyQuery(), minText: '', maxText: '', shown: null, from: null }))

/** A narrow window: the phone's pills instead of the side panel. */
const NARROW = matchMedia('(max-width: 900px)')

/** While a narrow window's pill has its choices open: draws them again after a change. */
let redrawOpen = null

function filterView(args) {
  const w = S.wallet
  const u = ui()
  const asked = queryOfArgs(args)
  if (asked) {
    // Opened with a query, as the phone opens FilterScreen with its arguments: it starts from that.
    setQuery(asked)
    history.replaceState(null, '', '#/filter')
  }
  const q = u.query
  const results = applyQuery(w, q)
  selectable(results.map(b => b.id))
  const narrow = NARROW.matches
  return h('div', { class: `filter-page${narrow ? ' narrow' : ''}` },
    pageHead({
      title: 'Filter',
      back: u.from ?? '#/mine',
      actions: isEmptyQuery(q) ? [] : [h('button', { class: 'text-button filter-reset', type: 'button', text: 'Reset', on: { click: () => { setQuery(emptyQuery()); render() } } })]
    }),
    searchRow(q),
    narrow ? pills(q) : null,
    h('div', { class: 'filter-grid' },
      narrow ? null : h('aside', { class: 'panel filter-panel', 'aria-label': 'Filters' }, sections()),
      h('div', { class: 'filter-results' }, summary(results), ...resultList(results))))
}

function setQuery(q) {
  const w = S.wallet
  const u = ui()
  u.query = q
  u.minText = q.minCents === null ? '' : typedAmount(q.minCents, w.format.decimal)
  u.maxText = q.maxCents === null ? '' : typedAmount(q.maxCents, w.format.decimal)
  u.shown = null
}

/** [q] changed into [next]: the results again, and the open choices with them. */
function change(next) {
  const u = ui()
  u.query = next
  u.shown = null
  render()
  redrawOpen?.()
}

// ---- the words ----------------------------------------------------------------------------------------

function searchRow(q) {
  const input = h('input', {
    type: 'search',
    class: 'search-input',
    placeholder: 'Search',
    'aria-label': 'Search',
    value: q.text,
    on: {
      input: e => change({ ...ui().query, text: e.target.value }),
      keydown: e => {
        if (e.key === 'Escape' && input.value) {
          e.preventDefault()
          e.stopPropagation()
          change({ ...ui().query, text: '' })
        } else if (e.key === 'ArrowDown') {
          const first = document.querySelector('.filter-results .bill-row')
          if (first) {
            e.preventDefault()
            first.focus()
          }
        }
      }
    }
  })
  const box = h('div', { class: 'search filter-search', on: { mousedown: e => { if (e.target === box || e.target.closest?.('.search-glass')) { e.preventDefault(); input.focus() } } } },
    h('span', { class: 'search-glass' }, icon('search')), input)
  return box
}

// ---- the filters --------------------------------------------------------------------------------------

/** A choice that is on or off. */
function chip(label, on, onClick, lead = null, attrs = {}) {
  return h('button', { class: `filter-chip${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on), on: { click: onClick }, ...attrs }, lead, h('span', { class: 'filter-chip-label', text: label }))
}

/** A titled block of the panel, with × to clear it while it is set. */
function section(key, title, isSet, clear, ...body) {
  return h('section', { class: 'filter-section', 'data-section': key },
    h('div', { class: 'filter-section-head' }, h('h2', { class: 'filter-section-title', text: title }),
      isSet ? h('button', { class: 'icon-button clear-section', type: 'button', 'aria-label': `Clear ${title}`, title: 'Clear', on: { click: clear } }, icon('close', 'icon small')) : null),
    ...body)
}

/** Chips for [options] ([{id, label, lead}]) where several may be on: [key] is the query's list. */
function listSection(key, title, options, attrs = () => ({})) {
  const q = ui().query
  const chosen = q[key]
  return section(key, title, chosen.length > 0, () => change({ ...ui().query, [key]: [] }),
    h('div', { class: 'filter-chips' }, options.map(o => chip(o.label, chosen.includes(o.id), () => change({ ...ui().query, [key]: toggled(ui().query[key], o.id) }), o.lead, attrs(o)))))
}

const typeSection = () => listSection('types', 'Bill type', BILL_TYPES.map(([id, label]) => ({ id, label })), o => ({ 'data-type': String(o.id) }))

const categorySection = () => listSection('categories', 'Category',
  categoryChoices(S.wallet).map(c => ({ id: c.id, label: c.name, lead: glyph(c.icon, 18) })), o => ({ 'data-category': String(o.id) }))

const ledgerSection = () => listSection('ledgers', 'Ledger', S.wallet.ledgers.map(l => ({ id: l.id, label: l.name, lead: coverBubble(l, 20) })), o => ({ 'data-ledger': String(o.id) }))

const accountSection = () => listSection('accounts', 'Account', S.wallet.accounts.map(a => ({ id: a.id, label: a.name.trim(), lead: accountBubble(a, 20) })), o => ({ 'data-account': String(o.id) }))

const tagSection = () => listSection('tags', 'Tags', S.wallet.tags.map(t => ({ id: t.id, label: t.name, lead: h('span', { class: 'tag-dot', style: { background: argb(t.color) } }) })), o => ({ 'data-tag': String(o.id) }))

/** Min and Max as typed in the owner's format, and the presets (AmountDialog), answering as typed. */
function amountSection(where = 'panel') {
  const w = S.wallet
  const u = ui()
  const q = u.query
  const field = (which, label) => h('input', {
    class: 'field-input amount-field',
    type: 'text',
    inputmode: 'decimal',
    placeholder: label,
    'aria-label': label,
    maxlength: '24',
    value: which === 'min' ? u.minText : u.maxText,
    'data-focus': `filter-${which}-${where}`,
    on: {
      input: e => {
        const text = e.target.value
        if (which === 'min') u.minText = text
        else u.maxText = text
        // Read as the phone's Confirm reads it: what can't be read is no limit.
        u.query = { ...u.query, [which === 'min' ? 'minCents' : 'maxCents']: readAmount(text, w) }
        u.shown = null
        render()
      }
    }
  })
  const preset = presetOf(q)
  return section('amount', 'Amount', q.minCents !== null || q.maxCents !== null, () => {
    u.minText = ''
    u.maxText = ''
    change({ ...u.query, minCents: null, maxCents: null })
  },
  h('div', { class: 'range-row' }, field('min', 'Min'), h('span', { class: 'range-dash', text: '–' }), field('max', 'Max')),
  h('div', { class: 'filter-chips' }, AMOUNT_PRESETS.map(([a, b], i) => chip(presetLabel([a, b]), preset === i, () => {
    if (preset === i) {
      u.minText = ''
      u.maxText = ''
      change({ ...u.query, minCents: null, maxCents: null })
    } else {
      u.minText = typedAmount(a * 100, w.format.decimal)
      u.maxText = typedAmount(b * 100, w.format.decimal)
      change({ ...u.query, minCents: a * 100, maxCents: b * 100 })
    }
  }, null, { 'data-preset': String(i) }))))
}

/** A day of the span, or its name while unset; it opens the date picker. */
function dateChip(which, label, className = 'date-chip') {
  const w = S.wallet
  const q = ui().query
  const day = q[which]
  const t = today()
  const b = h('button', {
    class: `${className}${day !== null ? ' on' : ''}`,
    type: 'button',
    'aria-label': label,
    'data-when': which,
    text: day === null ? label : dateText(day, t),
    on: {
      click: async () => {
        const picked = await datePicker(b, { day: day ?? t, today: t, firstDayOfWeek: w.settings.firstDayOfWeek })
        if (picked !== null) change({ ...ui().query, [which]: picked })
      }
    }
  })
  return b
}

/** From and To, and a period picked whole: a week, an accounting month, a year or any span. */
function timeSection() {
  const w = S.wallet
  const q = ui().query
  const t = today()
  const pick = h('button', {
    class: 'icon-button',
    type: 'button',
    'aria-label': 'Period',
    title: 'Period',
    on: {
      click: () => {
        const period = q.start !== null && q.end !== null ? { kind: 'custom', start: q.start, end: q.end } : { kind: 'month', ym: monthOf(t, w.rules) }
        periodPicker(pick, {
          period,
          kinds: ['week', 'month', 'year', 'custom'],
          rules: w.rules,
          today: t,
          has: p => hasBills(w, p),
          onChange: p => {
            const r = periodRange(p, w.rules)
            change({ ...ui().query, start: r.start, end: r.end })
          }
        })
      }
    }
  }, icon('calendar'))
  return section('time', 'Time', q.start !== null || q.end !== null, () => change({ ...ui().query, start: null, end: null }),
    h('div', { class: 'range-row' }, dateChip('start', 'From'), h('span', { class: 'range-dash', text: '–' }), dateChip('end', 'To'), pick))
}

function sections() {
  return [typeSection(), categorySection(), ledgerSection(), accountSection(), S.wallet.tags.length ? tagSection() : null, amountSection(), timeSection()]
}

/** The narrow window's row (FilterScreen's DropPills): each opens its choices under it. */
function pills(q) {
  const pill = (key, label, on, build) => h('button', {
    class: `pill filter-pill${on ? ' on' : ''}`,
    type: 'button',
    'aria-haspopup': 'dialog',
    'data-pill': key,
    on: { click: e => openChoices(e.currentTarget, build) }
  }, label, icon('down', 'icon tiny'))
  return h('div', { class: 'filter-pills', role: 'group', 'aria-label': 'Filters' },
    pill('types', 'Bill type', q.types.length > 0, typeSection),
    pill('categories', 'Category', q.categories.length > 0, categorySection),
    pill('ledgers', 'Ledger', q.ledgers.length > 0, ledgerSection),
    pill('accounts', 'Account', q.accounts.length > 0, accountSection),
    S.wallet.tags.length ? pill('tags', 'Tags', q.tags.length > 0, tagSection) : null,
    pill('amount', 'Amount', q.minCents !== null || q.maxCents !== null, () => amountSection('pop')),
    dateChip('start', 'From', 'pill filter-pill'),
    dateChip('end', 'To', 'pill filter-pill'))
}

function openChoices(pill, build) {
  // At the pill's corner rather than the pill: the page drawn again after each choice replaces it.
  const r = pill.getBoundingClientRect()
  const box = h('div', { class: 'filter-choices' })
  const p = popover({ x: r.left, y: r.bottom }, box, { className: 'filter-pop', onClose: () => { if (redrawOpen === draw) redrawOpen = null } })
  function draw() {
    // The choice the keyboard was on stays under it.
    const was = box.contains(document.activeElement) ? Object.entries(document.activeElement.dataset)[0] : null
    box.replaceChildren(build())
    p.place()
    if (was) box.querySelector(`[data-${was[0]}="${CSS.escape(was[1])}"]`)?.focus()
  }
  redrawOpen = draw
  draw()
}

// ---- the results --------------------------------------------------------------------------------------

/** Records, Expenses and Income over what the query keeps (SummaryCell). */
function summary(results) {
  const w = S.wallet
  const t = totals(results)
  const cell = (label, value) => h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: label }), h('div', { class: 'stat-value', text: value }))
  const figures = [String(results.length), w.money(t.expense), w.money(t.income)]
  return h('div', { class: `panel filter-summary stats-row${fitClass(figures)}` }, cell('Records', figures[0]), cell('Expenses', figures[1]), cell('Income', figures[2]))
}

function resultList(results) {
  if (!results.length) return [emptyNote('No bills')]
  return lazyBlocks([...byDay(results)].map(([day, bills]) => () => dayBlock(day, bills)), ui())
}

// ---- coming and going ---------------------------------------------------------------------------------

const nameOf = hash => decodeURIComponent(String(hash).replace(/^#\/?/, '').split('/')[0] ?? '')

// Back goes where the Filter was opened from: Home's search, Reports, or Mine.
addEventListener('hashchange', ev => {
  const to = new URL(ev.newURL).hash
  const from = new URL(ev.oldURL).hash
  if (nameOf(to) === 'filter' && nameOf(from) !== 'filter') ui().from = from || '#/'
})

// Wide to narrow and back: the panel becomes the pills.
NARROW.addEventListener('change', () => {
  if (S.wallet && routeName() === 'filter' && !anyLayer() && !S.editor) render()
})

export const routes = {
  filter: { nav: 'mine', title: 'Filter', view: filterView }
}
