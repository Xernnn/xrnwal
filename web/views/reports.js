// Reports (ui/Reports.kt, ui/Charts.kt): the period (a week, an accounting month, a year of them or
// any span) over the bills the filter lets through, counted as Home counts them. The trend with its
// average, the spending pace, the days' shades and weekday averages, the category ranking with its
// pie, the twelve months' income and expenses and category mix, net assets, and the ten largest
// bills. A ranking row opens the bills it counts; a top bill opens the bill.

import { anyLayer, emptyNote, periodSwitcher, segmented, sheet, typingIn } from '../components.js'
import {
  average, averageUnits, budgetAt, byMonths, categoryBills, categorySum, daily, dearestDay, filterChanged, flows as monthFlows, focusMonth, inRange, liveFilter, mix,
  monthWindow, NO_FILTER, openingFilter, pace, pointTitle, reportBills, shadeCuts, topBills, trend, trendScale, weekdayAverages, withBudget
} from '../lib/insights.js'
import { percent } from '../lib/money.js'
import { netWorth } from '../lib/networth.js'
import { defaultLedgers, sameIds } from '../lib/picks.js'
import { dayHeader, following, MONTH_NAMES, monthLabel, monthOf, periodLabel, periodOf, periodRange, samePeriod, shiftPeriod, shortDay, timeText, yearOf } from '../lib/periods.js'
import { ALL_LEDGERS, argb, billCount, billDay, billMinutes, EXPENSE, INCOME, totals } from '../lib/wallet.js'
import { coverBubble, ledgerPicker } from '../parts.js'
import { accountBubble, billDays, billRow } from '../rows.js'
import { amounts, arrows, dark, go, hidden, local, onNewDay, onPicksBack, openEditor, render, S, setLocal, today, uiOf } from '../state.js'
import { bubble, h, icon } from '../ui.js'
import { flowChart, heatChart, mixChart, netChart, paceChart, pieChart, svg, trendChart, weekdayBars } from './reports-charts.js'

const RANK_DARK = ['#3987E5', '#D95926', '#199E70', '#C98500', '#D55181', '#0CA30C', '#9085E9', '#E66767']
const RANK_LIGHT = ['#2A78D6', '#EB6834', '#1BAF7A', '#EDA100', '#E87BA4', '#008300', '#6250D6', '#E34948']

/** The ranking colours of this theme, and Other's grey (ui/Reports.kt's categoryColours). */
export function rankColours() {
  return { ranked: dark() ? RANK_DARK : RANK_LIGHT, other: dark() ? '#8E9399' : '#A3A8AE' }
}

const KINDS = ['week', 'month', 'year', 'fy', 'custom']
const TYPE_NAMES = { [EXPENSE]: 'Expenses', [INCOME]: 'Income' }
const sideOf = type => (type === EXPENSE ? 'expense' : 'income')

/**
 * What Reports shows, kept while the page is open; a chart's picked point goes with its period. The
 * filter opens on the default ledger, and while its ledgers are that one alone ([asOpened]) they follow
 * it, as Home does (docs/default-ledger.md).
 */
const ui = () => uiOf('reports', () => ({
  period: { kind: 'month', ym: monthOf(today(), S.wallet.rules) },
  filter: NO_FILTER,
  asOpened: true,
  topLevel: true,
  expanded: { [EXPENSE]: false, [INCOME]: false },
  trendType: EXPENSE,
  topType: EXPENSE,
  picks: {}
}))

// Another section opened, or the page opened anew: the filter's ledgers go back to the default ledger.
onPicksBack(() => {
  if (S.ui.reports) S.ui.reports.asOpened = true
})

/**
 * The filter as it stands: without ids gone since, and on the default ledger as it now is while
 * [asOpened], or once every ledger picked is deleted, as Home goes back to it.
 */
