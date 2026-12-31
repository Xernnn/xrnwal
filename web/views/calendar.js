// The Calendar (ui/Home.kt's CalendarScreen, CalendarPage and DayCell): an accounting month as Start
// of Month places it (from a 25th to the next 24th, say), each day with its expense and income, the
// month's Expenses, Income and Balance (the month's own, never carried), and the bills of the day
// picked, counted as Home counts them in the ledger Home shows. + adds a bill on the day picked.
// Better on a laptop: the arrow keys move the day, PageUp and PageDown (or [ and ]) turn the month,
// Home and End go to its first and last day, Enter or a double click adds a bill on the day, and T
// comes back to today.

import { anyLayer, menu, pageHead, periodSwitcher, typingIn, weekdayNames } from '../components.js'
import { emptyQuery, filterHash } from '../lib/filter.js'
import { calendarPage, dayBills, fitClass, hasBills, moveDay, namesMonth, spansMonths, turnMonth } from '../lib/home.js'
import { dateText, dayHeader, inRange, MONTH_NAMES, monthOf, monthRange, spanText, ymd } from '../lib/periods.js'
import { ledgerPicker } from '../parts.js'
import { dayBlock } from '../rows.js'
import { selectable } from '../select.js'
import { amounts, arrows, go, onNewDay, openEditor, render, S, shownLedger, today, uiOf } from '../state.js'
import { h, icon } from '../ui.js'
import { routeName } from './home.js'

const ui = () => uiOf('calendar', () => {
  const t = today()
  return { ym: monthOf(t, S.wallet.rules), day: t }
})

onNewDay((before, now) => {
  const u = S.ui.calendar
  if (u?.day === before) Object.assign(u, { day: now, ym: monthOf(now, S.wallet.rules) })
})

function calendarView() {
  const w = S.wallet
  const t = today()
  const u = ui()
  // Start of Month changed since the day was picked, here or on the phone: the day finds its month.
  if (!inRange(u.day, monthRange(u.ym, w.rules))) u.ym = monthOf(u.day, w.rules)
  const ledgerId = shownLedger()
  const page = calendarPage(w, u.ym, ledgerId, t)
  const head = pageHead({
    title: 'Calendar',
    children: [
      ledgerPicker(ledgerId, id => { const home = uiOf('home'); home.ledger = id; home.shown = null; render() }),
      periodSwitcher({ period: { kind: 'month', ym: u.ym }, kinds: ['month'], rules: w.rules, today: t, has: p => hasBills(w, p), onChange: p => show(turnMonth(u.ym, u.day, p.ym - u.ym, w.rules)) }),
      spansMonths(page.range) ? h('span', { class: 'cal-span muted', text: spanText(page.range.start, page.range.end, t) }) : null
    ],
    actions: [h('button', { class: 'round-add cal-add', type: 'button', 'aria-label': 'Add bill on this date', title: `Add bill on ${dateText(u.day, t)} (Enter)`, disabled: !!S.readOnly, on: { click: () => openEditor(null, { day: u.day }) } }, icon('plus'))]
  })
  return h('div', { class: 'calendar' }, head,
    h('div', { class: 'cal-layout' }, monthGrid(page, t), side(page, ledgerId, t)))
}

/** Moves to [next] ({ym, day}) and draws the page again. */
function show(next) {
  const u = ui()
  u.ym = next.ym
  u.day = next.day
  render()
}

// ---- the month ----------------------------------------------------------------------------------------

function monthGrid(page, t) {
  const w = S.wallet
  return h('div', { class: 'panel cal-month', role: 'grid', 'aria-label': spanText(page.range.start, page.range.end, t) },
    // The weekdays on a band of the accent, as the phone has them.
    h('div', { class: 'cal-weekdays', role: 'row' }, weekdayNames(w.rules.firstDayOfWeek).map(n => h('span', { role: 'columnheader', text: n }))),
    h('div', { class: 'cal-weeks' }, page.weeks.map(week => h('div', { class: 'cal-week', role: 'row' },
      week.map(day => (day === null ? h('span', { class: 'cal-blank', role: 'gridcell' }) : dayCell(day, page, t)))))))
}

