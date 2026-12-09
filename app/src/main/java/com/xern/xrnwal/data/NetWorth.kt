package com.xern.xrnwal.data

import com.xern.xrnwal.domain.PeriodRules
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

/** Net assets at the end of an accounting [month], or for the month holding today, as they are now. */
data class NetPoint(val month: YearMonth, val cents: Long)

/**
 * Net assets month by month, as Accounts' figure counts them ([Snapshot.netAssets]): the end of each
 * accounting month from the first with a bill, correction or deposit, at most [months] of them up to
 * [through], by default the one holding [today]. Reports passes the last month of the period it shows.
 * The month holding today, when it is in, is today's figure, and no month after it is drawn. Each
 * earlier point is what the balances read with only what was dated in or before that month: the
 * opening balances, the latest correction by then and what came after it. The same accounts count in
 * every month (those in the total and not archived, as now), at today's rates, since rates keep no
 * history and accounts no opening date.
 */
fun Snapshot.netWorth(
    rules: PeriodRules,
    today: LocalDate,
    months: Int = 12,
    zone: ZoneId = ZoneId.systemDefault(),
    through: YearMonth = rules.monthOf(today),
): List<NetPoint> {
    val current = rules.monthOf(today)
    val firstDates = listOfNotNull(
        bills.minOfOrNull { it.date },
        adjustments.minOfOrNull { it.date },
        deposits.minOfOrNull { it.atMillis }?.let { Instant.ofEpochMilli(it).atZone(zone).toLocalDate() },
    )
    val first = firstDates.minOrNull()?.let(rules::monthOf) ?: return emptyList()
    val start = maxOf(first, through.minusMonths(months - 1L))
    val last = minOf(through, current)
    if (start > last) return emptyList()
    val points = ArrayList<NetPoint>()
    var month = start
    while (month <= last) {
        if (month == current) {
            points += NetPoint(current, netAssets().net)
        } else {
            val end = rules.monthRange(month).endInclusive
            val then = copy(
                bills = bills.filter { it.date <= end },
                adjustments = adjustments.filter { it.date <= end },
                deposits = deposits.filter { Instant.ofEpochMilli(it.atMillis).atZone(zone).toLocalDate() <= end },
            )
            points += NetPoint(month, then.netAssets().net)
        }
        month = month.plusMonths(1)
    }
    return points
}
