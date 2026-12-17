package com.xern.xrnwal.data

import com.xern.xrnwal.domain.Money
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.temporal.ChronoUnit

/** A bill a recurring rule will record [at], for Home's Upcoming. */
data class UpcomingBill(val rule: Recurring, val at: LocalDateTime) {
    /** Its amount in the base currency at today's rate, as the bill will be valued when recorded. */
    fun baseCents(s: Snapshot): Long = Money.convert(rule.amountCents, s.rate(rule.currency))
}

/** The rules' bills of the next [days] days, and what they come to in the base currency. */
data class Upcoming(val bills: List<UpcomingBill>, val expenseCents: Long, val incomeCents: Long)

/**
 * The bills recurring rules will record after [now] up to the end of the [days]th day from it, soonest
 * first, in [ledgerId] (or every ledger), with their totals. A rule that would record nothing, its
 * ledger gone or archived or an account gone ([dueSteps]), shows nothing; nor does a step already due but not yet
 * recorded, which the next start records.
 */
fun Snapshot.upcoming(now: LocalDateTime, ledgerId: Long, days: Long = 7): Upcoming {
    val last = now.toLocalDate().plusDays(days)
    val ledgers = ledgersInUse.mapTo(HashSet()) { it.id }
    val accounts = accountById.keys
    val found = recurring.asSequence()
        .filter { ledgerId == ALL_LEDGERS || it.ledgerId == ledgerId }
        .filter { it.ledgerId in ledgers && !it.accountGone(accounts) && it.problem() == null }
        .flatMap { rule ->
            generateSequence(rule.generated) { it + 1 }
                .takeWhile { rule.times == 0 || it < rule.times }
                .map { rule.rule.occurrence(rule.start, it).atTime(rule.minuteOfDay / 60, rule.minuteOfDay % 60) }
                .takeWhile { !it.toLocalDate().isAfter(last) }
                // A daily rule a year behind has hundreds of steps due; none of them is upcoming.
                .take(MAX_STEPS)
                .filter { it.isAfter(now) }
                .map { UpcomingBill(rule, it) }
        }
        .sortedWith(compareBy<UpcomingBill> { it.at }.thenBy { it.rule.id })
        .toList()
    return Upcoming(
        found,
        found.filter { it.rule.type == BillType.EXPENSE }.sumOf { it.baseCents(this) },
        found.filter { it.rule.type == BillType.INCOME }.sumOf { it.baseCents(this) },
    )
}

private const val MAX_STEPS = 2_000

/** The soonest expense to come, for "Rent in 3 days" on Home's budget card, or null for none. */
val Upcoming.nextExpense: UpcomingBill? get() = bills.firstOrNull { it.rule.type == BillType.EXPENSE }

/** What the budget card names an upcoming bill by: its note, as "Rent", else its category. */
fun UpcomingBill.name(s: Snapshot): String = rule.note.trim().ifEmpty { s.categoryLabel(rule.categoryId) }

/** "today", "tomorrow" or "in 3 days", counted in calendar days from [today]. */
fun UpcomingBill.whenFrom(today: LocalDate): String = when (val days = ChronoUnit.DAYS.between(today, at.toLocalDate())) {
    0L -> "today"
    1L -> "tomorrow"
    else -> "in $days days"
}
