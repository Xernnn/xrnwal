// Reports' figures (data/Snapshot.kt's Stats, data/Insights.kt, and the scales and labels of
// ui/Reports.kt and ui/Charts.kt), worked out as the phone works them: the filter, the trend and its
// average, which points a fitted chart labels, the spending pace, the day shades and weekday
// averages, the twelve months' flows and category mix, the top bills, and the charts' scales.
// Days are whole epoch days and months whole month numbers (lib/periods.js), so an average divides
// by calendar days: a month with a daylight-saving change is still its full length.

import { calendarMonth, dayOf, MONTH_NAMES, monthNumber, monthOf, monthOfYear, monthRange, partLabel, periodLabel, periodRange, samePart, shiftPeriod, weekday, ymd, yearOf } from './periods.js'
import { defaultLedgers, sameIds } from './picks.js'
import { billDay, byCategoryOf, EXPENSE, INCOME, ownCents, totals } from './wallet.js'

// ---- the filter (ui/Reports.kt's ReportFilter) --------------------------------------------------

export const NO_FILTER = Object.freeze({ tags: [], ledgers: [], accounts: [] })

/** Whether anything is chosen: then only the bills it lets through count. */
export const filterActive = f => !!f && (f.tags.length > 0 || f.ledgers.length > 0 || f.accounts.length > 0)

/** The filter Reports opens with (docs/default-ledger.md): the default ledger, nothing else. */
export const openingFilter = wallet => ({ ...NO_FILTER, ledgers: defaultLedgers(wallet) })

/** Whether [f] is other than the filter Reports opens with: then Reset has something to undo, and Filter is lit. */
export const filterChanged = (f, wallet) => !!f && (f.tags.length > 0 || f.accounts.length > 0 || !sameIds(f.ledgers, defaultLedgers(wallet)))

/**
 * Whether Reports draws the budget line and Net Assets: with nothing but ledgers chosen, and those the
 * default ledger, as Reports opens, or none, every ledger in use, which the budget spans. Home shows
 * the default ledger's figures beside the budget of every ledger in the same way.
 */
export const withBudget = (f, wallet) => !f || (f.tags.length === 0 && f.accounts.length === 0 && (f.ledgers.length === 0 || sameIds(f.ledgers, defaultLedgers(wallet))))

/** ReportFilter.matches: in a chosen ledger, on or to a chosen account, carrying a chosen tag. */
export function matchesFilter(bill, f, wallet) {
  if (!f) return true
  return (f.ledgers.length === 0 || f.ledgers.includes(bill.ledgerId)) &&
    (f.accounts.length === 0 || f.accounts.includes(bill.accountId) || (bill.toAccountId !== null && f.accounts.includes(bill.toAccountId))) &&
    (f.tags.length === 0 || wallet.tagIdsOf(bill.id).some(t => f.tags.includes(t)))
}

/** The filter without ids that no longer exist (a tag, ledger or account deleted since). */
export function liveFilter(f, wallet) {
  if (!f) return NO_FILTER
  return {
    tags: f.tags.filter(id => wallet.tagById.has(id)),
    ledgers: f.ledgers.filter(id => wallet.ledgerById.has(id)),
    accounts: f.accounts.filter(id => wallet.accountById.has(id))
  }
}

/**
 * What Reports counts: the bills the filter lets through, future ones only with Include future bills
 * on (Snapshot.counted), as ReportsScreen works them out once for every card. With no ledger picked,
 * the ledgers in use; picked, exactly those, archived or not (docs/archived.md).
 */
export function reportBills(wallet, filter, today) {
  const pool = filter?.ledgers?.length ? wallet.bills : wallet.billsInUse
  const picked = filterActive(filter) ? pool.filter(b => matchesFilter(b, filter, wallet)) : pool
  return wallet.counted(picked, today)
}

export const inRange = (bills, range) => bills.filter(b => {
  const d = billDay(b)
  return d >= range.start && d <= range.end
})

// ---- the trend (Stats.averageUnits, average, trend, fitLabels) ---------------------------------

// A financial year (docs/next.md part 4) counts as a year does, in twelve months: its calendar months
// from the 1st of fyStartMonth, which is how lib/periods.js's fyRange places it, so the twelve cover it.
const fyFirst = (period, rules) => monthOfYear(period.year, rules?.fyStartMonth ?? 7)

