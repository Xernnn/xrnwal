// What the settings pages work out (ui/Assist.kt, ui/SyncScreen.kt, ui/Notices.kt, data/Repository.kt's
// Rebased, data/Settings.kt): the phone's labels and presets, rates as its Currencies page writes them,
// the Exchange Rate converter, the base currency's change, what an earlier copy may hold, reminders'
// days and the shops' lines. Pure, so the tests check each against the phone's rules.

import { convert, Dec, parseMoney, wholeUnits } from './money.js'
import { dayOf, monthLabel, monthOf, monthRange, periodRules, shortDay, timeText, weekday, ymd } from './periods.js'
import { javaDouble, javaDoubleOrNull } from './csv.js'
import { TRANSFER } from './wallet.js'
import { planProblem, ruleProblem } from './schedule.js'

// ---- labels -----------------------------------------------------------------------------------

export const SEPARATOR_LABELS = ['$1,000.01', '$1.000,01', 'Adaptive'] // SeparatorStyle
export const DECIMAL_LABELS = ['Adaptive', '1', '2'] // DecimalMode
export const WEEKEND_LABELS = ['No change', 'Forward', 'Backward'] // WeekendRule
export const BELONGING_LABELS = ['Start date this month', 'Start date next month'] // Belonging
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const REPEATS = ['Daily', 'Weekly', 'Monthly']
export const PRESETS = [
  ['Time to record your accounts', 'Record one now'],
  ['Did you spend today?', 'Add it before you forget'],
  ['Check your budget', 'See how this month is going']
]

export const DEFAULT_EXPENSE = 0xffff3b30
export const DEFAULT_INCOME = 0xff00d639

/** The Colors page's twelve, as its ColorDialog offers them. */
export const SWATCHES = [
  0xffffffff, DEFAULT_EXPENSE, DEFAULT_INCOME, 0xfff4668f, 0xff6c9bef, 0xffffd21f,
  0xff40e0c8, 0xffd94cb5, 0xfff2994a, 0xff7ed332, 0xffa3dcff, 0xff3344bb
]

// ---- Start of Month ---------------------------------------------------------------------------

/**
 * The Start of Month page's preview: today, and the accounting month holding it with its first and
 * last day, then the [more] months after it, as [settings] would place them.
 */
export function monthPreview(settings, today, more = 2) {
  const rules = periodRules(settings)
  const current = monthOf(today, rules)
  return Array.from({ length: more + 1 }, (_, i) => {
    const ym = current + i
    const range = monthRange(ym, rules)
    return { ym, label: monthLabel(ym, today), start: range.start, end: range.end, text: `${shortDay(range.start)} - ${shortDay(range.end)}` }
  })
}

// ---- rates ------------------------------------------------------------------------------------

/** BigDecimal(text) rounded to [digits] significant digits, half up, its trailing zeros gone, as plain text. */
function significant(text, digits) {
  const d = Dec.parse(text)
  if (!d || d.u === 0n) return '0'
  const len = (d.u < 0n ? -d.u : d.u).toString().length
  const drop = len - digits
  const r = drop > 0 ? d.rounded(d.s - drop) : d
  return r.stripped().plain()
}

/** A rate as the Currencies page lists it: six significant digits, "1.52", "0.0000588". */
export const rateText = rate => significant(javaDouble(rate), 6)

/** A rate as its editor opens with it: every digit, never in E notation. */
export const rateInput = rate => Dec.parse(javaDouble(rate)).plain()

/** What a rate field holds, as the phone reads it (a comma for the point); null unless a positive number. */
export function parseRate(text) {
  const v = javaDoubleOrNull(String(text).trim().replace(/,/g, '.'))
  return v !== null && Number.isFinite(v) && v > 0 ? v : null
}

/** The accounts, savings plans and recurring rules in [code]: a rate they use can't go. */
export function currencyInUse(wallet, code) {
  return wallet.accounts.some(a => a.currency === code) || wallet.plans.some(p => p.currency === code) || wallet.recurring.some(r => r.currency === code)
}