function liveReportFilter(u, w) {
  const picked = u.filter.ledgers.length
  u.filter = liveFilter(u.filter, w)
  if (picked && !u.filter.ledgers.length) u.asOpened = true
  if (u.asOpened && !sameIds(u.filter.ledgers, defaultLedgers(w))) {
    u.filter = { ...u.filter, ledgers: defaultLedgers(w) }
    u.picks = {}
  }
  return u.filter
}

function setPeriod(period) {
  if (movePeriod(period)) render()
}

function movePeriod(period) {
  const u = ui()
  if (samePeriod(period, u.period)) return false
  u.period = period
  u.picks = {}
  u.expanded = { [EXPENSE]: false, [INCOME]: false }
  return true
}

onNewDay((before, now) => {
  if (S.ui.reports) movePeriod(following(S.ui.reports.period, before, now, S.wallet.rules))
})

function setFilter(filter) {
  const u = ui()
  u.filter = filter
  u.asOpened = sameIds(filter.ledgers, defaultLedgers(S.wallet))
  u.picks = {}
  render()
}

/** A picked point of chart [name], or null: kept in the view's state without drawing the page again. */
const pick = name => ({ pinned: () => ui().picks[name] ?? null, pin: i => (ui().picks[name] = i) })

// ---- the frame -----------------------------------------------------------------------------------

const wideQuery = typeof matchMedia === 'function' ? matchMedia('(min-width: 1000px)') : null
const wide = () => !!wideQuery?.matches

function reportsView(args) {
  if (args[0] === 'category') return categoryView(args)
  const w = amounts()
  const t = today()
  const u = ui()
  liveReportFilter(u, w)
  const period = u.period
  const range = periodRange(period, w.rules)
  const bills = reportBills(w, u.filter, t)
  const inPeriod = inRange(bills, range)
  const tt = totals(inPeriod)
  const a = arrows(w.settings)
  const months = monthWindow(period, range, w.rules)
  const focus = focusMonth(period, months, t, w.rules)
  // The budget line and Net Assets: as Reports opens, or over every ledger in use, not for a filtered few.
  const plain = withBudget(u.filter, w)

  const cards = {
    trend: trendCard(bills, inPeriod, period, range),
    pace: period.kind === 'custom' ? null : paceCard(bills, period, !plain),
    daily: dailyCard(bills, range),
    expenses: rankingCard(inPeriod, EXPENSE, tt.expense),
    income: rankingCard(inPeriod, INCOME, tt.income),
    flow: flowCard(bills, months, focus),
    mix: mixCard(bills, months, focus),
    // Not for a filtered few, which net assets don't follow, and not past Accounts' eye.
    net: !plain || hidden() ? null : netCard(months, focus),
    top: topCard(inPeriod)
  }
  // Wide: the trend across, then two columns; narrow: one, in the phone's order.
  const layout = wide()
    ? [cards.trend, h('div', { class: 'report-columns' },
      h('div', { class: 'report-stack' }, cards.pace, cards.expenses, cards.flow, cards.net),
      h('div', { class: 'report-stack' }, cards.daily, cards.income, cards.mix, cards.top))]
    : [h('div', { class: 'report-stack' }, cards.trend, cards.pace, cards.daily, cards.expenses, cards.income, cards.flow, cards.mix, cards.net, cards.top)]

  return h('div', { class: 'reports' },
    topBar(bills),
    filterChanged(u.filter, w) ? filterChips() : null,
    h('div', { class: 'panel stats-row report-totals' },
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, h('span', { class: 'arrow expense-arrow', text: a.expense }), 'Expenses'), h('div', { class: 'stat-value', text: w.money(tt.expense) })),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, h('span', { class: 'arrow income-arrow', text: a.income }), 'Income'), h('div', { class: 'stat-value', text: w.money(tt.income) })),
      h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Balance' }), h('div', { class: 'stat-value', text: w.money(tt.income - tt.expense) }))),
    layout)
}

