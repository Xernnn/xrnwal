// Net worth month by month (data/NetWorth.kt), for Accounts' chart by kind and Reports' Net Assets
// card: the accounts, the people and each kind of holding (lib/holdings.js worth).

import { worth } from './holdings.js'
import { browserOffset, localDay, monthOf, monthRange } from './periods.js'
import { billDay } from './wallet.js'

const adjustmentDay = a => localDay(a.atMillis, a.offsetSeconds ?? browserOffset(a.atMillis))
const depositDay = d => localDay(d.atMillis, browserOffset(d.atMillis))

/**
 * [{ym, cents, kinds}]: net worth at the end of each accounting month from the first with a bill,
 * correction, deposit, lot or value, at most [months] of them up to [through] (the month holding
 * [today] unless given); [kinds] by WORTH_KINDS. The month holding today is today's figure, and no
 * month after it is drawn. Each earlier one counts only what was dated in or before it, and each
 * holding at that month's end, at its prices and values then, with the same accounts and holdings in
 * every month, at the rates holdings.js's rateOn gives.
 */
export function netWorth(wallet, today, { months = 12, through = null } = {}) {
  const rules = wallet.rules
  const current = monthOf(today, rules)
  const until = through ?? current
  const firsts = [
    wallet.bills.length ? Math.min(...wallet.bills.map(billDay)) : null,
    wallet.adjustments.length ? Math.min(...wallet.adjustments.map(adjustmentDay)) : null,
    wallet.deposits.length ? Math.min(...wallet.deposits.map(depositDay)) : null,
    wallet.lots.length ? Math.min(...wallet.lots.map(l => l.epochDay)) : null,
    wallet.valuations.length ? Math.min(...wallet.valuations.map(v => v.epochDay)) : null
  ].filter(d => d !== null)
  if (!firsts.length) return []
  const first = monthOf(Math.min(...firsts), rules)
  const start = Math.max(first, until - (months - 1))
  const last = Math.min(until, current)
  const points = []
  for (let ym = start; ym <= last; ym++) {
    let w
    if (ym === current) {
      w = worth(wallet, today)
    } else {
      const end = monthRange(ym, rules).end
      const then = wallet.withOnly({
        bills: wallet.bills.filter(b => billDay(b) <= end),
        adjustments: wallet.adjustments.filter(a => adjustmentDay(a) <= end),
        deposits: wallet.deposits.filter(d => depositDay(d) <= end)
      })
      w = worth(then, end)
    }
    points.push({ ym, cents: w.net, kinds: w.byKind })
  }
  return points
}
