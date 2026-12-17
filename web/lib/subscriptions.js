// Subscriptions found among the bills (docs/next.md part 5), by the rule of
// docs/cases/subscriptions.json, which the phone (data/SubscriptionFinder.kt) runs against the same
// cases: expenses with the same note (as a key), category and currency, each a week, a month or a
// year after the one before give or take 3 days, at amounts within 10% of each other, at least three
// in a row. Then what was decided about each (the copy's `subscriptions`): Track, Not a subscription,
// and the recurring rule "Make recurring" filled from it. What the tracked ones cost, Per month and
// Per year, goes by docs/cases/subscription-totals.json, xrnhub's Review's own rule. Pure:
// views/subscriptions.js draws it.

import { toBase } from './allocation.js'
import { localDay, plusMonths } from './periods.js'
import { ownCents } from './wallet.js'

export const WEEKLY = 'WEEKLY'
export const MONTHLY = 'MONTHLY'
export const YEARLY = 'YEARLY'
export const TRACKED = 0
export const NOT_ONE = 1

/** Give or take this many days. */
const SLACK = 3

/** "Netflix.com " as "netflix com": lower case, no accents, each run of other characters one space. */
export function subscriptionKey(note) {
  return String(note ?? '')
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** [day] one step of [cadence] on (java.time's plusWeeks, plusMonths, plusYears). */
export function stepOn(day, cadence, steps = 1) {
  if (cadence === WEEKLY) return day + 7 * steps
  if (cadence === MONTHLY) return plusMonths(day, steps)
  return plusMonths(day, 12 * steps)
}

/** The cadence [later] is one step of after [earlier], give or take 3 days, or null. */
export function cadenceBetween(earlier, later) {
  for (const c of [WEEKLY, MONTHLY, YEARLY]) if (Math.abs(later - stepOn(earlier, c)) <= SLACK) return c
  return null
}

/** Whether two amounts are within 10% of each other: |a - b| × 10 ≤ the smaller. */
export const close = (a, b) => Math.abs(a - b) * 10 <= Math.min(a, b)

/** What a year of it costs, in the base currency, from one charge of [base]. */
export const yearly = (base, cadence) => (cadence === WEEKLY ? base * 52 : cadence === MONTHLY ? base * 12 : base)

/** A month's share of it: half up, as a year over twelve months. */
export const monthly = (base, cadence) => (cadence === MONTHLY ? base : Math.round(yearly(base, cadence) / 12))

/**
 * Every subscription in [bills] ({id, type, categoryId, amountCents, currency, rate, note, day}), as
 * of [today], one per run (the rule in docs/cases/subscriptions.json), in key order. Each:
 * {key, name, categoryId, currency, cadence, billIds, lastDay, lastCents, previousCents, upSince,
 * nextDue, lastBase, monthlyBase, yearlyBase, ended}.
 */
export function findSubscriptions(bills, today) {
  const groups = new Map()
  for (const b of bills) {
    if (b.type !== 0 || !(b.amountCents > 0)) continue
    const key = subscriptionKey(b.note)
    if (!key) continue
    const g = `${key}\u0000${b.categoryId ?? ''}\u0000${b.currency}`
    if (!groups.has(g)) groups.set(g, { key, list: [] })
    groups.get(g).list.push(b)
  }
  const found = []
  for (const { key, list } of groups.values()) {
    list.sort((a, b) => a.day - b.day || a.id - b.id)
    const run = lastRun(list)
    if (run) found.push(describe(key, run.bills, run.cadence, today))
  }
  return found.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) || lowerId(a.categoryId, b.categoryId) || (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0))
}

/** The last run of three or more in [list] (oldest first), or null. */
function lastRun(list) {
  let best = null
  let run = null
  for (const b of list) {
    if (run) {
      const p = run.bills[run.bills.length - 1]
      const c = cadenceBetween(p.day, b.day)
      const step = c !== null && close(p.amountCents, b.amountCents)
      if (step && (run.cadence === null || run.cadence === c)) {
        run.bills.push(b)
        run.cadence = c
      } else {
        run = step ? { bills: [p, b], cadence: c } : { bills: [b], cadence: null }
      }
    } else {
      run = { bills: [b], cadence: null }
    }
    if (run.bills.length >= 3) best = run
  }
  return best && { bills: [...best.bills], cadence: best.cadence }
}

function describe(key, run, cadence, today) {
  const last = run[run.length - 1]
  const previous = run[run.length - 2]
  // The first bill at the newest price, when the price before it was lower: the price went up then.
  let at = run.length - 1
  while (at > 0 && run[at - 1].amountCents === last.amountCents) at--
  const upSince = at > 0 && run[at - 1].amountCents < last.amountCents && today - run[at].day <= 365 ? run[at].day : null
  const nextDue = stepOn(last.day, cadence)
  const lastBase = toBase(last.amountCents, last.rate ?? 1)
  return {
    key,
    name: String(last.note ?? '').trim(),
    categoryId: last.categoryId ?? null,
    currency: last.currency,
    cadence,
    billIds: run.map(b => b.id),
    lastDay: last.day,
    lastCents: last.amountCents,
    previousCents: previous.amountCents,
    upSince,
    nextDue,
    lastBase,
    monthlyBase: monthly(lastBase, cadence),
    yearlyBase: yearly(lastBase, cadence),
    // Two charges missed: it has stopped.
    ended: today > stepOn(nextDue, cadence) + SLACK
  }
}

const lowerId = (a, b) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : a - b)

/** The decision kept for [key]: the first by id of the copy's `subscriptions`, or null. */
export function decisionOf(decisions, key) {
  let best = null
  for (const d of decisions ?? []) if (d.key === key && (best === null || d.id < best.id)) best = d
  return best
}

