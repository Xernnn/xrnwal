// Each day's exchange rates, from the page's own server (docs/next.md part 2), rule for rule as the
// phone's data/Rates.kt has them. A rate is what one unit of a currency is worth in the wallet's base,
// as the copy's `rates` rows keep it. The server answers a day's rates (GET /rates: that day's, or the
// nearest earlier day's it keeps) and one currency's over a span of days (GET /rates/series); what it
// said is kept in a small cache, which then answers "the rate of [code] on [day]" (rateOn) without
// asking again. No other source is ever asked.

import { isoDay, parseIsoDay } from './periods.js'

const DAY_MS = 86_400_000
// A day the server had no rates for, or couldn't be reached about, isn't asked about again this soon.
const MISS_WAIT_MS = 5 * 60_000

/** The first day the server has rates for (its RATES_FROM): "All" on a currency's chart starts here. */
export const RATES_FROM = parseIsoDay('2024-03-02')

// ---- the settings: ratesAuto and ratesManual ----------------------------------------------------

/** The currencies whose rate was typed by hand (Settings.manualRates). */
export function manualRates(settings) {
  return new Set(String(settings?.ratesManual ?? '').split(',').map(c => c.trim()).filter(Boolean))
}

/** ratesManual with [code] kept by hand ([on]) or not: the codes sorted, comma separated (Settings.withManual). */
export function withManual(ratesManual, code, on) {
  const codes = manualRates({ ratesManual })
  if (on) codes.add(code)
  else codes.delete(code)
  return [...codes].sort().join(',')
}

/** Whether [code]'s rate follows the server's: rates update by themselves and it isn't kept by hand. */
export const automatic = (settings, code) => settings?.ratesAuto !== false && !manualRates(settings).has(code)

/**
 * The page's turn at the daily update: rates update by themselves, and none were written for a day.
 * The phone updates once on each day it is used, so the page writes only when the phone hasn't, and
 * the two don't both write each morning (Rates.kt's dueOnPhone is the phone's side).
 */
export const pageUpdateDue = (settings, now) => settings?.ratesAuto !== false && now - (Number(settings?.ratesUpdatedAt) || 0) >= DAY_MS

/**
 * The copy's rates after an update from the server's [answer] ({code: rate}): each row whose code it
 * names takes its rate, but those in [manual], which stay as typed. {rows, changed}: the rows (new
 * objects where changed) and the codes whose rate changed.
 */
export function updatedRates(rows, answer, manual) {
  const changed = []
  const out = rows.map(r => {
    const rate = answer[r.code]
    if (manual.has(r.code) || !(typeof rate === 'number' && Number.isFinite(rate) && rate > 0) || rate === r.rate) return r
    changed.push(r.code)
    return { ...r, rate }
  })
  return { rows: out, changed }
}

// ---- a bill's rate --------------------------------------------------------------------------------

/**
 * The rate a bill in [code] on [day] takes (Rates.dayRate): 1 in the base; the server's rate of that
 * day for a currency that follows the server ([automatic]) once it is known ([rateOn]); otherwise the
 * copy's own rate ([copyRate]), as before, which is what a currency kept by hand has on every day.
 */
export function dayRate({ code, day, base, settings, rateOn, copyRate }) {
  if (code === base) return 1
  if (automatic(settings, code)) {
    const known = rateOn(code, day)
    if (known !== null && known !== undefined) return known
  }
  return copyRate
}

/**
 * The rate the editor saves a bill at (BillEdit's billRate; docs/next.md part 2, "The editor's
 * rate"): a rate typed in this editor while the bill is still in that currency; else the stored
 * bill's own ([basis], or what a swap of a transfer's accounts left) while it is in its currency on
 * its own day ([basisDay]); else the server's rate of the day ([serverRateOf](code, day), null for a
 * currency kept by hand or a day not known); else the stored bill's own still, or for a new bill or
 * another currency the copy's ([copyRateOf](code)). So a new bill starts at its day's rate, a bill
 * moved to another day takes that day's, a typed rate stays through a change of day and goes with a
 * change of currency, and a rate the server can't give is never put over a saved bill's own.
 */
export function editorRate({ currency, day, base, typed = null, basis = null, basisDay = null, serverRateOf, copyRateOf }) {
  if (currency === base) return 1
  if (typed && typed.currency === currency) return typed.rate
  const own = basis && basis.currency === currency && typeof basis.rate === 'number' ? basis.rate : null
  if (own !== null && basisDay === day) return own
  const server = serverRateOf(currency, day)
  if (server !== null && server !== undefined) return server
  return own ?? copyRateOf(currency)
}

// ---- what the server said ---------------------------------------------------------------------------