/**
 * Rebased.of: the bills, rates and budgets with the base moved from [previous] to [code], or null
 * when [code] has no rate. Each bill's own rate is rescaled, so converted history stays as it was,
 * except a bill already in [code], which is now simply in the base. Budgets are sums of the base, so
 * they are converted at today's rate, as balances are.
 */
export function rebased(previous, code, bills, rates, budgets) {
  const pivot = rates.find(r => r.code === code)?.rate
  if (pivot === undefined) return null
  const moved = rates.filter(r => r.code !== code).map(r => ({ ...r, rate: r.rate / pivot }))
  // The rates table is keyed by code: the old base, put last, takes any row it had.
  const out = [...moved.filter(r => r.code !== previous), { code: previous, rate: 1.0 / pivot, sort: moved.length }]
  return {
    bills: bills.map(b => ({ ...b, rate: b.currency === code ? 1.0 : (b.rate ?? 1) / pivot })),
    rates: out,
    budgets: budgets.map(b => ({ ...b, amountCents: convert(b.amountCents, 1.0 / pivot) }))
  }
}

// ---- the converter ----------------------------------------------------------------------------

const POW2 = n => 2n ** BigInt(n)

/** A double's exact value, as BigDecimal(double) takes it: {n, d}, d a power of two. */
function exact(x) {
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, x)
  const hi = view.getUint32(0)
  const lo = view.getUint32(4)
  const sign = hi >>> 31 ? -1n : 1n
  const e = (hi >>> 20) & 0x7ff
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo)
  let exp
  if (e === 0) exp = -1074
  else {
    m |= 1n << 52n
    exp = e - 1075
  }
  return exp >= 0 ? { n: sign * m * POW2(exp), d: 1n } : { n: sign * m, d: POW2(-exp) }
}

/**
 * The converter's figure in [to] for [text] typed in [from] (converted): read as an amount is read
 * everywhere else, worked out exactly as BigDecimal does, to two places half up, written with
 * [format]'s decimal mark. Empty for nothing it can read.
 */
export function converted(text, from, to, rateOf, format) {
  const cents = parseMoney(text, format.decimal, wholeUnits(from))
  if (cents === null) return ''
  const a = exact(rateOf(from))
  const b = exact(rateOf(to))
  // cents/100 × a ÷ b, to two places: cents × a.n × b.d / (a.d × b.n), in hundredths.
  let num = BigInt(cents) * a.n * b.d
  let den = a.d * b.n
  if (den < 0n) {
    num = -num
    den = -den
  }
  const neg = num < 0n
  const abs = neg ? -num : num
  let q = abs / den
  if ((abs % den) * 2n >= den) q += 1n
  const value = new Dec(neg ? -q : q, 2).stripped().plain()
  return value.replace('.', format.decimal)
}

// ---- the server's copies ----------------------------------------------------------------------

/** "Dec 17 9:05 PM", as the sync page writes when a copy was written; the text itself when unreadable. */
export function whenText(updated) {
  const t = Date.parse(updated)
  if (Number.isNaN(t)) return String(updated ?? '')
  const local = new Date(t)
  const day = dayOf(local.getFullYear(), local.getMonth() + 1, local.getDate())
  return `${shortDay(day)} ${timeText(local.getHours() * 60 + local.getMinutes())}`
}

/** Whether [value] or anything in it is a whole number past what a JavaScript number keeps exactly. */
function hasUnsafe(value) {
  const todo = [value]
  while (todo.length) {
    const v = todo.pop()
    if (typeof v === 'number') {
      if (Number.isInteger(v) && !Number.isSafeInteger(v)) return true
    } else if (v && typeof v === 'object') {
      todo.push(...Object.values(v))
    }
  }
  return false
}

const MINUTES_IN_DAY = 1440
const OFFSETS = 18 * 3600

