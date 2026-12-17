// The page's exchange rates (docs/next.md part 2): the one place on the page that answers "the rate of
// [code] on [day]" (rateOn), the rate a bill of a day takes, asking the server for a day's rates when
// a bill needs them, and the daily update of the copy's rates. The rules are lib/rates.js's; this is
// where they meet the page's copy and its server.

import { anyLayer } from './components.js'
import { useDayRates } from './lib/holdings.js'
import { automatic, dayRate, dayRatesFrom, editorRate, pageUpdateDue, RATES_FROM, RateBook } from './lib/rates.js'
import { billDay } from './lib/wallet.js'
import { api, render, S, today, write } from './state.js'

/** What the server said, for the wallet's base. */
export const book = new RateBook(api)

// Every holding's figure, and so net worth month by month, at each day's rate (lib/holdings.js rateOn).
useDayRates(dayRatesFrom(book))

const walletCodes = w => w.rates.map(r => r.code).filter(c => c !== w.base)

/**
 * What one unit of [code] was worth in the wallet's base on [day] (an epoch day), as the server said
 * it, or null when the page hasn't heard. The holdings and net worth over time read it too.
 */
export const rateOn = (code, day) => (S.wallet ? book.rateOn(S.wallet.base, code, day) : null)

/** The server's rate of [code] on [day] for a currency that follows it, or null (kept by hand, or not heard yet). */
export function serverRateOn(code, day) {
  const w = S.wallet
  return w && automatic(w.settings, code) ? rateOn(code, day) : null
}

/** The rate a bill in [code] on [day] takes (lib/rates.js's dayRate): the day's, or the copy's own. */
export function billRateOn(code, day) {
  const w = S.wallet
  return dayRate({ code, day, base: w.base, settings: w.settings, rateOn, copyRate: w.rate(code) })
}

/**
 * Asks the server for [day]'s rates when one of [codes] follows it and isn't known yet; the wallet's
 * other currencies come with it. Resolves true when one of [codes] became known.
 */
export async function ensureDay(day, codes) {
  const w = S.wallet
  if (!w) return false
  const wanted = codes.filter(c => c !== w.base && automatic(w.settings, c) && rateOn(c, day) === null)
  if (!wanted.length) return false
  try {
    await book.ensure(w.base, day, [...new Set([...walletCodes(w), ...wanted])])
  } catch {
    return false
  }
  return wanted.some(c => rateOn(c, day) !== null)
}

/**
 * The daily update (Rates.update on the phone): today's rates from the server into the copy, but for
 * the currencies kept by hand. Only when rates update by themselves and neither device has written
 * them for a day ([pageUpdateDue]), unless [force]d (the refresh button). Resolves whether the copy
 * took them.
 */
export async function updateRates({ force = false } = {}) {
  const w = S.wallet
  if (!w || S.readOnly) return false
  if (!force && !pageUpdateDue(w.settings, Date.now())) return false
  const codes = walletCodes(w)
  if (!codes.length) return false
  let answer
  try {
    answer = await book.day(w.base, today(), codes)
  } catch {
    return false
  }
  if (!answer || S.wallet?.base !== answer.base) return false
  const done = (await write({ kind: 'rates.update', rates: answer.rates, at: Date.now() }, { quiet: true })) !== null
  if (done && !S.editor && !anyLayer()) render()
  return done
}

/**
 * The rate a lot's bill in [code] on [day] takes (the lot sheet's, as the bill editor's: editorRate),
 * [before] the bill it had: its own while in that currency on its own day, else the day's from the
 * server, asked for first when the page hasn't heard it, else its own or the copy's.
 */
export async function lotRate(code, day, before = null) {
  await ensureDay(day, [code])
  const w = S.wallet
  return editorRate({ currency: code, day, base: w.base, basis: before, basisDay: before ? billDay(before) : null, serverRateOf: serverRateOn, copyRateOf: c => w.rate(c) })
}

/**
 * Asks the server once for the days the holdings' figures need: each currency a holding in the total is
 * kept in and that follows the server, from its first lot or value (at most ten years back) to today,
 * and draws again when they come. The net worth chart then values each month at its rates.
 */
export async function ensureHoldingRates() {
  const w = S.wallet
  if (!w) return false
  const t = today()
  const from = Math.max(RATES_FROM, t - 3650)
  const firsts = new Map()
  for (const lot of w.lots ?? []) firsts.set(lot.holdingId, Math.min(firsts.get(lot.holdingId) ?? lot.epochDay, lot.epochDay))
  for (const v of w.valuations ?? []) firsts.set(v.holdingId, Math.min(firsts.get(v.holdingId) ?? v.epochDay, v.epochDay))
  const wanted = new Map()
  for (const x of w.holdings ?? []) {
    const first = firsts.get(x.id)
    if (x.currency === w.base || first === undefined || !automatic(w.settings, x.currency)) continue
    wanted.set(x.currency, Math.min(wanted.get(x.currency) ?? t, Math.max(from, first)))
  }
  const base = w.base
  const asked = [...wanted].filter(([code, first]) => book.rateOn(base, code, first) === null || book.rateOn(base, code, t) === null)
  if (!asked.length) return false
  const got = await Promise.all(asked.map(([code, first]) => book.series(base, code, first, t).then(() => true, () => false)))
  if (got.some(Boolean) && S.wallet?.base === base && !S.editor && !anyLayer()) render()
  return got.some(Boolean)
}