/** One day: its date (the accent's on today), what went out in the expense colour and what came in in the income's. */
function dayCell(day, page, t) {
  const w = amounts()
  const u = ui()
  const info = page.days.get(day)
  const on = day === u.day
  const { m, d } = ymd(day)
  return h('button', {
    class: `cal-day${on ? ' on' : ''}${day === t ? ' today' : ''}${info ? ' has' : ''}`,
    type: 'button',
    role: 'gridcell',
    'aria-selected': String(on),
    'aria-label': dayHeader(day),
    tabindex: on ? '0' : '-1',
    'data-day': String(day),
    ...(on ? { 'data-focus': 'cal-day' } : {}),
    on: {
      click: ev => {
        // The second click of a double click lands on the day the first one picked.
        if (ev.detail >= 2 && day === u.day) {
          openEditor(null, { day })
          return
        }
        if (day === u.day) return
        // The keyboard stays on the day picked when the page is drawn again.
        ev.currentTarget.dataset.focus = 'cal-day'
        show({ ym: u.ym, day })
      },
      contextmenu: ev => {
        ev.preventDefault()
        if (day !== u.day) show({ ym: u.ym, day })
        dayMenu({ x: ev.clientX, y: ev.clientY }, day)
      }
    }
  },
  h('span', { class: 'cal-num' }, h('span', { class: 'cal-date', text: String(d) }), namesMonth(day, page.range) ? h('span', { class: 'cal-mon', text: MONTH_NAMES[m - 1] }) : null),
  info?.expense ? h('span', { class: 'cal-fig expense', text: w.plain(info.expense) }) : null,
  info?.income ? h('span', { class: 'cal-fig income', text: w.plain(info.income) }) : null)
}

/** A day's right-click menu: a bill on it, or its bills in the Filter. */
function dayMenu(at, day) {
  menu(at, [
    { label: 'Add bill', icon: 'plus', disabled: !!S.readOnly, run: () => openEditor(null, { day }) },
    { label: 'Filter', icon: 'filter', run: () => go(filterHash({ ...emptyQuery(), start: day, end: day })) }
  ])
}

// ---- the month's figures and the day picked -------------------------------------------------------------

function side(page, ledgerId, t) {
  const w = amounts()
  const u = ui()
  const a = arrows(w.settings)
  const stat = (label, value, arrow = null, cls = '') => h('div', { class: 'stat' },
    h('span', { class: 'stat-label' }, arrow ? h('span', { class: `arrow ${cls}`, text: arrow }) : null, label), h('div', { class: 'stat-value', text: value }))
  const bills = dayBills(w, u.day, ledgerId, t)
  selectable(bills.map(b => b.id))
  return h('div', { class: 'cal-side' },
    h('div', { class: `panel cal-totals stats-row${fitClass([page.expense, page.income, page.balance].map(c => w.money(c)))}` },
      stat('Expenses', w.money(page.expense), a.expense, 'expense-arrow'),
      stat('Income', w.money(page.income), a.income, 'income-arrow'),
      stat('Balance', w.money(page.balance))),
    dayBlock(u.day, bills, {
      empty: h('div', { class: 'panel no-record' }, h('span', { text: 'No records' }),
        h('button', { class: 'round-add', type: 'button', 'aria-label': 'Add bill on this date', title: 'Add bill (Enter)', disabled: !!S.readOnly, on: { click: () => openEditor(null, { day: u.day }) } }, icon('plus')))
    }))
}

// ---- keys ---------------------------------------------------------------------------------------------

const MOVES = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

document.addEventListener('keydown', ev => {
  if (ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey) return
  if (!S.wallet || anyLayer() || typingIn(ev.target) || routeName() !== 'calendar') return
  const u = ui()
  const rules = S.wallet.rules
  const go = next => {
    ev.preventDefault()
    show(next)
  }
  if (ev.key in MOVES) return go(moveDay(u.day, MOVES[ev.key], rules))
  if (ev.key === 'PageUp' || ev.key === '[') return go(turnMonth(u.ym, u.day, -1, rules))
  if (ev.key === 'PageDown' || ev.key === ']') return go(turnMonth(u.ym, u.day, 1, rules))
  if (ev.key === 'Home' || ev.key === 'End') {
    const r = monthRange(u.ym, rules)
    return go({ ym: u.ym, day: ev.key === 'Home' ? r.start : r.end })
  }
  if (ev.key === 't' || ev.key === 'T') {
    const t = today()
    return go({ ym: monthOf(t, rules), day: t })
  }
  if (ev.key === 'Enter') {
    // A button or link with the keyboard answers Enter itself; a day, or none, adds a bill on the day.
    const el = document.activeElement
    if (el && el !== document.body && !el.classList?.contains('cal-day')) return
    ev.preventDefault()
    openEditor(null, { day: u.day })
  }
})

export const routes = {
  calendar: { nav: 'calendar', title: 'Calendar', view: calendarView }
}
