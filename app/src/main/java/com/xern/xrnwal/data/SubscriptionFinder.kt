package com.xern.xrnwal.data

import com.xern.xrnwal.domain.RepeatKind
import java.text.Normalizer
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs

/**
 * Subscriptions found among the bills (docs/next.md part 5), by the rule of
 * docs/cases/subscriptions.json, which the laptop page (web/lib/subscriptions.js) runs against the same
 * cases: expenses with the same note (as a key), category and currency, each a week, a month or a year
 * after the one before give or take 3 days, at amounts within 10% of each other, at least three in a
 * row. Then what was decided about each ([Subscription]): Track, Not a subscription, and the recurring
 * rule "Make recurring" filled from it. What the tracked ones cost, Per month and Per year, goes by
 * docs/cases/subscription-totals.json, xrnhub's Review's own rule ([totals]). Pure.
 */
object SubscriptionFinder {
    /** Give or take this many days. */
    private const val SLACK = 3L

    /** One found: the run of bills it was found in, as of a day. */
    data class Found(
        val key: String,
        val name: String,
        val categoryId: Long?,
        val currency: String,
        val cadence: String,
        val billIds: List<Long>,
        val lastDay: LocalDate,
        val lastCents: Long,
        val previousCents: Long,
        /** The first bill at the newest price, when the price before it was lower, within the year. */
        val upSince: LocalDate?,
        val nextDue: LocalDate,
        val lastBase: Long,
        val monthlyBase: Long,
        val yearlyBase: Long,
        /** Two charges missed: it has stopped. */
        val ended: Boolean,
    )

    /** One the Subscriptions page shows, with what was decided: [status] null for nothing yet. */
    data class Shown(val found: Found, val status: Int?, val decisionId: Long?, val recurringId: Long?) {
        val key: String get() = found.key
    }

    data class Listing(val list: List<Shown>)

    /** What one tracked row costs: its newest bill's own part ([lastCents], null with none) and a year of it. */
    data class Cost(val id: Long, val lastCents: Long?, val yearCents: Long)

    /** What the tracked rows cost: each, a year of them all, and a month of that; [ended], the ids of those that have stopped. */
    data class Totals(val items: List<Cost>, val perYear: Long, val perMonth: Long, val ended: Set<Long> = emptySet())

    private val DIACRITICS = Regex("\\p{M}+")
    private val NOT_WORD = Regex("[^\\p{L}\\p{N}]+")

    /** "Netflix.com " as "netflix com": lower case, no accents, each run of other characters one space. */
    fun key(note: String?): String {
        val plain = (note ?: "").replace('đ', 'd').replace('Đ', 'd')
        return Normalizer.normalize(plain, Normalizer.Form.NFD)
            .replace(DIACRITICS, "")
            .lowercase(Locale.ROOT)
            .replace(NOT_WORD, " ")
            .trim(' ')
    }

    /** [day] [steps] of [cadence] on: plusWeeks, plusMonths (the same day, or the month's last) or plusYears. */
    fun stepOn(day: LocalDate, cadence: String, steps: Long = 1): LocalDate = when (cadence) {
        SubscriptionCadence.WEEKLY -> day.plusDays(7 * steps)
        SubscriptionCadence.MONTHLY -> day.plusMonths(steps)
        else -> day.plusMonths(12 * steps)
    }

    private fun daysBetween(from: LocalDate, to: LocalDate): Long = ChronoUnit.DAYS.between(from, to)

    /** The cadence [later] is one step of after [earlier], give or take 3 days, or null. */
    fun cadenceBetween(earlier: LocalDate, later: LocalDate): String? =
        SubscriptionCadence.ALL.firstOrNull { abs(daysBetween(stepOn(earlier, it), later)) <= SLACK }

    /** Whether two amounts are within 10% of each other: |a - b| × 10 ≤ the smaller. */
    fun close(a: Long, b: Long): Boolean = abs(a - b) * 10 <= minOf(a, b)

    /** What a year of it costs, in the base currency, from one charge of [base]. */
    fun yearly(base: Long, cadence: String): Long = when (cadence) {
        SubscriptionCadence.WEEKLY -> base * 52
        SubscriptionCadence.MONTHLY -> base * 12
        else -> base
    }

    /** A month's share of it: half up, as a year over twelve months. */
    fun monthly(base: Long, cadence: String): Long =
        if (cadence == SubscriptionCadence.MONTHLY) base else Math.round(yearly(base, cadence) / 12.0)