/** [spans] with [from, to] added, overlapping or touching ones joined, in order. */
function addSpan(spans, from, to) {
  const all = [...spans, [from, to]].sort((a, b) => a[0] - b[0])
  const out = []
  for (const s of all) {
    const last = out[out.length - 1]
    if (last && s[0] <= last[1] + 1) last[1] = Math.max(last[1], s[1])
    else out.push([s[0], s[1]])
  }
  return out
}

const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0

/**
 * The server's answers in one base (RateCache): per currency, the rates of the days the server keeps
 * (points) and the spans of days over which every one of them is known (spans). A day's answer says
 * its rate holds from the day it is from to the day asked; a series says it has every day kept in its
 * span. A day's rate is then the latest point on or before it within one known span, as the server
 * itself answers a day it has no rates for; outside the spans it is not known (null), and asking
 * again fills it.
 */
export class RateCache {
  constructor(base) {
    this.base = base
    this.byCode = new Map()
  }

  entry(code) {
    let e = this.byCode.get(code)
    if (!e) this.byCode.set(code, (e = { points: new Map(), spans: [] }))
    return e
  }

  /** GET /rates's answer, {day, from, base, rates}. False when it isn't one for this base. */
  takeDay(answer) {
    const day = parseIsoDay(answer?.day ?? '')
    const from = parseIsoDay(answer?.from ?? '')
    if (answer?.base !== this.base || day === null || from === null || from > day || !answer.rates || typeof answer.rates !== 'object') return false
    for (const [code, rate] of Object.entries(answer.rates)) {
      if (!positive(rate) || code === this.base) continue
      const e = this.entry(code)
      e.points.set(from, rate)
      e.spans = addSpan(e.spans, from, day)
    }
    return true
  }

  /** GET /rates/series's answer, {code, base, from, to, rates: [{day, rate}]}. */
  takeSeries(answer) {
    const from = parseIsoDay(answer?.from ?? '')
    const to = parseIsoDay(answer?.to ?? '')
    if (answer?.base !== this.base || from === null || to === null || from > to || !Array.isArray(answer.rates) || answer.code === this.base) return false
    const e = this.entry(answer.code)
    for (const p of answer.rates) {
      const d = parseIsoDay(p?.day ?? '')
      if (d !== null && d >= from && d <= to && positive(p.rate)) e.points.set(d, p.rate)
    }
    e.spans = addSpan(e.spans, from, to)
    return true
  }

  /** What one unit of [code] was worth in the base on [day] (an epoch day), or null when not known. */
  rateOn(code, day) {
    if (code === this.base) return 1
    const e = this.byCode.get(code)
    const span = e?.spans.find(([a, b]) => a <= day && day <= b)
    if (!span) return null
    let best = null
    for (const d of e.points.keys()) if (d <= day && d >= span[0] && (best === null || d > best)) best = d
    return best === null ? null : e.points.get(best)
  }
}

/**
 * The rates one page (or test) has: a cache per base, filled from [api]'s rates() and rateSeries()
 * (lib/api.js), with a request already on its way shared rather than sent twice.
 */
export class RateBook {
  constructor(api, now = () => Date.now()) {
    this.api = api
    this.now = now
    this.cache = new RateCache(null)
    this.waiting = new Map()
    this.missed = new Map() // `${base}|${day}` -> when asking found nothing
  }

  cacheFor(base) {
    if (this.cache.base !== base) {
      this.cache = new RateCache(base)
      this.waiting.clear()
      this.missed.clear()
    }
    return this.cache
  }

  /** rateOn for the wallet in [base]: what the server said, never asking it. */
  rateOn(base, code, day) {
    return this.cacheFor(base).rateOn(code, day)
  }

  once(key, ask) {
    if (!this.waiting.has(key)) {
      const job = ask().finally(() => this.waiting.delete(key))
      this.waiting.set(key, job)
    }
    return this.waiting.get(key)
  }

  /**
   * The server's rates for [day] of [codes] in [base], kept: the answer, or null when it keeps none
   * by then. Throws as lib/api.js does when it can't be reached.
   */
  async day(base, day, codes) {
    const list = [...new Set(codes)].filter(c => c !== base).sort()
    const key = `d|${base}|${day}|${list.join(',')}`
    return this.once(key, async () => {
      const answer = await this.api.rates({ day: isoDay(day), codes: list, base })
      if (answer) this.cacheFor(base).takeDay(answer)
      return answer
    })
  }

