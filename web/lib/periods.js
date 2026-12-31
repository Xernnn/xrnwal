// Days and accounting months as the phone counts them (app/.../domain/Periods.kt). A day is a whole
// number of days since 1970-01-01, a month a whole number of months since year 0 (year × 12 + month
// − 1), so they compare and step as numbers.

const DAY_MS = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export const dayOf = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / DAY_MS)

export function ymd(day) {
  const t = new Date(day * DAY_MS)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

/** 1 Monday ... 7 Sunday. */
export const weekday = day => ((((day + 3) % 7) + 7) % 7) + 1

export const monthOfYear = (y, m) => y * 12 + (m - 1)
export const yearOf = ym => Math.floor(ym / 12)
export const monthNumber = ym => (ym % 12) + 1
export const monthLength = ym => new Date(Date.UTC(yearOf(ym), monthNumber(ym), 0)).getUTCDate()
export const calendarMonth = day => {
  const { y, m } = ymd(day)
  return monthOfYear(y, m)
}

/** "2026-12", as rolloverFrom is written, or null for one that can't be read (YearMonth.parse). */
export function parseMonth(text) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(text ?? ''))
  if (!m || +m[2] < 1 || +m[2] > 12) return null
  return monthOfYear(+m[1], +m[2])
}

/**
 * The settings that place a month: Start of Month, On weekends, the month it belongs to, the week's
 * first day, and the month a financial year starts in.
 */
export function periodRules(settings = {}) {
  return {
    startDay: settings.startDay ?? 1,
    weekend: settings.weekendRule ?? 0, // 0 no change, 1 the Friday before, 2 the Monday after
    belonging: settings.belonging ?? 0, // 0 the month it starts in, 1 the month after
    firstDayOfWeek: settings.firstDayOfWeek ?? 1,
    fyStartMonth: fyStartMonth(settings)
  }
}

// ---- the financial year ---------------------------------------------------------------------------
//
// A financial year runs from the 1st of the synced setting fyStartMonth (1 to 12, July unless set)
// to the day before the same date a year on, by the calendar: tax years don't move with Start of
// Month. It is named by the year it starts in, {kind: 'fy', year}, and labelled "FY 2026–27", or
// "FY 2026" when it is a calendar year.

/** The first month of the financial year, from the synced settings: July unless set to 1 to 12. */
export function fyStartMonth(settings = {}) {
  const m = settings?.fyStartMonth
  return Number.isInteger(m) && m >= 1 && m <= 12 ? m : 7
}

const fyFirst = rules => rules?.fyStartMonth ?? 7

/** The year the financial year holding [day] starts in. */
export function fyOf(day, rules) {
  const { y, m } = ymd(day)
  return m >= fyFirst(rules) ? y : y - 1
}

/** The first and last day of the financial year starting in [year]. */
export function fyRange(year, rules) {
  const first = fyFirst(rules)
  return { start: dayOf(year, first, 1), end: dayOf(year + 1, first, 1) - 1 }
}

/** "FY 2026–27", or "FY 2026" for one that is a calendar year. */
export function fyLabel(year, rules) {
  if (fyFirst(rules) === 1) return `FY ${year}`
  return `FY ${year}–${String((year + 1) % 100).padStart(2, '0')}`
}

/** The financial year holding [day], as a period. */
export const fyHolding = (day, rules) => ({ kind: 'fy', year: fyOf(day, rules) })

function anchor(ym, rules) {
  const date = dayOf(yearOf(ym), monthNumber(ym), Math.min(rules.startDay, monthLength(ym)))
  const wd = weekday(date)
  if (wd < 6 || rules.weekend === 0) return date
  if (rules.weekend === 1) return date - (wd - 5) // previous-or-same Friday
  return date + (8 - wd) // next-or-same Monday
}

/** The first and last day of the accounting month labelled [ym]. */
export function monthRange(ym, rules) {
  const first = rules.belonging === 0 ? ym : ym - 1
  return { start: anchor(first, rules), end: anchor(first + 1, rules) - 1 }
}

/** The accounting month holding [day]: always exactly one. */
export function monthOf(day, rules) {
  let first = calendarMonth(day)
  while (anchor(first, rules) > day) first--
  while (anchor(first + 1, rules) <= day) first++
  return rules.belonging === 0 ? first : first + 1
}

export function weekRange(day, rules) {
  const back = (weekday(day) - rules.firstDayOfWeek + 7) % 7
  return { start: day - back, end: day - back + 6 }
}

export const inRange = (day, range) => day >= range.start && day <= range.end