/** Whether [period]'s trend and pace go by month: a year, or a financial year. */
export const byMonths = period => period.kind === 'year' || period.kind === 'fy'

/**
 * What an average divides by. A year: its accounting months begun by [today], or all twelve. Any
 * other period: its calendar days up to today, or all of them once it is over (or still to come).
 */
export function averageUnits(period, range, today, rules) {
  const holds = today >= range.start && today <= range.end
  if (period.kind === 'year') return holds ? monthOf(today, rules) - monthOfYear(period.year, 1) + 1 : 12
  if (period.kind === 'fy') return holds ? calendarMonth(today) - fyFirst(period, rules) + 1 : 12
  const end = holds ? today : range.end
  return end - range.start + 1
}

/** Math.round as Kotlin's: halves up. */
export const average = (totalCents, units) => (units <= 0 ? 0 : Math.round(totalCents / units))

/**
 * The trend's points: a year's twelve accounting months, else each day of the range. Each is
 * {label, cents, day (the first day it covers), ym (a year's month)}.
 */
export function trend(bills, period, range, type, rules) {
  const matching = bills.filter(b => {
    if (b.type !== type) return false
    const d = billDay(b)
    return d >= range.start && d <= range.end
  })
  if (period.kind === 'year') {
    const byMonth = new Array(12).fill(0)
    for (const b of matching) byMonth[monthNumber(monthOf(billDay(b), rules)) - 1] += ownCents(b)
    return byMonth.map((cents, i) => {
      const ym = monthOfYear(period.year, i + 1)
      return { label: MONTH_NAMES[i], cents, day: monthRange(ym, rules).start, ym }
    })
  }
  if (period.kind === 'fy') {
    const first = fyFirst(period, rules)
    const byMonth = new Array(12).fill(0)
    for (const b of matching) byMonth[calendarMonth(billDay(b)) - first] += ownCents(b)
    return byMonth.map((cents, i) => {
      const ym = first + i
      return { label: MONTH_NAMES[monthNumber(ym) - 1], cents, day: dayOf(yearOf(ym), monthNumber(ym), 1), ym }
    })
  }
  const byDay = new Map()
  for (const b of matching) {
    const d = billDay(b)
    byDay.set(d, (byDay.get(d) ?? 0) + ownCents(b))
  }
  const points = []
  for (let d = range.start; d <= range.end; d++) points.push({ label: String(ymd(d).d), cents: byDay.get(d) ?? 0, day: d })
  return points
}

/**
 * Which points of a chart fitted to its width are labelled when only [room] labels fit side by side
 * (Stats.fitLabels): days on dates that read as a pattern (the 1st, 4th, 7th...; 1, 8, 15, 22; 1, 11,
 * 21; 1, 16; else month starts), a year's months every so many. No two labels come closer than the
 * spacing [room] allows.
 */
export function fitLabels(days, monthly, room) {
  const count = days.length
  if (count === 0) return []
  const gap = Math.ceil(count / Math.max(room, 1))
  if (gap <= 1) return days.map((_, i) => i)
  if (monthly) return days.map((_, i) => i).filter(i => i % gap === 0)
  const steps = (from, to, by) => {
    const s = new Set()
    for (let n = from; n <= to; n += by) s.add(n)
    return s
  }
  const marks = gap <= 2 ? steps(1, 29, 2) : gap <= 3 ? steps(1, 28, 3) : gap <= 7 ? new Set([1, 8, 15, 22]) : gap <= 10 ? new Set([1, 11, 21]) : gap <= 15 ? new Set([1, 16]) : null
  const everyMonths = Math.ceil(gap / 30)
  const picked = []
  days.forEach((day, i) => {
    const { m, d } = ymd(day)
    const wanted = marks ? marks.has(d) : d === 1 && (m - 1) % everyMonths === 0
    if (wanted && (picked.length === 0 || i - picked[picked.length - 1] >= gap)) picked.push(i)
  })
  return picked
}

/** A fitted chart's label: the day's number, or its month's name on the 1st; a month's name. */
export const fitLabel = (point, monthly) => (!monthly && ymd(point.day).d === 1 ? MONTH_NAMES[ymd(point.day).m - 1] : point.label)

/** A chosen point's name: "Nov 12", or "Oct 2026" for a year's month. */
export function pointTitle(point, monthly) {
  if (monthly) return `${point.label} ${yearOf(point.ym)}`
  const { m, d } = ymd(point.day)
  return `${MONTH_NAMES[m - 1]} ${d}`
}

