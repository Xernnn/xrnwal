package com.xern.xrnwal.data

import com.xern.xrnwal.domain.PeriodRules
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

/**
 * What net worth is made of, in this order (xrnhub's WORTH_KINDS): the accounts you pay from, the
 * people (what they owe you, less what you owe them), then each kind of holding ([HoldingKind]).
 */
object WorthKind {
    const val ACCOUNTS = 0
    const val PEOPLE = 1

    /** A holding of [kind] counts here; a kind this app doesn't know counts as Other, as xrnhub counts it. */
    fun ofHolding(kind: Int): Int = 2 + if (kind in HoldingKind.ALL) kind else HoldingKind.OTHER

    val NAMES = listOf("Accounts", "People", "Shares and funds", "Crypto", "Super", "Property", "Vehicles", "Other")
    val COUNT = NAMES.size
}

/**
 * Net worth at one moment: [byKind] in the base currency, one figure per [WorthKind]; [assets] and
 * [debts] as Accounts' figure counts them, a holding worth less than nothing among the debts.
 */
data class Worth(val byKind: List<Long>, val assets: Long, val debts: Long) {
    val net: Long get() = assets + debts
}

/**
 * A currency's rate to the base on [day]. Every holding's figure asks here: the server's rate of that
 * day for a currency that follows it, once the phone has heard it ([Snapshot.dayRates], data/Rates.kt),
 * else the copy's, today's ([Snapshot.rate]).
 */
fun Snapshot.rateOn(code: String, day: LocalDate): Double =
    if (code == baseCurrency) 1.0 else dayRates(code, day) ?: rate(code)

/**
 * Net worth at the end of [day]: [Snapshot.netAssets] (the accounts and, once they count, the people)
 * with the holdings counted in total and not archived beside it, each worth what [HoldingBook.value]
 * says that day. The people are what net assets holds beyond your own accounts, so whatever counts
 * them there counts them here. The balances are those of the bills this wallet holds: pass one with
 * only the bills up to [day] for a past figure, as [netWorth] does.
 */
fun Snapshot.worth(day: LocalDate): Worth {
    val summary = netAssets()
    val byKind = LongArray(WorthKind.COUNT)
    val own = accounts.filter { it.includeInTotal && !it.archived }.sumOf { balanceInBase(it) }
    byKind[WorthKind.ACCOUNTS] = own
    byKind[WorthKind.PEOPLE] = summary.net - own
    var assets = summary.assets
    var debts = summary.debts
    val book = holdingBook()
    holdings.filter { it.includeInTotal && !it.archived }.forEach {
        val cents = book.value(it, day).valueBaseCents
        byKind[WorthKind.ofHolding(it.kind)] += cents
        if (cents < 0) debts += cents else assets += cents
    }
    return Worth(byKind.toList(), assets, debts)
}

/** Net worth at the end of an accounting [month], or for the month holding today, as it is now; [kinds] by [WorthKind]. */
data class NetPoint(val month: YearMonth, val cents: Long, val kinds: List<Long> = emptyList())

/**
 * Net worth month by month, as Accounts' figure counts it ([worth]): the end of each accounting
 * month from the first with a bill, correction, deposit, lot or value, at most [months] of them up to
 * [through], by default the one holding [today]. Reports passes the last month of the period it
 * shows. The month holding today, when it is in, is today's figure, and no month after it is drawn.
 * Each earlier point is what the balances read with only what was dated in or before that month (the
 * opening balances, the latest correction by then and what came after it) and each holding at that
 * month's end, at its prices and values then. The same accounts and holdings count in every month
 * (those in the total and not archived, as now), at the rates [rateOn] gives, since accounts keep no
 * opening date.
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
        lots.minOfOrNull { it.epochDay }?.let(LocalDate::ofEpochDay),
        valuations.minOfOrNull { it.epochDay }?.let(LocalDate::ofEpochDay),
    )
    val first = firstDates.minOrNull()?.let(rules::monthOf) ?: return emptyList()
    val start = maxOf(first, through.minusMonths(months - 1L))
    val last = minOf(through, current)
    if (start > last) return emptyList()
    val points = ArrayList<NetPoint>()
    var month = start
    while (month <= last) {
        val worth = if (month == current) {
            worth(today)
        } else {
            val end = rules.monthRange(month).endInclusive
            copy(
                bills = bills.filter { it.date <= end },
                adjustments = adjustments.filter { it.date <= end },
                deposits = deposits.filter { Instant.ofEpochMilli(it.atMillis).atZone(zone).toLocalDate() <= end },
            ).worth(end)
        }
        points += NetPoint(month, worth.net, worth.byKind)
        month = month.plusMonths(1)
    }
    return points
}
