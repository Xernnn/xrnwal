package com.xern.xrnwal.data

import com.xern.xrnwal.domain.DateRange
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.domain.SameDays
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth

/** The figures behind the Reports charts that look past one period's totals. */
object Insights {
    /** The total so far at each step of [amounts]. */
    fun running(amounts: List<Long>): List<Long> {
        var sum = 0L
        return amounts.map { sum += it; sum }
    }

    /**
     * How many of [period]'s steps (days, or a year's months) have begun by [today]: all of them for a
     * period that's over, none for one still to come.
     */
    fun elapsed(period: Period, range: DateRange, today: LocalDate, steps: Int, rules: PeriodRules = PeriodRules()): Int = when {
        today < range.start -> 0
        today > range.endInclusive -> steps
        else -> Stats.averageUnits(period, range, today, rules).toInt().coerceIn(0, steps)
    }

    /** What a step of the pace is set against: its total, the step of its own line that is at, and its name. */
    data class Against(val cents: Long, val step: Int, val label: String)

    /** The totals so far at each step begun of a period and at every step of the one before it, of [steps], and what each step begun is set against. */
    data class Pace(val now: List<Long>, val then: List<Long>, val steps: Int, val against: List<Against>)

    /**
     * The spending pace: expenses added up step by step through [period] and the period before it, those up
     * to [today], each step set against the same days of the period before ([SameDays]). Null when nothing
     * of the period has begun or neither spent anything. web/lib/insights.js' pace is the same.
     */
    fun pace(bills: List<Bill>, period: Period, today: LocalDate, rules: PeriodRules, by: Allocations): Pace? {
        val range = period.range(rules)
        val before = period.shifted(-1)
        // With Include future on, bills dated ahead are among [bills]: a year's running month would count them.
        val past = bills.filter { it.date <= today }
        val now = running(Stats.trend(past, period, range, BillType.EXPENSE, rules, by).map { it.cents })
        val points = Stats.trend(past, before, before.range(rules), BillType.EXPENSE, rules, by)
        val then = running(points.map { it.cents })
        val done = elapsed(period, range, today, now.size, rules)
        if (done == 0 || (now.lastOrNull() ?: 0L) + (then.lastOrNull() ?: 0L) == 0L) return null
        val monthly = period is Period.Year || period is Period.FinancialYear
        val name = before.label(rules, today)
        val against = List(done) { at ->
            val last = at == done - 1
            // A year's earlier months are over, so each is set against the whole of that month.
            val part = if (monthly && !last) DateRange(points.first().date, points[at + 1].date.minusDays(1))
            else SameDays.part(period, before, if (last) today else range.start.plusDays(at.toLong()), rules)
            val step = if (monthly) at else part.days.toInt() - 1
            val cents = if (monthly && last) past.inRange(part).totals(by).expense else then[step]
            Against(cents, step, SameDays.label(before, name, part, rules))
        }
        return Pace(now.take(done), then, now.size, against)
    }

    /** The twelve accounting months a period's month charts cover: a year's own, else those up to the period's last month. */
    fun window(period: Period, range: DateRange, rules: PeriodRules): List<YearMonth> {
        val last = when (period) {
            is Period.Year -> YearMonth.of(period.year, 12)
            // A financial year's own twelve, ending at its last month.
            is Period.FinancialYear -> rules.fyMonths(period.year).last()
            else -> rules.monthOf(range.endInclusive)
        }
        return (11 downTo 0).map { last.minusMonths(it.toLong()) }
    }

    data class Flow(val month: YearMonth, val income: Long, val expense: Long) {
        val net: Long get() = income - expense
    }

    /** Income and expenses in each of [months], counted as accounting months, your own part of each ([by]). */
    fun flows(bills: List<Bill>, months: List<YearMonth>, rules: PeriodRules, by: Allocations): List<Flow> = months.map { month ->
        val totals = bills.inRange(rules.monthRange(month)).totals(by)
        Flow(month, totals.income, totals.expense)
    }