/** "Nov", or "Nov 2025" for another year's, as the phone labels a month. */
export function monthLabel(ym, today) {
  const name = MONTHS[monthNumber(ym) - 1]
  return yearOf(ym) === ymd(today).y ? name : `${name} ${yearOf(ym)}`
}

/** "Nov 6 Fri", over a day's bills. */
export function dayHeader(day) {
  const { m, d } = ymd(day)
  return `${MONTHS[m - 1]} ${d} ${WEEKDAYS[weekday(day) - 1]}`
}

/** "Nov 6". */
export function shortDay(day) {
  const { m, d } = ymd(day)
  return `${MONTHS[m - 1]} ${d}`
}

/** The day a bill was on where it was entered: its moment moved by its own offset from UTC. */
export const localDay = (atMillis, offsetSeconds) => Math.floor((atMillis + offsetSeconds * 1000) / DAY_MS)

/** Minutes into that day. */
export const localMinutes = (atMillis, offsetSeconds) => {
  const ms = atMillis + offsetSeconds * 1000
  return Math.floor((ms - Math.floor(ms / DAY_MS) * DAY_MS) / 60_000)
}

/**
 * This browser's offset from UTC at [atMillis], in seconds: where a bill entered here is entered.
 * 0 minus, not unary minus, so UTC gives 0 and not -0, which no copy read from JSON holds.
 */
export const browserOffset = atMillis => 0 - new Date(atMillis).getTimezoneOffset() * 60

/** Today here. */
export function today(now = Date.now()) {
  return localDay(now, browserOffset(now))
}

/** The moment [day] at [minutes] is in this browser's zone. */
export function browserMillis(day, minutes) {
  const { y, m, d } = ymd(day)
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60).getTime()
}