function switcherFor(bills = null) {
  const w = amounts()
  const has = bills && (p => {
    const r = periodRange(p, w.rules)
    return bills.some(b => {
      const d = billDay(b)
      return d >= r.start && d <= r.end
    })
  })
  const switcher = periodSwitcher({ period: ui().period, kinds: KINDS, rules: w.rules, today: today(), has, onChange: setPeriod })
  switcher.querySelector('button:first-child')?.setAttribute('title', 'Previous (←)')
  switcher.querySelector('button:last-child')?.setAttribute('title', 'Next (→)')
  return switcher
}

function topBar(bills) {
  const u = ui()
  const f = u.filter
  // The ledger chip is the filter's ledgers: one names it, several are counted.
  const chosen = f.ledgers.length === 0 ? ALL_LEDGERS : f.ledgers.length === 1 ? f.ledgers[0] : -1
  const chip = ledgerPicker(chosen, id => setFilter({ ...f, ledgers: id === ALL_LEDGERS ? [] : [id] }), { archived: true })
  if (chosen === -1) chip.querySelector('.ledger-name').textContent = `${f.ledgers.length} ledgers`
  return h('div', { class: 'topbar report-bar' },
    chip,
    switcherFor(bills),
    h('button', { class: 'pill', type: 'button', text: u.topLevel ? 'Top level category' : 'All categories', on: { click: () => { u.topLevel = !u.topLevel; render() } } }),
    h('span', { class: 'topbar-gap' }),
    h('button', { class: `pill filter-button${filterChanged(f, S.wallet) ? ' on' : ''}`, type: 'button', title: 'Filter (F)', 'aria-haspopup': 'dialog', on: { click: () => filterSheet() } }, icon('filter', 'icon small'), 'Filter'))
}

/** The filter's choices as lit chips, each with its own ×; a lone ledger is the ledger chip's. Reset goes back to the default ledger. */
function filterChips() {
  const w = amounts()
  const f = ui().filter
  const chip = (lead, name, drop) => h('span', { class: 'filter-chip on' },
    h('button', { class: 'filter-chip-name', type: 'button', on: { click: () => filterSheet() } }, lead, h('span', { text: name })),
    h('button', { class: 'filter-chip-drop', type: 'button', 'aria-label': `Remove ${name}`, title: `Remove ${name}`, on: { click: drop } }, icon('close', 'icon tiny')))
  return h('div', { class: 'filter-chips' },
    f.ledgers.length > 1 ? f.ledgers.map(id => chip(coverBubble(w.ledgerById.get(id), 20), w.ledgerById.get(id).name, () => setFilter({ ...f, ledgers: f.ledgers.filter(x => x !== id) }))) : null,
    f.accounts.map(id => chip(accountBubble(w.accountById.get(id), 20), w.accountById.get(id).name.trim(), () => setFilter({ ...f, accounts: f.accounts.filter(x => x !== id) }))),
    f.tags.map(id => {
      const tag = w.tagById.get(id)
      return chip(h('span', { class: 'tag-dot', style: { background: argb(tag.color) } }), tag.name, () => setFilter({ ...f, tags: f.tags.filter(x => x !== id) }))
    }),
    h('button', { class: 'text-button filter-reset', type: 'button', text: 'Reset', on: { click: () => setFilter(openingFilter(w)) } }))
}

/**
 * The filter sheet (ReportFilterDialog): tags, ledgers and accounts, Reset (back to the default ledger
 * alone, as Reports opens) and Confirm. Archived ledgers' chips come after the others under
 * "Archived": picked, they count (docs/archived.md).
 */
