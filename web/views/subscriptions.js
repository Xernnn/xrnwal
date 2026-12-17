// Subscriptions (docs/next.md part 5), as the phone's SubscriptionsScreen: what lib/subscriptions.js
// finds among the bills, with its cadence, last amount, cost a year, next due day and a mark when its
// price went up; the totals a month and a year; and the choices kept in the copy's `subscriptions`:
// Track, Not a subscription, and Make recurring, which makes a recurring rule from it, links it and
// opens the rule to look over. xrnhub's Review links here (#/subscriptions).

import { confirmDialog, emptyNote, listGroup, listRow, menu, pageHead, sheet } from '../components.js'
import { ruleFrom } from '../lib/edits/tax.js'
import { dateText } from '../lib/periods.js'
import { MONTHLY, NOT_ONE, subscriptionsOf, TRACKED, WEEKLY } from '../lib/subscriptions.js'
import { billDay, billMinutes } from '../lib/wallet.js'
import { go, S, today, write } from '../state.js'
import { bubble, h, icon, toast } from '../ui.js'
import { withMenu } from './manage-kit.js'

const CADENCE = { [WEEKLY]: 'Weekly', [MONTHLY]: 'Monthly', YEARLY: 'Yearly' }

const described = s => ({ key: s.key, name: s.name, categoryId: s.categoryId, cadence: s.cadence })
const rowKey = s => `${s.key}|${s.categoryId ?? ''}|${s.currency}`

async function decide(s, status) {
  const before = s.status ?? null
  const made = await write({ kind: 'subscription.decide', subscription: described(s), status })
  if (made === null || status !== NOT_ONE) return
  toast('Not a subscription', { label: 'Undo', run: () => (before === null ? write({ kind: 'subscription.undecide', key: s.key }) : write({ kind: 'subscription.decide', subscription: described(s), status: before })) })
}

async function makeRecurring(s) {
  const w = S.wallet
  const newest = w.billById.get(s.billIds[s.billIds.length - 1])
  if (!newest || !w.categoryById.has(s.categoryId)) return toast('Please select a category')
  const id = await write({ kind: 'subscription.recurring', subscription: described(s), rule: ruleFrom(s, newest, billMinutes(newest)) })
  if (id !== null) go(`#/recurring/${id}/edit`)
}

async function showAgain(s) {
  if (await confirmDialog({ title: `Show ${s.name || s.key} again?`, confirm: 'Show', danger: false })) await write({ kind: 'subscription.undecide', key: s.key })
}

function choices(s) {
  const canRecur = s.recurringId === null && !s.ended && S.wallet.categoryById.has(s.categoryId)
  const items = [
    s.status === TRACKED ? null : { label: 'Track', icon: 'check', run: () => decide(s, TRACKED) },
    canRecur ? { label: 'Make recurring', icon: 'repeat', run: () => makeRecurring(s) } : null,
    s.recurringId !== null ? { label: 'Recurring', icon: 'repeat', run: () => go(`#/recurring/${s.recurringId}`) } : null,
    { label: 'Bills', icon: 'filter', run: () => detail(s) }
  ].filter(Boolean)
  return [...items, null, { label: 'Not a subscription', icon: 'close', danger: true, run: () => decide(s, NOT_ONE) }]
}

/** Its figures and bills, newest first, with the choices. */
function detail(s) {
  const w = S.wallet
  const t = today()
  const figures = listGroup(null, [
    listRow({ title: 'Repeats', value: CADENCE[s.cadence] }),
    listRow({ title: 'Last', value: w.money(s.lastCents, s.currency) }),
    s.upSince !== null ? listRow({ title: 'Up since', value: dateText(s.upSince, t), className: 'subs-up-row' }) : null,
    listRow({ title: 'Per year', value: w.money(s.yearlyBase) }),
    listRow({ title: s.ended ? 'Ended' : 'Next due', value: dateText(s.nextDue, t) })
  ])
  const bills = h('div', { class: 'panel list subs-bills' }, [...s.billIds].reverse().map(id => w.billById.get(id)).filter(Boolean).map(b =>
    h('div', { class: 'list-row subs-bill' }, h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: dateText(billDay(b), t) })), h('span', { class: 'row-value', text: w.money(b.amountCents, b.currency) }))))
  const box = sheet({
    title: s.name || s.key,
    size: 'small',
    className: 'subs-sheet',
    body: [figures, bills],
    actions: S.readOnly ? [{ label: 'Close', run: () => box.close() }] : [
      { label: 'Not a subscription', danger: true, run: () => { box.close(); decide(s, NOT_ONE) } },
      s.recurringId === null && !s.ended && w.categoryById.has(s.categoryId) ? { label: 'Make recurring', run: () => { box.close(); makeRecurring(s) } } : null,
      s.status === TRACKED ? { label: 'Close', primary: true, run: () => box.close() } : { label: 'Track', primary: true, run: () => { box.close(); decide(s, TRACKED) } }
    ]
  })
}

