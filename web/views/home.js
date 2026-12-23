// Home (ui/Home.kt's HomeScreen, HomePage, HomeDay, UpcomingCard, SummaryCard and NextExpenseRow):
// the ledger, a week, an accounting month or a year with its Expenses, Income and Balance, the
// month's budget with the next expense to come under it, the incomplete checklists, then the bills
// by day, newest first, with Today kept even when empty and Upcoming under it. Search finds any bill
// of the ledger shown as you type and hands its words to the Filter page, which starts on that ledger
// too. ← and → turn the period, T comes back to the one holding today, F opens the Filter. Home opens
// on the default ledger; another picked, or All ledgers, is for the moment (docs/default-ledger.md).

import { anyLayer, emptyNote, periodSwitcher, typingIn } from '../components.js'
import { emptyQuery, filterHash } from '../lib/filter.js'
import { byDay, fitClass, hasBills, homePage, LIST_ITEMS_SHOWN, nowHere, periodHolding, upcomingBill } from '../lib/home.js'
import { monthOf, shiftPeriod, shortDay, timeText } from '../lib/periods.js'
import { ruleTags, upcomingName, whenFrom } from '../lib/schedule.js'
import { argb, EXPENSE, INCOME, TRANSFER } from '../lib/wallet.js'
import { budgetBlock, ledgerPicker } from '../parts.js'
import { billIcon, dayBlock, foundLine } from '../rows.js'
import { selectable } from '../select.js'
import { amounts, arrows, go, onPicksBack, openEditor, render, S, shownLedger, today, uiOf } from '../state.js'
import { bubble, glyph, h, icon } from '../ui.js'

// state.js's shownLedger may have made Home's state first, holding only the ledger: what it lacks is filled in.
const ui = () => {
  const u = uiOf('home')
  u.period ??= { kind: 'month', ym: monthOf(today(), S.wallet.rules) }
  u.ledger ??= null
  u.search ??= ''
  u.lead ??= 0
  u.shown ??= null
  return u
}

// Another section opened, or the page opened anew: Home shows the default ledger again.
onPicksBack(() => {
  const u = S.ui.home
  if (!u || u.ledger === null || u.ledger === undefined) return
  u.ledger = null
  u.shown = null
})

function homeView() {
  const w = S.wallet
  const t = today()
  const u = ui()
  const ledgerId = shownLedger()
  const page = homePage(w, u.period, ledgerId, t, nowHere())
  const top = h('div', { class: 'topbar home-top' },
    ledgerPicker(ledgerId, id => { u.ledger = id; u.shown = null; render() }),
    periodSwitcher({ period: u.period, kinds: ['week', 'month', 'year'], rules: w.rules, today: t, onChange: setPeriod, has: p => hasBills(w, p) }),
    searchBox(page, t))
  return h('div', { class: 'home' }, top,
    h('div', { class: 'home-grid' },
      h('div', { class: 'home-side' }, summaryCard(page, t), page.lists.map(listCard)),
      h('div', { class: 'home-list' }, ...homeList(page, t))))
}

function setPeriod(period) {
  const u = ui()
  u.period = period
  u.shown = null
  render()
  const main = document.querySelector('.main')
  if (main) main.scrollTop = 0
}

// ---- search -----------------------------------------------------------------------------------------

function searchBox(page, t) {
  const u = ui()
  const input = h('input', {
    type: 'search',
    class: 'search-input',
    placeholder: 'Search',
    'aria-label': 'Search',
    value: u.search,
    on: {
      input: e => {
        u.search = e.target.value
        u.shown = null
        document.querySelector('.home-list')?.replaceChildren(...homeList(page, t))
      },
      keydown: e => {
        if (e.key === 'Escape' && input.value) {
          // The first Escape clears the words; the next leaves the box.
          e.preventDefault()
          e.stopPropagation()
          input.value = ''
          input.dispatchEvent(new Event('input'))
        } else if (e.key === 'ArrowDown') {
          const first = document.querySelector('.home-list .bill-row')
          if (first) {
            e.preventDefault()
            first.focus()
          }
        }
      }
    }
  })
  const box = h('div', { class: 'search home-search', on: { mousedown: e => { if (e.target === box || e.target.closest?.('.search-glass')) { e.preventDefault(); input.focus() } } } },
    h('span', { class: 'search-glass' }, icon('search')),
    input,
    h('button', { class: 'icon-button search-filter', type: 'button', 'aria-label': 'Filter', title: 'Filter (F)', on: { click: toFilter } }, icon('filter')))
  return box
}