function filterSheet() {
  const w = amounts()
  let draft = { ...ui().filter }
  const s = sheet({ title: 'Filter', size: 'medium', className: 'filter-sheet' })
  const chips = (key, options) => h('div', { class: 'filter-options' }, options.map(([id, name, lead]) => {
    const on = draft[key].includes(id)
    return h('button', {
      class: `filter-chip option${on ? ' on' : ''}`,
      type: 'button',
      'aria-pressed': String(on),
      'data-filter': `${key}-${id}`,
      on: { click: ev => { draft = { ...draft, [key]: on ? draft[key].filter(x => x !== id) : [...draft[key], id] }; draw(ev.detail === 0) } }
    }, lead, h('span', { text: name }))
  }))
  const group = (title, key, options, archived = []) => h('section', { class: 'filter-group', 'data-group': key },
    h('h3', { class: 'filter-group-title', text: title }),
    options.length ? chips(key, options) : h('div', { class: 'muted', text: 'None yet' }),
    archived.length ? [h('h4', { class: 'filter-group-sub', text: 'Archived' }), chips(key, archived)] : null)
  // A chip chosen from the keyboard keeps it; one clicked leaves Enter to Confirm.
  const draw = (keyboard = false) => {
    const focused = document.activeElement?.dataset?.filter
    s.setBody([
      group('Tags', 'tags', w.tags.map(t => [t.id, t.name, h('span', { class: 'tag-dot', style: { background: argb(t.color) } })])),
      group('Ledgers', 'ledgers', w.ledgersInUse.map(l => [l.id, l.name, coverBubble(l, 22)]), w.archivedLedgers.map(l => [l.id, l.name, coverBubble(l, 22)])),
      group('Accounts', 'accounts', w.accounts.map(a => [a.id, a.name.trim(), accountBubble(a, 22)]))
    ])
    if (focused && keyboard) s.body.querySelector(`[data-filter="${focused}"]`)?.focus()
    else if (focused) s.el.focus()
  }
  draw()
  s.setActions([
    { label: 'Reset', run: () => { draft = openingFilter(w); draw() } },
    { label: 'Confirm', primary: true, run: () => { s.close(); setFilter(draft) } }
  ])
}

// ---- cards ---------------------------------------------------------------------------------------

function card(name, { title = null, label = null, aside = null, tools = null, className = '' }, ...body) {
  return h('section', { class: `panel report-card ${className}`, 'data-card': name, 'aria-label': label ?? title ?? name },
    title || aside || tools ? h('div', { class: 'card-head' }, title ? h('h2', { class: 'card-title', text: title }) : null, h('span', { class: 'topbar-gap' }), aside, tools) : null,
    body)
}

/** A figure with its label under it, a short line of its series' colour beside the label. */
function figure(value, label, mark = null) {
  const v = h('div', { class: 'figure-value', text: value })
  const l = h('span', { text: label })
  return { el: h('div', { class: 'figure' }, v, h('div', { class: 'figure-label' }, mark ? h('span', { class: `figure-mark ${mark}` }) : null, l)), value: v, label: l }
}

const typeSwitch = (type, onChange, label) => segmented([[EXPENSE, 'Expenses'], [INCOME, 'Income']], type, onChange, { label, className: 'type-switch' })

/** The trend's two looks (FitToggle): lit when fitted to the card, dark when it scrolls. */
function fitToggle(fit) {
  const mark = svg('svg', { viewBox: '0 0 24 24', class: 'icon small', 'aria-hidden': 'true' }, svg('path', { d: 'M4 7l5 5-5 5' }), svg('path', { d: 'M20 7l-5 5 5 5' }))
  return h('button', {
    class: `fit-toggle${fit ? ' on' : ''}`,
    type: 'button',
    'aria-pressed': String(fit),
    'aria-label': fit ? 'Scroll the chart' : 'Fit the chart',
    title: fit ? 'Scroll the chart' : 'Fit the chart',
    on: { click: () => { setLocal('trendScroll', fit); render() } }
  }, mark)
}