/** ui/Reports.kt's niceStep: a round step putting about five rows under [maximum]. */
export function niceStep(maximum) {
  if (maximum <= 0) return 100
  const rough = maximum / 5
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const scaled = rough / magnitude
  const nice = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10
  return nice * magnitude
}

/** The trend's scale: {step, rows, top} in whole units, at least five rows. */
export function trendScale(points) {
  const maxUnits = Math.max(Math.max(0, ...points.map(p => p.cents)) / 100, 1)
  // Whole units at least: under a dollar the steps would all read 0.
  const step = Math.max(niceStep(maxUnits), 1)
  const rows = Math.max(Math.ceil(maxUnits / step), 5)
  return { step, rows, top: step * rows }
}

/** A trend axis figure: "540", or "1.5k" from a thousand. */
export function axisFigure(value) {
  if (value >= 1000) return `${stripZeros(String(Math.round((value / 1000) * 1e9) / 1e9))}k`
  return String(Math.trunc(value))
}

const stripZeros = text => (text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text)

// ---- the pace (Insights.running, elapsed; Charts.kt's PaceCard) ---------------------------------

/** The total so far at each step. */
export function running(amounts) {
  let sum = 0
  return amounts.map(a => (sum += a))
}

/** How many of [period]'s [steps] have begun by [today]: all for one that's over, none for one to come. */
export function elapsed(period, range, today, steps, rules) {
  if (today < range.start) return 0
  if (today > range.end) return steps
  return Math.min(Math.max(averageUnits(period, range, today, rules), 0), steps)
}

/**
 * The spending pace: expenses added up step by step through [period] and the period before it, those
 * up to [today]. Null when nothing of the period has begun or neither spent anything: the card isn't
 * drawn then. [budgetCents] is the month's budget with what rollover carried, for a month only.
 * against[at] is what step [at] is set against, the same days of the period before (lib/periods.js'
 * samePart): {cents, step (where that is on its own line), label}.
 */
export function pace(bills, period, today, rules, budgetCents = null) {
  const range = periodRange(period, rules)
  const before = shiftPeriod(period, -1)
  const beforeRange = periodRange(before, rules)
  // With Include future on, bills dated ahead are among [bills]: a year's running month would count them.
  const past = bills.filter(b => billDay(b) <= today)
  const now = running(trend(past, period, range, EXPENSE, rules).map(p => p.cents))
  const points = trend(past, before, beforeRange, EXPENSE, rules)
  const then = running(points.map(p => p.cents))
  const done = elapsed(period, range, today, now.length, rules)
  if (done === 0 || (now[now.length - 1] ?? 0) + (then[then.length - 1] ?? 0) === 0) return null
  const name = periodLabel(before, rules, today)
  const against = Array.from({ length: done }, (_, at) => {
    const last = at === done - 1
    // A year's earlier months are over, so each is set against the whole of that month.
    const part = byMonths(period) && !last
      ? { start: beforeRange.start, end: points[at + 1].day - 1 }
      : samePart(period.kind, range, beforeRange, last ? today : range.start + at)
    const step = byMonths(period) ? at : part.end - part.start
    const cents = byMonths(period) && last ? totals(inRange(past, part)).expense : then[step]
    return { cents, step, label: partLabel(period.kind, name, beforeRange, part) }
  })
  const budget = period.kind === 'month' && budgetCents !== null && budgetCents > 0 ? budgetCents : null
  return { range, before, now: now.slice(0, done), then, against, steps: now.length, elapsed: done, budget, count: Math.max(now.length, then.length, 2) }
}

/** The even spread of the budget at step [at]: none at the first, the whole at the last. */
export const budgetAt = (p, at) => (p.budget === null ? null : p.steps <= 1 ? p.budget : Math.round((p.budget * at) / (p.steps - 1)))

// ---- days (Insights.daily, shadeCuts, shade, weekdayAverages) -----------------------------------

/** What was spent (or earned) on each day of [range] that had any: Map(day -> cents). */
export function daily(bills, range, type = EXPENSE) {
  const out = new Map()
  for (const b of bills) {
    if (b.type !== type) continue
    const d = billDay(b)
    if (d < range.start || d > range.end) continue
    out.set(d, (out.get(d) ?? 0) + ownCents(b))
  }
  return out
}