    /** Every subscription in [bills] as of [today], one per run, by key, then category (none first), then currency. */
    fun find(bills: List<Bill>, today: LocalDate): List<Found> {
        val groups = LinkedHashMap<Triple<String, Long?, String>, MutableList<Bill>>()
        bills.forEach { bill ->
            if (bill.type != BillType.EXPENSE || bill.amountCents <= 0) return@forEach
            val key = key(bill.note)
            if (key.isEmpty()) return@forEach
            groups.getOrPut(Triple(key, bill.categoryId, bill.currency)) { mutableListOf() } += bill
        }
        val found = groups.mapNotNull { (group, list) ->
            list.sortWith(compareBy({ it.date }, { it.id }))
            lastRun(list)?.let { (run, cadence) -> describe(group.first, run, cadence, today) }
        }
        return found.sortedWith(
            compareBy<Found> { it.key }
                .thenComparator { a, b -> lowerId(a.categoryId, b.categoryId) }
                .thenBy { it.currency },
        )
    }

    private fun lowerId(a: Long?, b: Long?): Int = when {
        a == b -> 0
        a == null -> -1
        b == null -> 1
        else -> a.compareTo(b)
    }

    private class Run(val bills: MutableList<Bill>, var cadence: String?)

    /** The last run of three or more in [list] (oldest first), with its cadence, or null. */
    private fun lastRun(list: List<Bill>): Pair<List<Bill>, String>? {
        var best: Pair<List<Bill>, String>? = null
        var run: Run? = null
        for (bill in list) {
            val current = run
            run = if (current == null) {
                Run(mutableListOf(bill), null)
            } else {
                val previous = current.bills.last()
                val cadence = cadenceBetween(previous.date, bill.date)
                val step = cadence != null && close(previous.amountCents, bill.amountCents)
                if (step && (current.cadence == null || current.cadence == cadence)) {
                    current.bills += bill
                    current.cadence = cadence
                    current
                } else if (step) {
                    Run(mutableListOf(previous, bill), cadence)
                } else {
                    Run(mutableListOf(bill), null)
                }
            }
            if (run.bills.size >= 3) best = run.bills.toList() to run.cadence!!
        }
        return best
    }

    private fun describe(key: String, run: List<Bill>, cadence: String, today: LocalDate): Found {
        val last = run.last()
        val previous = run[run.size - 2]
        // The first bill at the newest price, when the price before it was lower: the price went up then.
        var at = run.size - 1
        while (at > 0 && run[at - 1].amountCents == last.amountCents) at--
        val upSince = run[at].date.takeIf { at > 0 && run[at - 1].amountCents < last.amountCents && daysBetween(it, today) <= 365 }
        val nextDue = stepOn(last.date, cadence)
        // As docs/cases/allocation.json's ownBase: half away from zero.
        val lastBase = TaxPack.toBase(last.amountCents, last.rate)
        return Found(
            key = key,
            name = last.note.trim(),
            categoryId = last.categoryId,
            currency = last.currency,
            cadence = cadence,
            billIds = run.map { it.id },
            lastDay = last.date,
            lastCents = last.amountCents,
            previousCents = previous.amountCents,
            upSince = upSince,
            nextDue = nextDue,
            lastBase = lastBase,
            monthlyBase = monthly(lastBase, cadence),
            yearlyBase = yearly(lastBase, cadence),
            ended = daysBetween(stepOn(nextDue, cadence), today) > SLACK,
        )
    }

    /** The decision kept for [key]: its row with the lowest id, or null. */
    fun decisionOf(decisions: List<Subscription>, key: String): Subscription? =
        decisions.filter { it.key == key }.minByOrNull { it.id }

    /**
     * What the Subscriptions page lists of [found]: none marked Not a subscription, none that has
     * stopped unless tracked; by next due day, then key.
     */
    fun list(found: List<Found>, decisions: List<Subscription>): Listing {
        val shown = found.mapNotNull { f ->
            val decision = decisionOf(decisions, f.key)
            val status = decision?.status
            if (status == SubscriptionStatus.NOT_ONE || (f.ended && status != SubscriptionStatus.TRACKED)) return@mapNotNull null
            Shown(f, status, decision?.id, decision?.recurringId)
        }.sortedWith(compareBy({ it.found.nextDue }, { it.key }))
        return Listing(shown)
    }

    /** Python's casefold for what a note holds: trimmed, lower case, with ß as ss, ς as σ and ſ as s. */
    fun fold(text: String?): String =
        (text ?: "").trim().lowercase(Locale.ROOT).replace("ß", "ss").replace('ς', 'σ').replace('ſ', 's')

    /** A year of [cadence] as the hub reads it, in any case; 0 for one it doesn't name. */
    private fun perYearOf(cadence: String): Long = when (fold(cadence)) {
        "week", "weekly" -> 52
        "month", "monthly" -> 12
        "year", "yearly" -> 1
        else -> 0
    }

    /** Whether one last charged on [day], each [cadence], has stopped by [today]: two charges missed, give or take 3 days. */
    fun stoppedBy(day: LocalDate, cadence: String, today: LocalDate): Boolean =
        today > stepOn(stepOn(day, cadence), cadence).plusDays(SLACK)

    /** [cents] / 12 rounded half to even, as Python's round. */
    fun twelfth(cents: Long): Long {
        val low = Math.floorDiv(cents, 12L)
        val rest = Math.floorMod(cents, 12L)
        return if (rest > 6 || (rest == 6L && low % 2 != 0L)) low + 1 else low
    }