function trendCard(bills, inPeriod, period, range) {
  const w = amounts()
  const t = today()
  const u = ui()
  const type = u.trendType
  const total = totals(inPeriod)[sideOf(type)]
  const avg = average(total, averageUnits(period, range, t, w.rules))
  const points = trend(bills, period, range, type, w.rules)
  const monthly = byMonths(period)
  // Kept on this laptop: the phone's own choice (trendScroll) never travels.
  const fit = local('trendScroll', false) !== true
  const chart = trendChart({
    points,
    scale: trendScale(points),
    average: total === 0 ? null : avg,
    monthly,
    fit,
    ...pick(`trend-${type}`),
    title: i => `${pointTitle(points[i], monthly)}  ${w.money(points[i].cents)}`,
    focusDay: monthly ? null : t
  })
  return card('trend', { label: 'Trend', className: 'trend-card' },
    h('div', { class: 'trend-head' },
      h('div', { class: 'figures trend-figures' },
        h('div', { class: 'figure' }, h('div', { class: 'figure-value big', text: w.money(total) }), h('div', { class: 'figure-label', text: TYPE_NAMES[type] })),
        total === 0 ? null : h('div', { class: 'figure' }, h('div', { class: 'figure-value big', text: w.money(avg) }), h('div', { class: 'figure-label' }, h('span', { class: 'figure-mark mark-dashed-accent' }), h('span', { text: 'Average' })))),
      h('span', { class: 'topbar-gap' }),
      fitToggle(fit),
      typeSwitch(type, v => { u.trendType = v; render() }, 'Trend')),
    chart)
}

function paceCard(bills, period, active) {
  const w = amounts()
  const t = today()
  // A month's budget with what rollover carried into it, as Home's card has it: not for a filtered few.
  const budget = !active && period.kind === 'month' ? w.overall(period.ym, t)?.budgetCents ?? null : null
  const p = pace(bills, period, t, w.rules, budget)
  if (!p) return null
  const monthly = byMonths(period)
  const nowLabel = periodLabel(period, w.rules, t)
  const thenLabel = periodLabel(p.before, w.rules, t)
  // A financial year's months start at its own first month.
  const first = period.kind === 'fy' ? w.rules.fyStartMonth - 1 : 0
  const stepLabel = at => (monthly ? MONTH_NAMES[(first + at) % 12] : shortDay(p.range.start + at))
  const now = figure('', nowLabel, 'mark-accent')
  const then = figure('', '', 'mark-muted')
  const plan = p.budget !== null ? figure('', 'Budget', 'mark-dashed') : null
  const aside = h('span', { class: 'card-aside' })
  const chart = paceChart({
    pace: p,
    nowLabel,
    thenLabel,
    ...pick('pace'),
    valueText: at => `${stepLabel(at)}  ${w.money(p.now[at])}  ${w.money(p.against[at].cents)}`,
    show: at => {
      aside.textContent = stepLabel(at)
      now.value.textContent = w.money(p.now[at])
      then.value.textContent = w.money(p.against[at].cents)
      then.label.textContent = p.against[at].label
      if (plan) plan.value.textContent = w.money(budgetAt(p, at))
    }
  })
  return card('pace', { title: 'Spending pace', aside }, h('div', { class: 'figures' }, now.el, then.el, plan?.el), chart)
}

function dailyCard(bills, range) {
  const w = amounts()
  const t = today()
  const byDay = daily(bills, range)
  if (!byDay.size) return null
  const first = w.rules.firstDayOfWeek
  const calendar = range.end - range.start + 1 <= 42
  const aside = h('span', { class: 'card-aside' })
  const text = day => `${dayHeader(day)}  ${w.money(byDay.get(day) ?? 0)}`
  const chart = heatChart({
    range,
    byDay,
    cuts: shadeCuts(byDay.values()),
    today: t,
    first,
    ...pick('daily'),
    fallback: dearestDay(byDay),
    valueText: text,
    show: day => (aside.textContent = day === null ? '' : text(day))
  })
  return card('daily', { title: 'Daily spending', aside }, chart,
    h('div', { class: 'card-sub', text: 'Average' }),
    weekdayBars(weekdayAverages(bills, range, t), first, !calendar))
}