/**
 * Where the day shades change: a day above a figure is a shade darker. Taken at 40, 70 and 90 in a
 * hundred of the days with any spending, so one rent day doesn't leave the rest the palest shade.
 */
export function shadeCuts(values) {
  const spent = [...values].filter(v => v > 0).sort((a, b) => a - b)
  if (!spent.length) return []
  return [0.4, 0.7, 0.9].map(q => spent[Math.trunc((spent.length - 1) * q)])
}

/** 0 for nothing, else 1 to 4. */
export const shade = (value, cuts) => (value <= 0 ? 0 : 1 + cuts.filter(c => value > c).length)

/** The dearest day of [byDay], the latest of equals; null with none. */
export function dearestDay(byDay) {
  let best = null
  for (const [day, cents] of byDay) if (best === null || cents > byDay.get(best) || (cents === byDay.get(best) && day > best)) best = day
  return best
}

/**
 * The average spent on each weekday (1 Monday ... 7 Sunday) over the days of [range] up to [today]:
 * a weekday's total over how many times it came round, days with nothing spent included. Bills a
 * recurring rule recorded are left out: rent falls on a date, not a weekday. Map(weekday -> cents).
 */
export function weekdayAverages(bills, range, today, type = EXPENSE) {
  const end = Math.min(range.end, Math.max(today, range.start))
  const totals = daily(bills.filter(b => b.recurringId === null), { start: range.start, end }, type)
  const out = new Map()
  for (let wd = 1; wd <= 7; wd++) {
    let sum = 0
    let n = 0
    for (let d = range.start; d <= end; d++) {
      if (weekday(d) !== wd) continue
      n++
      sum += totals.get(d) ?? 0
    }
    out.set(wd, n === 0 ? 0 : Math.round(sum / n))
  }
  return out
}

// ---- twelve months (Insights.window, flows, mix) ------------------------------------------------

/** The twelve accounting months the month charts cover: a year's own, else those up to the period's last month. */
export function monthWindow(period, range, rules) {
  const last = period.kind === 'year' ? monthOfYear(period.year, 12) : period.kind === 'fy' ? fyFirst(period, rules) + 11 : monthOf(range.end, rules)
  return Array.from({ length: 12 }, (_, i) => last - 11 + i)
}

/** Income and expenses in each of [months], counted as accounting months: [{ym, income, expense, net}]. */
export function flows(bills, months, rules) {
  return months.map(ym => {
    const range = monthRange(ym, rules)
    let income = 0
    let expense = 0
    for (const b of bills) {
      const d = billDay(b)
      if (d < range.start || d > range.end) continue
      if (b.type === EXPENSE) expense += ownCents(b)
      else if (b.type === INCOME) income += ownCents(b)
    }
    return { ym, income, expense, net: income - expense }
  })
}

/**
 * Expenses in each of [months] split into the [top] top-level categories over all of them, largest
 * first, and one slice of the rest, uncategorised bills included: [{category, perMonth, total}], the
 * rest's category null. Subcategories count towards their parent.
 */
export function mix(wallet, bills, months, rules, top = 5) {
  const ranges = months.map(ym => monthRange(ym, rules))
  const byCategory = new Map()
  for (const b of bills) {
    if (b.type !== EXPENSE) continue
    const d = billDay(b)
    const index = ranges.findIndex(r => d >= r.start && d <= r.end)
    if (index < 0) continue
    for (const [id, cents] of byCategoryOf(b)) {
      const key = wallet.topCategory(id)?.id ?? null
      if (!byCategory.has(key)) byCategory.set(key, new Array(months.length).fill(0))
      byCategory.get(key)[index] += cents
    }
  }
  const sum = list => list.reduce((s, v) => s + v, 0)
  // sortedByDescending is stable: equal totals keep the order they were first met in.
  const ranked = [...byCategory].filter(([id]) => wallet.categoryById.has(id)).map((e, i) => [e, i])
    .sort((a, b) => sum(b[0][1]) - sum(a[0][1]) || a[1] - b[1]).map(([e]) => e)
  const kept = ranked.slice(0, top).map(([id, perMonth]) => ({ category: wallet.categoryById.get(id), perMonth, total: sum(perMonth) }))
  const rest = [...ranked.slice(top), ...[...byCategory].filter(([id]) => !wallet.categoryById.has(id))]
  if (!rest.length) return kept
  const other = new Array(months.length).fill(0)
  for (const [, perMonth] of rest) perMonth.forEach((c, i) => (other[i] += c))
  return [...kept, { category: null, perMonth: other, total: sum(other) }]
}