/** The Filter page with the words typed here, or as it was left when there are none. It starts on the ledger shown here. */
function toFilter() {
  const words = ui().search.trim()
  go(words ? filterHash({ ...emptyQuery(), text: words }) : '#/filter')
}

/** Focuses the page's search, for "/": Home's, or the Filter's. */
export function focusSearch() {
  const s = document.querySelector('.search-input')
  if (!s) return false
  s.focus()
  s.select()
  return true
}

// ---- the list -----------------------------------------------------------------------------------------

function homeList(page, t) {
  const w = S.wallet
  const u = ui()
  if (u.search.trim()) {
    const found = w.search(u.search, shownLedger())
    selectable(found.map(b => b.id))
    if (!found.length) return [emptyNote('No bills')]
    return [foundLine(found), ...lazyBlocks([...byDay(found)].map(([day, bills]) => () => dayBlock(day, bills)), u)]
  }
  selectable([...page.fromToday, ...page.beforeToday].flatMap(d => d.bills.map(b => b.id)))
  if (!page.days.length) return [emptyNote('No bills in this period')]
  const day = d => () => (d.bills.length ? dayBlock(d.day, d.bills) : noRecord(d.day, t))
  const blocks = [...page.fromToday.map(day), page.upcoming ? () => upcomingCard(page.upcoming) : null, ...page.beforeToday.map(day)].filter(Boolean)
  return lazyBlocks(blocks, u)
}

/** Today with nothing in it yet (HomeDay): a line and a round + for a bill today. */
function noRecord(day, t) {
  return dayBlock(day, [], {
    empty: h('div', { class: 'panel no-record' }, h('span', { text: 'No record for today' }),
      h('button', { class: 'round-add', type: 'button', 'aria-label': 'Add bill', title: 'Add bill (N)', disabled: !!S.readOnly, on: { click: () => openEditor(null, { day: t }) } }, icon('plus')))
  })
}

const STEP = 40

/**
 * [makers] (each makes one block) drawn [STEP] at a time: the next ones as the end of the list comes
 * into view, so a year of bills draws at once. [state].shown keeps how many were drawn, so a redraw
 * after an edit shows as many again; whoever changes what the list holds sets it back to null.
 */
export function lazyBlocks(makers, state, step = STEP) {
  let shown = Math.min(makers.length, Math.max(state.shown ?? step, step))
  const out = []
  for (let i = 0; i < shown; i++) out.push(makers[i]())
  if (shown >= makers.length) return out
  const more = h('button', { class: 'more lazy-more', type: 'button', 'aria-label': 'Show more', title: 'Show more' }, icon('down'))
  let watch = null
  const load = () => {
    if (!more.isConnected) {
      watch?.disconnect()
      return
    }
    const next = Math.min(makers.length, shown + step)
    const made = []
    for (let i = shown; i < next; i++) made.push(makers[i]())
    more.before(...made)
    shown = next
    state.shown = shown
    if (shown >= makers.length) {
      watch?.disconnect()
      more.remove()
    } else if (watch) {
      // Looked at again: one still in view after this lot asks for the next.
      watch.unobserve(more)
      watch.observe(more)
    }
  }
  more.addEventListener('click', load)
  if (typeof IntersectionObserver === 'function') {
    watch = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) load() }, { rootMargin: '0px 0px 900px 0px' })
    watch.observe(more)
  }
  out.push(more)
  return out
}