function rankingCard(inPeriod, type, total) {
  const w = amounts()
  const u = ui()
  const ranks = w.ranking(inPeriod, type, u.topLevel)
  const palette = rankColours()
  const colourOf = i => palette.ranked[i] ?? palette.other
  const open = r => go(`#/reports/category/${type}/${r.category?.id ?? 'none'}/${u.topLevel ? 'top' : 'all'}`)
  const name = type === EXPENSE ? 'expenses' : 'income'
  const head = { title: TYPE_NAMES[type], label: `${TYPE_NAMES[type]} ranking`, aside: h('span', { class: 'card-figure', text: w.money(total) }), className: 'ranking' }
  if (!ranks.length) return card(name, head, h('div', { class: 'empty', text: 'No bills' }))
  const shown = u.expanded[type] ? ranks : ranks.slice(0, 5)
  let rows = []
  const pie = pieChart(ranks.map(r => r.share), ranks.map((_, i) => colourOf(i)), {
    onHover: i => light(i),
    onPick: i => open(ranks[i])
  })
  const light = i => {
    pie.light(i)
    rows.forEach((r, k) => r.classList.toggle('lit', k === i))
  }
  rows = shown.map((r, i) => h('button', {
    class: 'rank-row',
    type: 'button',
    'data-category': String(r.category?.id ?? 'none'),
    on: { click: () => open(r), pointerenter: () => light(i), pointerleave: () => light(null), focus: () => light(i), blur: () => light(null) }
  }, bubble(r.category?.icon ?? '⭐', 44),
  h('div', { class: 'rank-body' },
    h('div', { class: 'rank-line' }, h('span', { class: 'rank-name', text: `${i + 1} ${r.category?.name ?? 'Uncategorised'}` }), h('span', { class: 'rank-amount', text: w.money(type === EXPENSE ? -r.cents : r.cents) })),
    h('div', { class: 'rank-line muted' }, h('span', { class: 'rank-share', text: percent(r.share) }), h('span', { text: billCount(r.count) })),
    h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: { width: `${Math.max(1, Math.min(100, r.share))}%`, background: colourOf(i) } })))))
  return card(name, head,
    pie,
    h('div', { class: 'rank-rows' }, rows),
    ranks.length > 5 ? h('button', { class: 'more', type: 'button', 'aria-label': u.expanded[type] ? 'Show fewer' : 'Show all', title: u.expanded[type] ? 'Show fewer' : 'Show all', on: { click: () => { u.expanded[type] = !u.expanded[type]; render() } } }, icon(u.expanded[type] ? 'up2' : 'down2')) : null)
}

const monthYear = ym => `${MONTH_NAMES[ym % 12]} ${yearOf(ym)}`

function flowCard(bills, months, focus) {
  const w = amounts()
  const list = monthFlows(bills, months, w.rules)
  if (list.every(f => f.income === 0 && f.expense === 0)) return null
  const income = figure('', 'Income', 'mark-income')
  const expense = figure('', 'Expenses', 'mark-expense')
  const net = figure('', 'Net', 'mark-ink')
  const aside = h('span', { class: 'card-aside' })
  const chart = flowChart({
    flows: list,
    ...pick('flow'),
    fallback: Math.max(months.indexOf(focus), 0),
    valueText: i => `${monthYear(list[i].ym)}  ${w.money(list[i].income)}  ${w.money(list[i].expense)}  ${w.money(list[i].net)}`,
    show: i => {
      const f = list[i]
      aside.textContent = monthYear(f.ym)
      income.value.textContent = w.money(f.income)
      expense.value.textContent = w.money(f.expense)
      net.value.textContent = w.money(f.net)
    }
  })
  return card('flow', { title: 'Income and expenses', aside }, h('div', { class: 'figures' }, income.el, expense.el, net.el), chart)
}