function subRow(s) {
  const w = S.wallet
  const t = today()
  const category = w.categoryById.get(s.categoryId)
  const due = s.ended ? `Ended ${dateText(s.nextDue, t)}` : `Due ${dateText(s.nextDue, t)}`
  const off = !!S.readOnly
  const quick = s.status === null
    ? [h('button', { class: 'icon-button subs-track', type: 'button', 'aria-label': 'Track', title: 'Track', disabled: off, on: { click: ev => { ev.stopPropagation(); decide(s, TRACKED) } } }, icon('check')),
        h('button', { class: 'icon-button subs-dismiss', type: 'button', 'aria-label': 'Not a subscription', title: 'Not a subscription', disabled: off, on: { click: ev => { ev.stopPropagation(); decide(s, NOT_ONE) } } }, icon('close'))]
    : s.recurringId !== null
      ? [h('a', { class: 'icon-button subs-recurring', href: `#/recurring/${s.recurringId}`, 'aria-label': 'Recurring', title: 'Recurring', on: { click: ev => ev.stopPropagation() } }, icon('repeat'))]
      : []
  const el = h('div', { class: `bill-row subs-row${s.ended ? ' ended' : ''}`, role: 'button', tabindex: '0', 'data-sub': s.key, 'data-row-key': rowKey(s),
    on: {
      click: () => detail(s),
      keydown: ev => {
        if (ev.target !== el) return
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault()
          detail(s)
        }
      }
    } },
  bubble(category?.icon ?? '⭐', 44),
  h('div', { class: 'row-middle' },
    h('div', { class: 'row-title subs-name' }, h('span', { text: s.name || s.key }),
      s.upSince !== null ? h('span', { class: 'subs-up expense', title: `Up since ${dateText(s.upSince, t)}`, 'aria-label': 'Price up', 'data-up': '' }, icon('up', 'icon tiny')) : null),
    h('div', { class: 'row-detail', text: `${CADENCE[s.cadence]}  ${due}` })),
  h('div', { class: 'row-end' },
    h('div', { class: 'row-amount', text: w.money(s.lastCents, s.currency) }),
    h('div', { class: 'row-detail', text: `${w.money(s.yearlyBase)} / yr` })),
  h('div', { class: 'subs-quick' }, quick))
  return off ? el : withMenu(el, () => choices(s))
}

function subscriptionsView() {
  const w = S.wallet
  const doc = S.copy?.doc ?? {}
  const t = today()
  const { list, ended, perMonth, perYear, hidden } = subscriptionsOf(w, doc, t)
  const tracked = list.filter(s => s.status === TRACKED)
  const found = list.filter(s => s.status === null)
  const summary = h('div', { class: 'panel summary subs-summary' }, h('div', { class: 'stats-row' },
    h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Per month' }), h('span', { class: 'stat-value', 'data-figure': 'month', text: w.money(perMonth) })),
    h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Per year' }), h('span', { class: 'stat-value', 'data-figure': 'year', text: w.money(perYear) })),
    h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Tracked' }), h('span', { class: 'stat-value', 'data-figure': 'tracked', text: String(tracked.length) }))))
  const group = (title, items, cls) => (items.length ? h('section', { class: `subs-group ${cls}` }, h('h2', { class: 'section-title', text: title }), h('div', { class: 'panel rows' }, items.map(subRow))) : null)
  const hiddenGroup = hidden.length ? h('section', { class: 'subs-group subs-hidden' }, h('h2', { class: 'section-title', text: 'Not subscriptions' }),
    h('div', { class: 'panel list' }, hidden.map(s => listRow({ icon: w.categoryById.get(s.categoryId)?.icon ?? '⭐', title: s.name || s.key, value: w.money(s.lastCents, s.currency), attrs: { 'data-hidden': s.key }, onClick: S.readOnly ? null : ev => menu(ev.currentTarget, [{ label: 'Show again', icon: 'eye', run: () => showAgain(s) }]) })))) : null
  return h('div', { class: 'subs-page' },
    pageHead({ title: 'Subscriptions', back: '#/mine' }),
    list.length || ended.length || hidden.length
      ? h('div', { class: 'subs-grid' }, h('div', { class: 'subs-side' }, summary), h('div', { class: 'subs-main' }, group('Tracked', tracked, 'subs-tracked'), group('Found', found, 'subs-found'), group('Ended', ended, 'subs-ended'), hiddenGroup))
      : emptyNote('No subscriptions found'))
}

export const routes = {
  subscriptions: { nav: 'mine', title: 'Subscriptions', view: subscriptionsView }
}
