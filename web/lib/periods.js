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

/** The settings that place a month: Start of Month, On weekends, the month it belongs to, the week's first day. */
export function periodRules(settings = {}) {
  return {
    startDay: settings.startDay ?? 1,
    weekend: settings.weekendRule ?? 0, // 0 no change, 1 the Friday before, 2 the Monday after
    belonging: settings.belonging ?? 0, // 0 the month it starts in, 1 the month after
    firstDayOfWeek: settings.firstDayOfWeek ?? 1
  }
}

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

/** This browser's offset from UTC at [atMillis], in seconds: where a bill entered here is entered. */
export const browserOffset = atMillis => -new Date(atMillis).getTimezoneOffset() * 60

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