/** "9:05 AM", or "09:05" where the browser reads times so. */
export function timeText(minutes, h24 = uses24Hour()) {
  const h = Math.floor(minutes / 60)
  const mm = String(minutes % 60).padStart(2, '0')
  if (h24) return `${String(h).padStart(2, '0')}:${mm}`
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`
}

let h24Cache = null
export function uses24Hour() {
  if (h24Cache === null) {
    try {
      h24Cache = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 === false
    } catch {
      h24Cache = false
    }
  }
  return h24Cache
}

/** "2026-11-06", for a date field. */
export function isoDay(day) {
  const { y, m, d } = ymd(day)
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function parseIsoDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  return m ? dayOf(+m[1], +m[2], +m[3]) : null
}

// ---- periods: a week, an accounting month, a year of them, or any span (domain/Periods.kt) ----
//
// {kind: 'week', day}, {kind: 'month', ym}, {kind: 'year', year}, {kind: 'fy', year} (a financial
// year) or {kind: 'custom', start, end}: plain objects, so a period can be kept, compared and passed
// around as data.

export const MONTH_NAMES = MONTHS
export const WEEKDAY_NAMES = WEEKDAYS
export const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** ISO 8601's week of [day] and the year it is counted in. */
export function isoWeek(day) {
  const thursday = day - weekday(day) + 4
  const year = ymd(thursday).y
  return { week: Math.floor((thursday - dayOf(year, 1, 1)) / 7) + 1, year }
}

export function periodRange(p, rules) {
  if (p.kind === 'week') return weekRange(p.day, rules)
  if (p.kind === 'month') return monthRange(p.ym, rules)
  if (p.kind === 'year') return { start: monthRange(monthOfYear(p.year, 1), rules).start, end: monthRange(monthOfYear(p.year, 12), rules).end }
  if (p.kind === 'fy') return fyRange(p.year, rules)
  return { start: p.start, end: p.end }
}

/** The week's number, counted from its fourth day so a week starting on Sunday keeps its usual one. */
export const weekNumber = (day, rules) => isoWeek(weekRange(day, rules).start + 3)

/** "Nov 2 - 8", "Oct 26 - Nov 1", with the year when it isn't this one; a year or more names both. */
export function spanText(start, end, today) {
  const a = ymd(start)
  const b = ymd(end)
  if (dayOf(a.y + 1, a.m, Math.min(a.d, monthLength(monthOfYear(a.y + 1, a.m)))) <= end) return `${shortDay(start)}, ${a.y} - ${shortDay(end)}, ${b.y}`
  const last = a.y === b.y && a.m === b.m ? String(b.d) : shortDay(end)
  const t = ymd(today).y
  return `${shortDay(start)} - ${last}${a.y === t && b.y === t ? '' : `, ${b.y}`}`
}

/** "Week 45", "Nov", "Nov 2025", "2026" or a span, as the phone's period switcher reads. */
export function periodLabel(p, rules, today) {
  if (p.kind === 'week') {
    const { week, year } = weekNumber(p.day, rules)
    return year === ymd(today).y ? `Week ${week}` : `Week ${week} ${year}`
  }
  if (p.kind === 'month') return monthLabel(p.ym, today)
  if (p.kind === 'year') return String(p.year)
  if (p.kind === 'fy') return fyLabel(p.year, rules)
  return spanText(p.start, p.end, today)
}

/** The same kind of period [steps] away; a custom span moves by its own length. */
export function shiftPeriod(p, steps) {
  if (p.kind === 'week') return { kind: 'week', day: p.day + 7 * steps }
  if (p.kind === 'month') return { kind: 'month', ym: p.ym + steps }
  if (p.kind === 'year' || p.kind === 'fy') return { kind: p.kind, year: p.year + steps }
  const days = (p.end - p.start + 1) * steps
  return { kind: 'custom', start: p.start + days, end: p.end + days }
}

/** The period of [kind] holding [day]. */
export function periodOf(kind, day, rules) {
  if (kind === 'week') return { kind: 'week', day: weekRange(day, rules).start }
  if (kind === 'year') return { kind: 'year', year: yearOf(monthOf(day, rules)) }
  if (kind === 'fy') return fyHolding(day, rules)
  return { kind: 'month', ym: monthOf(day, rules) }
}

/**
 * [p] once the day has gone from [before] to [now]: a period that held the day goes with it, as
 * December gives way to January. One picked away from the day stays, and so does a custom span.
 */
export function following(p, before, now, rules) {
  const held = periodRange(p, rules)
  const holds = day => day >= held.start && day <= held.end
  return p.kind === 'custom' || !holds(before) || holds(now) ? p : periodOf(p.kind, now, rules)
}

// ---- a period still going, against one before it (docs/cases/same-days.json) ----

/** Whether a period [kind] is held to the date a year before, not to as many days. */
const byDate = kind => kind === 'year' || kind === 'fy'

/**
 * The days of [other], an earlier period's {start, end}, that [range] is set against on [today], when
 * both are [kind]: as many as [range] has had, today counted; for a year, up to the same date a year
 * before, as a leap year has a day more; all of [other] once [range] has ended or has had as many.
 * [range] has begun by [today].
 */
export function samePart(kind, range, other, today) {
  if (today > range.end) return other
  const end = byDate(kind) ? Math.max(plusMonths(today, -12), other.start) : other.start + (today - range.start)
  return { start: other.start, end: Math.min(other.end, end) }
}

/**
 * What [part] of [other], a period [kind] called [name], is called: that name when it is the whole,
 * else its days, "1–15 Feb", "15 Nov – 4 Dec" or "2026 to 15 Mar"; [withYear] adds the year to days.
 */
export function partLabel(kind, name, other, part, withYear = false) {
  if (part.end >= other.end) return name
  const a = ymd(part.start)
  const b = ymd(part.end)
  const dayName = t => `${t.d} ${MONTHS[t.m - 1]}`
  const to = withYear ? `${dayName(b)} ${b.y}` : dayName(b)
  if (part.start === part.end) return byDate(kind) ? `${dayName(b)} ${b.y}` : to
  if (byDate(kind)) return `${name} to ${dayName(b)}`
  return a.y === b.y && a.m === b.m ? `${a.d}–${to}` : `${dayName(a)} – ${to}`
}

export const samePeriod = (a, b) => !!a && !!b && a.kind === b.kind && JSON.stringify(a) === JSON.stringify(b)

/** Calendar days in [range], so a month with a daylight-saving change is still its full length. */
export const rangeDays = range => range.end - range.start + 1

/** The day [n] months after [day], kept within the month as java.time's plusMonths keeps it. */
export function plusMonths(day, n) {
  const { y, m, d } = ymd(day)
  const ym = monthOfYear(y, m) + n
  return dayOf(yearOf(ym), monthNumber(ym), Math.min(d, monthLength(ym)))
}

/** "Nov 6, 2026", or "Nov 6" in this year. */
export function dateText(day, today) {
  const { y } = ymd(day)
  return y === ymd(today).y ? shortDay(day) : `${shortDay(day)}, ${y}`
}

/** The month and day of [day] in [ymd] form, with its weekday 1 (Mon) to 7. */
export const dayParts = day => ({ ...ymd(day), weekday: weekday(day) })