/**
 * What stops the page from going back to the copy [doc], or null: the server's rule (a document with a
 * list of bills) and what the phone's BackupReader refuses, as it would fail on them once it took the
 * copy: a newer app's format (past version 4), settings it can't read or out of range, a reminder at
 * no minute of the day, a shop of no type, a rate that isn't a positive number, an offset no zone has,
 * and version 4's rows it couldn't work with (Holding.problem, Lot.problem, Valuation.problem,
 * Price.problem, Subscription.problem).
 */
export function copyProblem(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Array.isArray(doc.bills)) return 'This copy has no bills list'
  if ((doc.version ?? 3) > 4) return 'This copy was made by a newer version of the app'
  if (hasUnsafe(doc)) return 'This copy has numbers too large for this page'
  let s
  try {
    s = typeof doc.settings === 'string' ? JSON.parse(doc.settings) : null
  } catch {
    s = null
  }
  if (!s || typeof s !== 'object') return "This copy's settings can't be read"
  const within = (v, lo, hi, fallback) => {
    const x = v ?? fallback
    return Number.isInteger(x) && x >= lo && x <= hi
  }
  if (!within(s.separators, 0, 2, 1) || !within(s.decimals, 0, 2, 0) || !within(s.weekendRule, 0, 2, 0) || !within(s.belonging, 0, 1, 0) ||
    !within(s.firstDayOfWeek, 1, 7, 1) || !within(s.startDay, 1, 31, 1) || !within(s.fyStartMonth, 1, 12, 7) ||
    !MANUAL_RATES.test(s.ratesManual ?? '')) return "This copy's settings are out of range"
  // As BackupReader.read: each rule, plan, reminder and template the phone would work out and fail on.
  const rows = key => (Array.isArray(doc[key]) ? doc[key] : [])
  const rule = rows('recurring').map(ruleProblem).find(Boolean)
  if (rule) return `In this copy ${rule}`
  const plan = rows('plans').map(planProblem).find(Boolean)
  if (plan) return `In this copy ${plan}`
  if (rows('templates').some(t => !within(t.type, 0, 2, -1))) return 'This copy has a template of a type this app does not have'
  if ((doc.rates ?? []).some(r => !(Number.isFinite(r.rate) && r.rate > 0))) return 'This copy has a rate that is not a positive number'
  if ((doc.reminders ?? []).some(r => !within(r.minuteOfDay, 0, MINUTES_IN_DAY - 1, 1200))) return 'This copy has a reminder at no time of day'
  if (rows('reminders').some(r => r.startEpochDay != null && !within(r.startEpochDay, dayOf(1, 1, 1), dayOf(9999, 12, 31), 0))) return 'This copy has a reminder that starts on no date the calendar has'
  if ((doc.shops ?? []).some(sh => !within(sh.type, 0, 2, -1))) return 'This copy has a shop of a type this app does not have'
  const offsetOk = r => r.offsetSeconds === undefined || r.offsetSeconds === null || (Number.isInteger(r.offsetSeconds) && Math.abs(r.offsetSeconds) <= OFFSETS)
  if (!doc.bills.every(offsetOk) || !(doc.adjustments ?? []).every(offsetOk)) return 'This copy has a time no time zone has'
  const calendar = day => within(day, dayOf(1, 1, 1), dayOf(9999, 12, 31), null)
  if (rows('holdings').some(h => !within(h.kind, 0, 5, 0))) return 'This copy has a holding of a kind this app does not have'
  if (rows('lots').some(l => typeof l.units !== 'string' || !UNITS.test(l.units) || !calendar(l.epochDay))) return 'This copy has a holding bought in units or on a day this app cannot read'
  if (rows('valuations').some(v => !calendar(v.epochDay))) return 'This copy has a holding valued on no date the calendar has'
  if (rows('prices').some(p => !(Number.isFinite(p.price) && p.price > 0) || !calendar(p.epochDay))) return 'This copy has a price that is not a positive number'
  if (rows('subscriptions').some(x => !CADENCES.includes(x.cadence ?? 'MONTHLY') || !within(x.status, 0, 1, 0))) return 'This copy has a subscription this app cannot read'
  return null
}

