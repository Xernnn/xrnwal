package com.xern.xrnwal.work

import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Stats
import com.xern.xrnwal.data.inRange
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.domain.DateRange
import com.xern.xrnwal.domain.Period
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit

/**
 * This month's spending against what it may spend: the overall budget when one is set and budgets are
 * on, with what rollover carried in, else the month's income. [limit] is 0 when there is neither. A
 * budget after a carried overspend can be nothing or less, and still a limit ([limited]).
 */
data class Pace(
    val spent: Long,
    val limit: Long,
    val fromBudget: Boolean,
    val day: Int,
    val days: Int,
    val spentToday: Long,
) {
    /** Days from today to the month's end, today included. */
    val daysLeft: Int get() = (days - day + 1).coerceAtLeast(1)

    /** Whether there is a limit to spend against: a budget, even one an overspend carried to nothing, or income. */
    val limited: Boolean get() = limit > 0 || fromBudget

    /** Share of the limit spent, which may pass 1. A budget of nothing or less is all spent. */
    val share: Float get() = when {
        limit > 0 -> spent.toFloat() / limit
        fromBudget && (spent > 0 || limit < 0) -> OVER
        else -> 0f
    }

    /** Share of the month's days gone, today included. */
    val elapsed: Float get() = if (days <= 0) 0f else day.toFloat() / days

    /** Spending faster than the days pass. */
    val ahead: Boolean get() = limited && share > elapsed

    val left: Long get() = limit - spent

    /** What each day from today on may spend and still stay within the limit. */
    val perDay: Long get() = left.coerceAtLeast(0) / daysLeft

    /** What today may spend: what the limit had left this morning, shared over the days still to come. */
    val allowanceToday: Long get() = (limit - (spent - spentToday)).coerceAtLeast(0) / daysLeft

    private companion object {
        /** Twice the limit: the Month widget's red line across the whole bar. */
        const val OVER = 2f
    }
}

/** A formatted amount split so the whole number can be set larger than its symbol and decimals. */
data class MoneyParts(val lead: String, val whole: String, val fraction: String) {
    companion object {
        /** "-$1.234,5" with a decimal comma is "-$", "1.234" and ",5". Text with no digits stays whole. */
        fun of(text: String, decimalChar: Char): MoneyParts {
            val first = text.indexOfFirst { it.isDigit() }
            if (first < 0) return MoneyParts("", text, "")
            val mark = text.lastIndexOf(decimalChar).takeIf { it > first } ?: text.length
            return MoneyParts(text.substring(0, first), text.substring(first, mark), text.substring(mark))
        }
    }
}

/**
 * What the widgets draw beyond [WidgetFigures]: today, the accounting month it falls in, and that
 * month's pace.
 */
data class WidgetSeries(
    val today: LocalDate,
    val month: YearMonth,
    val pace: Pace,
) {
    companion object {
        fun of(s: Snapshot, settings: Settings, today: LocalDate): WidgetSeries {
            val rules = settings.periodRules
            val month = rules.monthOf(today)
            val range = Period.Month(month).range(rules)
            // The default ledger, as Home opens (docs/default-ledger.md).
            val ledgerBills = s.inLedger(s.defaultLedger)
            val counted = if (settings.includeFuture) ledgerBills else ledgerBills.filter { it.date <= today }
            return WidgetSeries(
                today = today,
                month = month,
                pace = pace(s, settings, counted, range, today),
            )
        }

        /** The month's pace, counted as the Home page's budget card counts it when there is a budget. */
        fun pace(s: Snapshot, settings: Settings, counted: List<Bill>, range: DateRange, today: LocalDate): Pace {
            val day = (ChronoUnit.DAYS.between(range.start, today) + 1).toInt().coerceIn(1, range.days.toInt())
            val status = Stats.overall(s, settings, settings.periodRules.monthOf(today), today)
            if (status != null) {
                val spentToday = s.billsInUse.filter { it.type == BillType.EXPENSE && it.inBudget && it.date == today }.sumOf { s.allocations.ownBase(it) }
                return Pace(status.spentCents, status.budgetCents, true, day, range.days.toInt(), spentToday)
            }
            val month = counted.inRange(range).totals(s.allocations)
            val spentToday = counted.filter { it.date == today }.totals(s.allocations).expense
            return Pace(month.expense, month.income, false, day, range.days.toInt(), spentToday)
        }
    }
}