/**
 * What the Subscriptions page lists of [found] with [decisions]: none marked Not a subscription, none
 * that has stopped unless tracked; each with its decision ({status: null for none yet, 0 tracked},
 * recurringId), by next due day then key.
 */
export function subscriptionList(found, decisions) {
  const list = []
  for (const f of found) {
    const d = decisionOf(decisions, f.key)
    const status = d?.status ?? null
    if (status === NOT_ONE || (f.ended && status !== TRACKED)) continue
    list.push({ ...f, status, decisionId: d?.id ?? null, recurringId: d?.recurringId ?? null })
  }
  list.sort((a, b) => a.nextDue - b.nextDue || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return { list }
}

/** Python's casefold for what a note holds: lower case, with ß as ss, ς as σ and ſ as s. */
export const fold = text => (typeof text === 'string' ? text : '').trim().toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/ſ/g, 's')

/** A year of each cadence, as the hub reads it: any case, or its number; and its step. */
const PER_YEAR = { week: 52, weekly: 52, month: 12, monthly: 12, year: 1, yearly: 1 }
const perYearOf = cadence => (typeof cadence === 'number' ? [52, 12, 1][cadence] : PER_YEAR[fold(cadence)]) ?? 0
const STEP = { 52: WEEKLY, 12: MONTHLY, 1: YEARLY }

/** Whether one last charged on [day], each [cadence], has stopped by [today]: two charges missed, give or take 3 days. */
export const stoppedBy = (day, cadence, today) => today > stepOn(stepOn(day, cadence), cadence) + SLACK

/** [cents] / 12 rounded half to even, as Python's round. */
export function twelfth(cents) {
  const q = Math.floor(cents / 12)
  const r = cents - q * 12
  return r > 6 || (r === 6 && q % 2 !== 0) ? q + 1 : q
}

/**
 * Per year and Per month of the tracked subscriptions on [today] (docs/cases/subscription-totals.json,
 * the rule xrnhub's Review counts by): each row of [decisions] with status 0, at its newest bill's own
 * part times a year of its cadence; one whose newest bill is two charges late has stopped and counts
 * nothing. [bills]: {type, categoryId, note, recurringId, day, own}. Gives {count, items: [{id,
 * lastCents, yearCents}], ended: [the stopped rows' ids], perYear, perMonth}.
 */
export function subscriptionTotals(decisions, bills, today) {
  const items = []
  const ended = []
  for (const s of decisions ?? []) {
    if (s?.status !== TRACKED) continue
    const names = new Set([fold(s.name), fold(s.key)].filter(Boolean))
    const rid = s.recurringId ?? null
    let last = null
    for (const b of bills) {
      if (b.type !== 0) continue
      const mine = rid !== null ? b.recurringId === rid : (s.categoryId == null || b.categoryId === s.categoryId) && names.has(fold(b.note))
      if (mine && (last === null || b.day > last.day || (b.day === last.day && b.own > last.own))) last = b
    }
    const perYear = perYearOf(s.cadence)
    if (last && perYear && stoppedBy(last.day, STEP[perYear], today)) {
      ended.push(s.id)
      continue
    }
    items.push({ id: s.id, lastCents: last ? last.own : null, yearCents: last && perYear ? last.own * perYear : 0 })
  }
  const perYear = items.reduce((sum, x) => sum + x.yearCents, 0)
  return { count: items.length, items, ended, perYear, perMonth: twelfth(perYear) }
}

/** The phone's notice for a tracked one charged more than the time before, within the last week; its key, or null. */
export function raisedNotice(s, today) {
  return s.status === TRACKED && s.lastCents > s.previousCents && today - s.lastDay <= 7 && s.lastDay <= today ? `up:${s.key}:${s.billIds[s.billIds.length - 1]}` : null
}

/** The phone's notice for a yearly one due in the next 7 days; its key, or null. */
export function dueNotice(s, today) {
  return s.cadence === YEARLY && !s.ended && s.nextDue > today && s.nextDue - today <= 7 ? `due:${s.key}:${s.nextDue}` : null
}

/**
 * The Subscriptions page's reading of wallet [w] (lib/wallet.js) and its copy [doc] on [today]: every
 * bill of every ledger in use (docs/archived.md), then subscriptionList's list less the tracked ones that have stopped, which
 * are [ended]; [hidden] (those marked Not a subscription); and what the tracked ones cost by
 * subscriptionTotals: [perMonth], [perYear].
 */
export function subscriptionsOf(w, doc, today) {
  const bills = w.billsInUse.map(b => ({ id: b.id, type: b.type, categoryId: b.categoryId, amountCents: b.amountCents, currency: b.currency, rate: b.rate, note: b.note, day: localDay(b.atMillis, b.offsetSeconds) }))
  const found = findSubscriptions(bills, today)
  const decisions = Array.isArray(doc?.subscriptions) ? doc.subscriptions : []
  const hidden = found.filter(f => decisionOf(decisions, f.key)?.status === NOT_ONE)
  const costs = w.billsInUse.map(b => ({ type: b.type, categoryId: b.categoryId, note: b.note, recurringId: b.recurringId ?? null, day: localDay(b.atMillis, b.offsetSeconds), own: ownCents(b) }))
  const totals = subscriptionTotals(decisions, costs, today)
  const stopped = new Set(totals.ended)
  const shown = subscriptionList(found, decisions).list
  const isEnded = s => s.status === TRACKED && stopped.has(s.decisionId)
  return { list: shown.filter(s => !isEnded(s)), ended: shown.filter(isEnded), perMonth: totals.perMonth, perYear: totals.perYear, hidden }
}