/** Lot.UNITS: a plain decimal, a minus for units sold. */
export const UNITS = /^-?\d+(\.\d+)?$/

/** Settings.MANUAL_RATES: nothing, or currency codes of capitals and digits between commas. */
export const MANUAL_RATES = /^([A-Z0-9]+(,[A-Z0-9]+)*)?$/

/** SubscriptionCadence.ALL. */
export const CADENCES = ['WEEKLY', 'MONTHLY', 'YEARLY']

// ---- reminders --------------------------------------------------------------------------------

/** "9:00 PM  Daily", as the Reminders page lists one. */
export const reminderLine = r => `${timeText(r.minuteOfDay ?? 1200)}  ${REPEATS[r.repeat ?? 0] ?? REPEATS[0]}`

/** "Mondays", "On the 17th": the day a weekly or monthly reminder comes, from the day it counts from. */
export function reminderDay(r) {
  if ((r.repeat ?? 0) === 0 || r.startEpochDay === undefined || r.startEpochDay === null) return null
  const { d } = ymd(r.startEpochDay)
  if (r.repeat === 1) return `${WEEKDAY_LONG[weekday(r.startEpochDay) - 1]}s`
  const suffix = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'
  return `On the ${d}${suffix}`
}

/**
 * The day a reminder counts from for a weekly one on weekday [pick] (1 Monday ... 7 Sunday) or a
 * monthly one on day [pick] of the month: the first such day from [today] on. The phone rings a weekly
 * reminder on its start's weekday and a monthly one on its start's day of the month (the month's last
 * day when it has fewer), so only that is read from it.
 */
export function reminderStart(repeat, pick, today) {
  if (repeat === 1) return today + ((pick - weekday(today) + 7) % 7)
  if (repeat !== 2) return today
  const { y, m, d } = ymd(today)
  for (let i = 0; i < 12; i++) {
    const ym = y * 12 + (m - 1) + i
    const yy = Math.floor(ym / 12)
    const mm = (ym % 12) + 1
    const length = new Date(Date.UTC(yy, mm, 0)).getUTCDate()
    if (pick <= length && (i > 0 || pick >= d)) return dayOf(yy, mm, pick)
  }
  return today
}

// ---- shops (ui/Notices.kt) --------------------------------------------------------------------

/** Ids kept as "3,1,2", as Shop.recent and Shop.tagIds are: what can't be read is left out. */
const idList = text => String(text ?? '').split(',').map(t => t.trim()).filter(t => /^-?\d+$/.test(t)).map(Number)
export const shopRecent = shop => idList(shop.recent)
export const shopTags = shop => idList(shop.tagIds)

/** Snapshot.categoryOf: the shop's one category, while it has exactly one it knows; never a transfer's. */
export function shopCategory(wallet, shop) {
  if (shop.type === TRANSFER) return null
  const known = [...new Set(shopRecent(shop))].filter(id => wallet.categoryById.has(id))
  return known.length === 1 ? known[0] : null
}

/** "Food", "Food, Household" for one recorded under both, or the account a transfer is with. */
export function shopDetail(wallet, shop) {
  if (shop.type === TRANSFER) return `Transfer  ${wallet.accountById.get(shop.otherAccountId)?.name?.trim() ?? ''}`.trim()
  return [...new Set(shopRecent(shop))].map(id => wallet.categoryById.get(id)?.name).filter(Boolean).join(', ') || 'Uncategorised'
}

/** The shops as the phone lists them: by name, whatever its case, then by id. */
export const shopsInOrder = shops => [...shops].sort((a, b) => {
  const x = String(a.name).toLowerCase()
  const y = String(b.name).toLowerCase()
  return x < y ? -1 : x > y ? 1 : a.id - b.id
})

export { javaDouble }