  /**
   * [codes]' rates on [day], asked for only when one isn't known yet, and not again for a few minutes
   * after the server had none or couldn't be reached. True once all are known.
   */
  async ensure(base, day, codes) {
    const missing = codes.filter(c => c !== base && this.rateOn(base, c, day) === null)
    if (!missing.length) return true
    const key = `${base}|${day}`
    const missedAt = this.missed.get(key)
    if (missedAt !== undefined && this.now() - missedAt < MISS_WAIT_MS) return false
    try {
      await this.day(base, day, codes)
    } catch (err) {
      this.missed.set(key, this.now())
      throw err
    }
    const known = missing.every(c => this.rateOn(base, c, day) !== null)
    if (known) this.missed.delete(key)
    else this.missed.set(key, this.now())
    return known
  }

  /** [code]'s rates from [from] to [to] (epoch days) in [base]: [{day, rate}] with day an epoch day, kept. */
  async series(base, code, from, to) {
    const key = `s|${base}|${code}|${from}|${to}`
    return this.once(key, async () => {
      const answer = await this.api.rateSeries({ code, from: isoDay(from), to: isoDay(to), base })
      this.cacheFor(base).takeSeries(answer)
      return (answer?.rates ?? []).map(p => ({ day: parseIsoDay(p.day), rate: p.rate })).filter(p => p.day !== null && positive(p.rate))
    })
  }
}

/**
 * What every holding's figure, and so net worth month by month, values a currency at on a day
 * (lib/holdings.js useDayRates): [book]'s rate of that day for a currency that follows the server,
 * else null, for the copy's own.
 */
export const dayRatesFrom = book => (w, code, day) => (automatic(w.settings, code) ? book.rateOn(w.base, code, day) : null)

// ---- a currency's chart -------------------------------------------------------------------------

/** The spans a currency's page offers: 30 days, a year, or every day the server has. */
export const CHART_SPANS = [['month', '30 days'], ['year', '1 year'], ['all', 'All']]

/** The days [span] covers up to [today]: {from, to}. */
export function chartRange(span, today) {
  if (span === 'month') return { from: today - 29, to: today }
  if (span === 'all') return { from: Math.min(RATES_FROM, today), to: today }
  return { from: today - 364, to: today }
}

/** The newest point of a series, {day, rate}, or null. */
export const latestPoint = points => (points.length ? points.reduce((a, b) => (b.day > a.day ? b : a)) : null)

/** The change from the first point to the last, as a fraction (0.012 is 1.2% up), or null. */
export function seriesChange(points) {
  if (points.length < 2) return null
  const sorted = [...points].sort((a, b) => a.day - b.day)
  return sorted[sorted.length - 1].rate / sorted[0].rate - 1
}

/**
 * A scale for rates from [low] to [high]: {bottom, top, step} on round steps (1, 2, 2.5 or 5 of a
 * power of ten), about four of them; a flat line sits in the middle of one a fiftieth of its size.
 */
export function rateScale(low, high) {
  if (!(high - low > 0)) {
    const pad = Math.abs(high) / 100 || 0.5
    low -= pad
    high += pad
  }
  const rough = (high - low) / 4
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map(f => f * magnitude).find(s => s >= rough * 0.999)
  const bottom = Math.floor(low / step + 1e-9) * step
  let top = Math.ceil(high / step - 1e-9) * step
  if (top <= bottom) top = bottom + step
  return { bottom, top, step }
}

/** A level of that scale as the axis writes it: as many decimals as the step needs ("1.25", "16,500" as 16500). */
export function scaleLabel(value, step) {
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + (Math.abs(step / 10 ** Math.floor(Math.log10(step) + 1e-9) - 2.5) < 1e-9 ? 1 : 0))
  return value.toFixed(Math.min(decimals, 10))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Where a chart of [days] (epoch days, in order) over [span] is labelled: [{i, text}]. 30 days: a
 * day each week counted back from the last ("Dec 17"); a year: each month's first day ("Mar"); all:
 * each year's first day ("2025") and each half year's ("Jul").
 */
export function chartTicks(days, span) {
  const out = []
  const parts = d => {
    const t = new Date(d * DAY_MS)
    return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() }
  }
  days.forEach((day, i) => {
    const p = parts(day)
    const prev = i > 0 ? parts(days[i - 1]) : null
    if (span === 'month') {
      if ((days.length - 1 - i) % 7 === 0) out.push({ i, text: `${MONTHS[p.m]} ${p.d}` })
    } else if (span === 'year') {
      if (prev && prev.m !== p.m) out.push({ i, text: MONTHS[p.m] })
    } else if (prev && prev.y !== p.y) {
      out.push({ i, text: String(p.y) })
    } else if (prev && prev.m !== p.m && p.m === 6) {
      out.push({ i, text: MONTHS[p.m] })
    }
  })
  return out
}