function mixCard(bills, months, focus) {
  const w = amounts()
  const slices = mix(w, bills, months, w.rules)
  if (!slices.length) return null
  const palette = rankColours()
  const colours = slices.map((s, i) => (s.category === null ? palette.other : palette.ranked[i] ?? palette.other))
  const aside = h('span', { class: 'card-aside' })
  const totalOf = m => slices.reduce((s, sl) => s + sl.perMonth[m], 0)
  const chart = mixChart({
    slices,
    months,
    colours,
    ...pick('mix'),
    fallback: Math.max(months.indexOf(focus), 0),
    valueText: m => `${MONTH_NAMES[months[m] % 12]}  ${w.money(totalOf(m))}`,
    show: m => (aside.textContent = `${MONTH_NAMES[months[m] % 12]}  ${w.money(totalOf(m))}`)
  })
  return card('mix', { title: 'Categories by month', aside }, chart)
}

function netCard(months, focus) {
  const w = amounts()
  const t = today()
  const points = netWorth(w, t, { through: months[months.length - 1] })
  if (points.length < 2) return null
  const label = ym => monthLabel(ym, t)
  const value = figure('', '', 'mark-accent')
  const change = figure('', '')
  const aside = h('span', { class: 'card-aside' })
  const opened = points.findIndex(p => p.ym === focus)
  const chart = netChart({
    points,
    ...pick('net'),
    fallback: opened >= 0 ? opened : points.length - 1,
    valueText: i => `${label(points[i].ym)}  ${w.money(points[i].cents)}`,
    show: i => {
      const p = points[i]
      aside.textContent = label(p.ym)
      value.value.textContent = w.money(p.cents)
      value.label.textContent = label(p.ym)
      change.el.hidden = i === 0
      if (i > 0) {
        change.value.textContent = w.signed(p.cents - points[i - 1].cents)
        change.label.textContent = `vs ${label(points[i - 1].ym)}`
      }
    }
  })
  return card('net', { title: 'Net Assets', aside }, h('div', { class: 'figures' }, value.el, change.el), chart)
}

/** A top bill: the bill's row with its rank on its icon and its date beside its time. */
function rankedRow(bill, rank) {
  const row = billRow(bill)
  const lead = row.firstElementChild
  const wrap = h('span', { class: 'ranked-bubble' })
  row.replaceChild(wrap, lead)
  wrap.append(lead, h('span', { class: 'rank-badge', text: String(rank) }))
  const time = row.querySelector('.row-time')
  if (time?.lastChild?.nodeType === Node.TEXT_NODE) time.lastChild.textContent = `${shortDay(billDay(bill))} ${timeText(billMinutes(bill))}`
  return row
}

function topCard(inPeriod) {
  const u = ui()
  const top = topBills(inPeriod, u.topType)
  return card('top', { title: 'Bill Amount Ranking TOP 10', tools: typeSwitch(u.topType, v => { u.topType = v; render() }, 'Top bills'), className: 'top-card' },
    top.length
      ? h('div', { class: 'rows top-rows' }, top.map((b, i) => rankedRow(b, i + 1)))
      : h('div', { class: 'top-empty' }, h('button', { class: 'link-button', type: 'button', text: 'Please add a bill', disabled: !!S.readOnly, on: { click: () => openEditor() } })))
}

// ---- a category's bills --------------------------------------------------------------------------