/**
 * The month the month charts open on: a year's month holding today when the year is this one, else
 * the window's last.
 */
export function focusMonth(period, months, today, rules) {
  const last = months[months.length - 1]
  if (period.kind === 'fy') {
    const current = monthOf(today, rules)
    return months.includes(current) ? current : last
  }
  if (period.kind !== 'year' || period.year !== ymd(today).y) return last
  const current = monthOf(today, rules)
  return yearOf(current) === period.year ? current : last
}

// ---- ranking and the top bills ------------------------------------------------------------------

/** The ten largest bills of [type] by your own part, equals keeping their order (Stats.top). */
export function topBills(bills, type, limit = 10) {
  return bills.filter(b => b.type === type).map((b, i) => [b, i]).sort((a, b) => ownCents(b[0]) - ownCents(a[0]) || a[1] - b[1]).slice(0, limit).map(([b]) => b)
}

/** The category a bill ranks under: its top-level one, or its own; null for none (or one deleted). */
export function rankKey(wallet, bill, topLevel) {
  return wallet.rankKey(bill.categoryId, topLevel)
}

/**
 * The bills one ranking row counts: [type] with a part in [categoryId] (null: uncategorised) as the
 * ranking groups them. A split bill is in the row of each of its parts.
 */
export const categoryBills = (wallet, bills, type, categoryId, topLevel) =>
  bills.filter(b => b.type === type && byCategoryOf(b).some(([id]) => wallet.rankKey(id, topLevel) === categoryId))

/** What one ranking row counts of [bills]: the parts of [type] under [categoryId], your own share of each. */
export function categorySum(wallet, bills, type, categoryId, topLevel) {
  let sum = 0
  for (const b of bills) {
    if (b.type !== type) continue
    for (const [id, cents] of byCategoryOf(b)) if (wallet.rankKey(id, topLevel) === categoryId) sum += cents
  }
  return sum
}

// ---- scales and figures for the charts (Charts.kt) ----------------------------------------------

/** "1.2k", "540", "-3.9k", "1.5m": a figure short enough to sit on a chart. */
export function compact(cents) {
  const units = cents / 100
  const size = Math.abs(units)
  const sign = units < 0 ? '-' : ''
  if (size >= 1_000_000) return sign + trimFigure(size / 1_000_000) + 'm'
  if (size >= 1_000) return sign + trimFigure(size / 1_000) + 'k'
  return sign + String(Math.round(size))
}

// BigDecimal(value).setScale(1, HALF_UP): toFixed rounds the double's exact value the same way.
const trimFigure = value => (value >= 100 ? String(Math.round(value)) : stripZeros(value.toFixed(1)))

/** A scale's figure: compact, but a half under ten keeps its tenth ("2.5", not "3"). */
export function tick(cents) {
  return Math.abs(cents) < 10_00 && cents % 100 !== 0 ? stripZeros((cents / 100).toFixed(1)) : compact(cents)
}

/** The top of a scale from 0 just past [maximum] whose half is a round figure too: 4k, 5k, 3k. */
export function scaleTop(maximum) {
  if (maximum <= 0) return 100_00
  const rough = maximum / 2
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const half = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * magnitude >= rough) * magnitude
  return Math.trunc(Math.ceil(maximum / half) * half)
}

const floorDiv = (a, b) => Math.floor(a / b)

/**
 * The bottom, top and step of a scale holding [low] to [high], on round steps; unlike scaleTop it can
 * go below zero, as net assets can. A flat line still gets a scale a tenth of its size, at least 100.
 */
export function scaleSpan(low, high) {
  const step = Math.max(Math.trunc(scaleTop(Math.max(high - low, Math.trunc(Math.abs(high) / 10), 100_00)) / 2), 1)
  const bottom = floorDiv(low, step) * step
  let top = -floorDiv(-high, step) * step
  if (top === bottom) top += step
  return { bottom, top, step }
}

/** A share of a month's total as a whole percent. */
export const sharePercent = (cents, total) => `${Math.round((cents * 100) / Math.max(total, 1))}%`