    /**
     * Per year and Per month of the tracked rows of [decisions] on [today]
     * (docs/cases/subscription-totals.json, the rule xrnhub's Review counts by): each row with status
     * Track on its own, at its newest bill's own part ([by]) times a year of its cadence. Its bills:
     * its recurring rule's when it has one, else those in its category (any, with none) whose note is
     * its name or key, case-folded; every ledger's expenses, ahead of today too. Found ones not decided
     * count not, nor one whose newest bill is two charges late: it has stopped ([Totals.ended]).
     */
    fun totals(decisions: List<Subscription>, bills: List<Bill>, by: Allocations, today: LocalDate): Totals {
        val expenses = bills.filter { it.type == BillType.EXPENSE }
        val ended = LinkedHashSet<Long>()
        val items = decisions.filter { it.status == SubscriptionStatus.TRACKED }.mapNotNull { sub ->
            val names = setOf(fold(sub.name), fold(sub.key)) - ""
            val rid = sub.recurringId
            var lastDay: LocalDate? = null
            var lastCents = 0L
            for (bill in expenses) {
                val mine = if (rid != null) bill.recurringId == rid else
                    (sub.categoryId == null || bill.categoryId == sub.categoryId) && fold(bill.note) in names
                if (!mine) continue
                val cents = by.ownBase(bill)
                if (lastDay == null || bill.date > lastDay || (bill.date == lastDay && cents > lastCents)) {
                    lastDay = bill.date
                    lastCents = cents
                }
            }
            val perYear = perYearOf(sub.cadence)
            val step = when (perYear) {
                52L -> SubscriptionCadence.WEEKLY
                12L -> SubscriptionCadence.MONTHLY
                else -> SubscriptionCadence.YEARLY
            }
            if (lastDay != null && perYear > 0 && stoppedBy(lastDay, step, today)) {
                ended += sub.id
                return@mapNotNull null
            }
            Cost(sub.id, if (lastDay != null) lastCents else null, if (lastDay != null) lastCents * perYear else 0)
        }
        val perYear = items.sumOf { it.yearCents }
        return Totals(items, perYear, twelfth(perYear), ended)
    }

    /** The notice for a tracked one charged more than the time before, within the last week: its key, or null. */
    fun raisedNotice(s: Shown, today: LocalDate): String? {
        val f = s.found
        val raised = s.status == SubscriptionStatus.TRACKED && f.lastCents > f.previousCents &&
            daysBetween(f.lastDay, today) <= 7 && f.lastDay <= today
        return if (raised) "up:${f.key}:${f.billIds.last()}" else null
    }

    /** The notice for a yearly one due in the next 7 days: its key, or null. */
    fun dueNotice(s: Shown, today: LocalDate): String? {
        val f = s.found
        val due = f.cadence == SubscriptionCadence.YEARLY && !f.ended && f.nextDue > today && daysBetween(today, f.nextDue) <= 7
        return if (due) "due:${f.key}:${f.nextDue}" else null
    }

    /**
     * The first charge after [today]: [Found.nextDue], or for one overdue the first step past today, so a
     * rule made from it never records a day gone by.
     */
    fun firstDueAfter(found: Found, today: LocalDate): LocalDate {
        var steps = 1L
        var due = found.nextDue
        while (due <= today) due = stepOn(found.lastDay, found.cadence, ++steps)
        return due
    }

    /**
     * The recurring bill "Make recurring" fills from [found]: its newest bill's ledger, account, time of
     * day and currency, its last amount and its name as the note, repeating forever on its cadence from
     * the first charge after [today]. A month's day is the newest bill's, so the 31st stays the month's last.
     */
    fun recurringFor(found: Found, newest: Bill, today: LocalDate): Recurring {
        val start = firstDueAfter(found, today)
        val (kind, value) = when (found.cadence) {
            SubscriptionCadence.WEEKLY -> RepeatKind.WEEKLY to start.dayOfWeek.value
            SubscriptionCadence.MONTHLY -> RepeatKind.MONTHLY to found.lastDay.dayOfMonth
            else -> RepeatKind.YEARLY to 1
        }
        val time = newest.dateTime
        return Recurring(
            ledgerId = newest.ledgerId,
            type = BillType.EXPENSE,
            categoryId = found.categoryId,
            accountId = newest.accountId,
            amountCents = found.lastCents,
            currency = found.currency,
            note = found.name,
            startEpochDay = start.toEpochDay(),
            repeatKind = kind.name,
            repeatValue = value,
            minuteOfDay = time.hour * 60 + time.minute,
            times = 0,
        )
    }

    /** Every notice for [listing] as of [today], in the page's order: raised, then due, for each. */
    fun notices(listing: Listing, today: LocalDate): List<String> =
        listing.list.flatMap { listOfNotNull(raisedNotice(it, today), dueNotice(it, today)) }
}