// ---- Upcoming -----------------------------------------------------------------------------------------

/** One money figure with its arrow, as a day's header shows it. */
function arrowFigure(cents, type) {
  const w = amounts()
  const a = arrows(w.settings)
  return h('span', { class: 'day-total' }, h('span', { class: `arrow ${type === EXPENSE ? 'expense-arrow' : 'income-arrow'}`, text: type === EXPENSE ? a.expense : a.income }), ' ' + w.money(cents))
}

/** The rules' bills of the next seven days under their totals (UpcomingCard); each opens its rule. */
function upcomingCard(up) {
  return h('section', { class: 'day upcoming', 'aria-label': 'Upcoming' },
    h('div', { class: 'day-head' }, h('span', { class: 'day-name', text: 'Upcoming' }),
      up.expenseCents ? arrowFigure(up.expenseCents, EXPENSE) : null,
      up.incomeCents ? arrowFigure(up.incomeCents, INCOME) : null),
    h('div', { class: 'panel rows' }, up.bills.map(upcomingRow)))
}

/** A bill a rule will record, as a bill row with its date and time (BillRow with showDate). */
function upcomingRow(u) {
  const w = amounts()
  const s = w.settings
  const bill = upcomingBill(w, u)
  let middle
  if (bill.type === TRANSFER) {
    middle = [h('div', { class: 'row-title', text: w.accountOrPerson(bill.accountId)?.name ?? 'No account' }),
      icon('down2', 'icon tiny accent-text'),
      h('div', { class: 'row-title', text: w.accountOrPerson(bill.toAccountId)?.name ?? 'No account' }),
      bill.note ? h('div', { class: 'row-detail', text: bill.note }) : null]
  } else {
    const account = s.showAccountOnCard ? w.accountOrPerson(bill.accountId)?.name?.trim() : null
    const detail = [account, bill.note || null].filter(Boolean).join('  ')
    middle = [h('div', { class: 'row-title', text: w.categoryLabel(bill.categoryId) }), detail ? h('div', { class: 'row-detail', text: detail }) : null]
  }
  // The tags its bill will carry: the phone's row has none yet, as the bill isn't made.
  const tags = ruleTags(u.rule).map(id => w.tagById.get(id)).filter(Boolean)
  if (s.showTagsOnCard && tags.length) middle.push(h('div', { class: 'tags' }, tags.map(t => h('span', { class: 'tag-chip', text: t.name, style: { color: argb(t.color), background: argb(t.color, 0.22) } }))))
  const cents = bill.type === EXPENSE ? -bill.amountCents : bill.amountCents
  const cls = bill.type === EXPENSE ? 'expense' : bill.type === INCOME ? 'income' : ''
  const amount = bill.type === TRANSFER ? w.money(cents, bill.currency) : w.signed(cents, bill.currency)
  return h('a', { class: 'bill-row upcoming-row', href: `#/recurring/${u.rule.id}`, 'data-rule': String(u.rule.id), 'data-day': String(u.day) },
    bubble(billIcon(bill), 46),
    h('div', { class: 'row-middle' }, middle),
    h('div', { class: 'row-end' }, h('div', { class: `row-amount ${cls}`, text: amount }),
      h('div', { class: 'row-detail row-time' }, h('span', { class: 'row-marks' }, icon('repeat', 'icon tiny muted')), `${shortDay(u.day)} ${timeText(u.minutes)}`)))
}

// ---- the cards ----------------------------------------------------------------------------------------