    /** One band of the stacked month bars: a top-level category, or everything else when [category] is null. */
    data class Slice(val category: Category?, val perMonth: List<Long>) {
        val total: Long get() = perMonth.sum()
    }

    /**
     * Expenses in each of [months], split into the [top] categories over all of them, largest first,
     * and one slice of the rest, uncategorised bills included. Subcategories count towards their parent, as Reports' ranking folds them.
     * Your own part of each bill counts, each part of a split bill in its own category.
     */
    fun mix(snapshot: Snapshot, bills: List<Bill>, months: List<YearMonth>, rules: PeriodRules, top: Int = 5): List<Slice> {
        val ranges = months.map { rules.monthRange(it) }
        val byCategory = HashMap<Long?, LongArray>()
        bills.forEach { bill ->
            if (bill.type != BillType.EXPENSE) return@forEach
            val index = ranges.indexOfFirst { bill.date in it }
            if (index < 0) return@forEach
            for ((key, cents) in snapshot.allocations.byKey(bill) { snapshot.topCategory(it)?.id }) {
                byCategory.getOrPut(key) { LongArray(months.size) }[index] += cents
            }
        }
        // Bills with no category go with the rest, so there is only ever one slice without a name.
        val ranked = byCategory.entries.filter { snapshot.categoryById[it.key] != null }.sortedByDescending { it.value.sum() }
        val kept = ranked.take(top).map { Slice(snapshot.categoryById[it.key], it.value.toList()) }
        val rest = ranked.drop(top) + byCategory.entries.filter { snapshot.categoryById[it.key] == null }
        if (rest.isEmpty()) return kept
        val other = LongArray(months.size)
        rest.forEach { entry -> entry.value.forEachIndexed { i, cents -> other[i] += cents } }
        return kept + Slice(null, other.toList())
    }

    /** What was spent (or earned, with [type]) on each day of [range] that had any, your own part of each ([by]). */
    fun daily(bills: List<Bill>, range: DateRange, type: Int = BillType.EXPENSE, by: Allocations): Map<LocalDate, Long> =
        bills.filter { it.type == type && it.date in range }.groupBy { it.date }.mapValues { (_, day) -> day.sumOf { by.ownBase(it) } }

    /**
     * Where the shades of the day chart change: above each figure a day is a shade darker. Taken from
     * the days with any spending, at 40, 70 and 90 in a hundred, so a single rent day doesn't leave
     * every other day the palest shade.
     */
    fun shadeCuts(values: Collection<Long>): List<Long> {
        val spent = values.filter { it > 0 }.sorted()
        if (spent.isEmpty()) return emptyList()
        return listOf(0.4, 0.7, 0.9).map { spent[((spent.size - 1) * it).toInt()] }
    }

    /** 0 for nothing, else 1 to 4. */
    fun shade(value: Long, cuts: List<Long>): Int = if (value <= 0) 0 else 1 + cuts.count { value > it }

    /**
     * The average spent on each weekday over the days of [range] up to [today]: a weekday's total
     * divided by how many times it has come round, days with nothing spent included. Bills a recurring
     * rule recorded are left out: rent falls on a date, not a weekday, and one would make whichever
     * weekday the 1st was look like the dearest.
     */
    fun weekdayAverages(bills: List<Bill>, range: DateRange, today: LocalDate, type: Int = BillType.EXPENSE, by: Allocations): Map<DayOfWeek, Long> {
        val end = minOf(range.endInclusive, maxOf(today, range.start))
        val days = generateSequence(range.start) { it.plusDays(1) }.takeWhile { it <= end }.toList()
        val totals = daily(bills.filter { it.recurringId == null }, DateRange(range.start, end), type, by)
        return DayOfWeek.entries.associateWith { weekday ->
            val matching = days.filter { it.dayOfWeek == weekday }
            if (matching.isEmpty()) 0L else Math.round(matching.sumOf { totals[it] ?: 0L }.toDouble() / matching.size)
        }
    }
}