/** #/reports/category/<type>/<id|none>/<top|all>: the bills one ranking row counts, by day. */
function categoryView(args) {
  const w = amounts()
  const t = today()
  const u = ui()
  liveReportFilter(u, w)
  const type = Number(args[1]) === INCOME ? INCOME : EXPENSE
  const id = args[2] === 'none' || args[2] === undefined ? null : Number(args[2])
  const topLevel = args[3] !== 'all'
  const category = id === null ? null : w.categoryById.get(id) ?? null
  const name = category?.name ?? 'Uncategorised'
  const range = periodRange(u.period, w.rules)
  const inPeriod = inRange(reportBills(w, u.filter, t), range)
  const mine = categoryBills(w, inPeriod, type, category ? id : null, topLevel)
  const all = totals(inPeriod)[sideOf(type)]
  const sum = categorySum(w, mine, type, category ? id : null, topLevel)
  // At the top level, the subcategories under it, each opening its own bills; not the other parts of a split bill.
  const subs = topLevel && category ? w.ranking(mine, type, false).filter(r => r.category && w.rankKey(r.category.id, true) === id) : []
  return h('div', { class: 'reports category-bills' },
    h('div', { class: 'topbar page-head category-head' },
      h('a', { class: 'icon-button', href: '#/reports', 'aria-label': 'Back', title: 'Back (Esc)' }, icon('back')),
      bubble(category?.icon ?? '⭐', 34),
      h('h1', { class: 'title', text: name }),
      h('span', { class: 'topbar-gap' }),
      switcherFor()),
    filterChanged(u.filter, w) ? filterChips() : null,
    h('div', { class: 'panel figures category-summary' },
      h('div', { class: 'figure' }, h('div', { class: `figure-value big ${sideOf(type)}`, text: w.money(sum) }), h('div', { class: 'figure-label', text: TYPE_NAMES[type] })),
      h('div', { class: 'figure' }, h('div', { class: 'figure-value', text: percent(all ? (sum * 100) / all : 0) }), h('div', { class: 'figure-label', text: `of ${TYPE_NAMES[type]}` })),
      h('div', { class: 'figure' }, h('div', { class: 'figure-value', text: String(mine.length) }), h('div', { class: 'figure-label', text: mine.length === 1 ? 'Bill' : 'Bills' })),
      h('div', { class: 'figure' }, h('div', { class: 'figure-value', text: w.money(average(sum, averageUnits(u.period, range, t, w.rules))) }), h('div', { class: 'figure-label', text: byMonths(u.period) ? 'Monthly avg' : 'Daily avg' }))),
    subs.length > 1
      ? h('div', { class: 'sub-chips' }, subs.map(r => h('a', { class: 'sub-chip', href: `#/reports/category/${type}/${r.category.id}/all` },
        bubble(r.category.icon, 26), h('span', { class: 'sub-name', text: r.category.name }), h('span', { class: 'muted', text: `${w.money(r.cents)}  ${percent(r.share)}` }))))
      : null,
    mine.length ? billDays(mine, { categories: new Set(w.categories.filter(c => category && w.rankKey(c.id, topLevel) === id).map(c => c.id)) }) : emptyNote('No bills'))
}

// ---- keys ----------------------------------------------------------------------------------------

const onReports = () => /^#\/reports(\/|$)/.test(location.hash)

if (typeof document !== 'undefined') {
  // ← and → step the period, T goes to today's, F opens the filter; Escape leaves a category's bills.
  document.addEventListener('keydown', ev => {
    if (!onReports() || !S.wallet || ev.defaultPrevented || ev.isComposing || anyLayer() || S.editor) return
    if (ev.ctrlKey || ev.metaKey || ev.altKey || typingIn(ev.target)) return
    const u = ui()
    const sub = location.hash.startsWith('#/reports/')
    // On a chart the arrows are the chart's, even at its ends.
    const onChart = ev.target?.getAttribute?.('role') === 'slider'
    if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && !onChart) {
      ev.preventDefault()
      setPeriod(shiftPeriod(u.period, ev.key === 'ArrowLeft' ? -1 : 1))
    } else if (ev.key === 't' || ev.key === 'T') {
      ev.preventDefault()
      setPeriod(periodOf(u.period.kind === 'custom' ? 'month' : u.period.kind, today(), S.wallet.rules))
    } else if ((ev.key === 'f' || ev.key === 'F') && !sub) {
      ev.preventDefault()
      filterSheet()
    } else if (ev.key === 'Escape' && sub) {
      ev.preventDefault()
      go('#/reports')
    }
  })
  // The cards go in one column or two by the window's width.
  wideQuery?.addEventListener('change', () => {
    if (onReports() && !location.hash.startsWith('#/reports/') && !anyLayer()) render()
  })
}

export const routes = {
  reports: { nav: 'reports', title: 'Reports', view: reportsView }
}
