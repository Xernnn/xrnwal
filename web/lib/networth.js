// Net assets month by month (data/NetWorth.kt), for Accounts' Net Assets over time and Reports' Net
// Assets card.

import { browserOffset, localDay, monthOf, monthRange } from './periods.js'
import { billDay } from './wallet.js'

const adjustmentDay = a => localDay(a.atMillis, a.offsetSeconds ?? browserOffset(a.atMillis))
const depositDay = d => localDay(d.atMillis, browserOffset(d.atMillis))

/**
 * [{ym, cents}]: net assets at the end of each accounting month from the first with a bill,
 * correction or deposit, at most [months] of them up to [through] (the month holding [today] unless
 * given). The month holding today is today's figure, and no month after it is drawn. Each earlier one
 * counts only what was dated in or before it, with the same accounts in every month, at today's
 * rates.
 */
export function netWorth(wallet, today, { months = 12, through = null } = {}) {
  const rules = wallet.rules
  const current = monthOf(today, rules)
  const until = through ?? current
  const firsts = [
    wallet.bills.length ? Math.min(...wallet.bills.map(billDay)) : null,
    wallet.adjustments.length ? Math.min(...wallet.adjustments.map(adjustmentDay)) : null,
    wallet.deposits.length ? Math.min(...wallet.deposits.map(depositDay)) : null
  ].filter(d => d !== null)
  if (!firsts.length) return []
  const first = monthOf(Math.min(...firsts), rules)
  const start = Math.max(first, until - (months - 1))
  const last = Math.min(until, current)
  const points = []
  for (let ym = start; ym <= last; ym++) {
    if (ym === current) {
      points.push({ ym, cents: wallet.netAssets().net })
    } else {
      const end = monthRange(ym, rules).end
      const then = wallet.withOnly({
        bills: wallet.bills.filter(b => billDay(b) <= end),
        adjustments: wallet.adjustments.filter(a => adjustmentDay(a) <= end),
        deposits: wallet.deposits.filter(d => depositDay(d) <= end)
      })
      points.push({ ym, cents: then.netAssets().net })
    }
  }
  return points
}