function summaryCard(page, t) {
  const w = amounts()
  const u = ui()
  const a = arrows(w.settings)
  const figures = [
    ['Expenses', w.money(page.expense), a.expense, 'expense-arrow'],
    ['Income', w.money(page.income), a.income, 'income-arrow'],
    ['Balance', w.money(page.balance), null, null]
  ]
  const label = ([name, , arrow, cls], swap = false) => h('span', { class: 'stat-label' }, arrow ? h('span', { class: `arrow ${cls}`, text: arrow }) : null, name,
    swap ? icon('swap', 'icon tiny accent-text lead-swap') : null)
  const style = w.settings.cardStyle
  let body
  if (style === 2) {
    body = h('div', { class: 'stats-list' }, figures.map(f => h('div', { class: 'stats-line' }, label(f), h('span', { class: 'stat-value', text: f[1] }))))
  } else if (style === 3 || style === 4) {
    const lead = u.lead
    const others = [0, 1, 2].filter(i => i !== lead)
    body = h('button', { class: `stats-lead${style === 4 ? ' centered' : ''}`, type: 'button', 'aria-label': 'Switch figure', title: 'Switch figure', on: { click: () => { u.lead = (lead + 1) % 3; render() } } },
      label(figures[lead], true), h('div', { class: 'lead-value', text: figures[lead][1] }),
      h('div', { class: 'lead-others' }, others.map(i => h('div', { class: 'lead-other' }, label(figures[i]), h('div', { class: 'stat-value', text: figures[i][1] })))))
  } else {
    body = h('div', { class: 'stats-row' }, figures.map(f => h('div', { class: 'stat' }, label(f), h('div', { class: 'stat-value', text: f[1] }))))
  }
  return h('div', { class: `panel summary${fitClass(figures.map(f => f[1]))}` }, body,
    page.status ? budgetBlock(page.status, true) : null,
    page.status && page.next ? nextExpenseRow(page.next, t) : null)
}

/** "🏠 Rent in 3 days  $1.650" under the budget (NextExpenseRow); it opens its rule. */
function nextExpenseRow(next, t) {
  const w = amounts()
  return h('a', { class: 'next-expense', href: `#/recurring/${next.rule.id}`, 'data-rule': String(next.rule.id) },
    glyph(w.categoryById.get(next.rule.categoryId)?.icon ?? '⭐', 26),
    h('span', { class: 'next-name', text: upcomingName(w, next) }),
    h('span', { class: 'next-when muted', text: whenFrom(t, next.day) }),
    h('span', { class: 'next-amount', text: w.money(next.rule.amountCents, next.rule.currency) }))
}

/** An incomplete checklist: its name and first open items; it opens the list. */
function listCard({ list, open }) {
  return h('a', { class: 'panel list-card', href: `#/checklists/${list.id}`, 'data-checklist': String(list.id) },
    h('div', { class: 'list-card-name', text: list.name }),
    open.slice(0, LIST_ITEMS_SHOWN).map(item => h('div', { class: 'list-card-item' }, h('span', { class: 'check-box', 'aria-hidden': 'true' }), h('span', { class: 'list-card-text', text: item.text }))),
    open.length > LIST_ITEMS_SHOWN ? h('div', { class: 'list-card-more muted', text: `+${open.length - LIST_ITEMS_SHOWN} more` }) : null)
}

// ---- keys ---------------------------------------------------------------------------------------------

/** The page the address names, as app.js routes it. */
export const routeName = () => decodeURIComponent(location.hash.replace(/^#\/?/, '').split('/')[0] ?? '')

document.addEventListener('keydown', ev => {
  if (ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey) return
  if (!S.wallet || anyLayer() || typingIn(ev.target) || routeName() !== '') return
  const u = ui()
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    ev.preventDefault()
    setPeriod(shiftPeriod(u.period, ev.key === 'ArrowLeft' ? -1 : 1))
  } else if (ev.key === 't' || ev.key === 'T') {
    ev.preventDefault()
    setPeriod(periodHolding(u.period, today(), S.wallet.rules))
  } else if (ev.key === 'f' || ev.key === 'F') {
    ev.preventDefault()
    toFilter()
  }
})

export const routes = {
  '': { nav: 'home', title: 'Home', view: homeView }
}
