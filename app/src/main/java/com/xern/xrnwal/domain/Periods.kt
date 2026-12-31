package com.xern.xrnwal.domain

import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.time.temporal.IsoFields
import java.time.temporal.TemporalAdjusters
import java.util.Locale

enum class WeekendRule(val label: String) {
    NO_CHANGE("No change"),
    EARLIER("Forward"),
    LATER("Backward"),
}

enum class Belonging(val label: String) {
    START_MONTH("Start date this month"),
    END_MONTH("Start date next month"),
}

/** The settings that decide where a "month" starts. */
data class PeriodRules(
    val startDay: Int = 1,
    val weekend: WeekendRule = WeekendRule.NO_CHANGE,
    val belonging: Belonging = Belonging.START_MONTH,
    val firstDayOfWeek: DayOfWeek = DayOfWeek.MONDAY,
    /** The month a financial year starts in, 1 to 12; anything else reads as July. */
    val fyStartMonth: Int = 7,
) {
    private fun anchor(month: YearMonth): LocalDate {
        val date = month.atDay(minOf(startDay, month.lengthOfMonth()))
        return when (weekend) {
            WeekendRule.NO_CHANGE -> date
            WeekendRule.EARLIER -> date.with(TemporalAdjusters.previousOrSame(DayOfWeek.FRIDAY))
                .takeIf { date.dayOfWeek in WEEKEND } ?: date
            WeekendRule.LATER -> date.with(TemporalAdjusters.nextOrSame(DayOfWeek.MONDAY))
                .takeIf { date.dayOfWeek in WEEKEND } ?: date
        }
    }

    /** The first and last day of the accounting month labelled [month]. */
    fun monthRange(month: YearMonth): DateRange {
        val first = if (belonging == Belonging.START_MONTH) month else month.minusMonths(1)
        return DateRange(anchor(first), anchor(first.plusMonths(1)).minusDays(1))
    }

    /**
     * The accounting month that contains [date]. Months start in order and each ends where the next
     * begins, so there is always exactly one. It walks to it, because a weekend can move a start into
     * the calendar month before or after, putting a date up to two months from its own.
     */
    fun monthOf(date: LocalDate): YearMonth {
        var first = YearMonth.from(date)
        while (anchor(first) > date) first = first.minusMonths(1)
        while (anchor(first.plusMonths(1)) <= date) first = first.plusMonths(1)
        return if (belonging == Belonging.START_MONTH) first else first.plusMonths(1)
    }

    fun weekRange(date: LocalDate): DateRange {
        val start = date.with(TemporalAdjusters.previousOrSame(firstDayOfWeek))
        return DateRange(start, start.plusDays(6))
    }

    // Financial years, as web/lib/periods.js fyStartMonth, fyOf, fyRange and fyLabel place them. They go
    // by the calendar: Start of Month doesn't move them.

    /** [fyStartMonth] when it names a month, else July. */
    val fyFirst: Int get() = fyStartMonth.takeIf { it in 1..12 } ?: 7

    /** The financial year holding [date], named by the year it starts in. */
    fun fyOf(date: LocalDate): Int = if (date.monthValue >= fyFirst) date.year else date.year - 1

    /** The 1st of the starting month in [year] to the day before the same date a year on. */
    fun fyRange(year: Int): DateRange {
        val start = LocalDate.of(year, fyFirst, 1)
        return DateRange(start, start.plusYears(1).minusDays(1))
    }

    /** "FY 2026–27", or "FY 2026" when the year starts in January. */
    fun fyLabel(year: Int): String =
        if (fyFirst == 1) "FY $year" else "FY $year–${((year + 1) % 100).toString().padStart(2, '0')}"

    /** The twelve calendar months of financial year [year], in order. */
    fun fyMonths(year: Int): List<YearMonth> = List(12) { YearMonth.of(year, fyFirst).plusMonths(it.toLong()) }

    private companion object {
        val WEEKEND = setOf(DayOfWeek.SATURDAY, DayOfWeek.SUNDAY)
    }
}

data class DateRange(val start: LocalDate, val endInclusive: LocalDate) {
    operator fun contains(date: LocalDate) = date >= start && date <= endInclusive

    /** Calendar days, so a month with a daylight-saving change is still its full length. */
    val days: Long get() = ChronoUnit.DAYS.between(start, endInclusive) + 1
}

sealed interface Period {
    fun range(rules: PeriodRules): DateRange
    fun label(rules: PeriodRules, today: LocalDate): String

    /** The same kind of period, [steps] away. A custom range moves by its own length. */
    fun shifted(steps: Int): Period

    /**
     * This period once the day has gone from [before] to [today]: one that held the day goes with it, as
     * December gives way to January. One picked away from the day stays, and so does a custom range.
     */
    fun following(before: LocalDate, today: LocalDate, rules: PeriodRules): Period {
        val held = range(rules)
        if (before !in held || today in held) return this
        return when (this) {
            is Week -> Week(today)
            is Month -> Month(rules.monthOf(today))
            is Year -> Year(rules.monthOf(today).year)
            is FinancialYear -> FinancialYear.holding(today, rules)
            is Custom -> this
        }
    }

    data class Week(val anyDay: LocalDate) : Period {
        override fun range(rules: PeriodRules) = rules.weekRange(anyDay)
        /** Counted from the week's fourth day, so a week starting on Sunday keeps its usual number. */
        fun number(rules: PeriodRules): Int = middle(rules).get(IsoFields.WEEK_OF_WEEK_BASED_YEAR)

        override fun label(rules: PeriodRules, today: LocalDate): String {
            val year = middle(rules).get(IsoFields.WEEK_BASED_YEAR)
            return if (year == today.year) "Week ${number(rules)}" else "Week ${number(rules)} $year"
        }

        private fun middle(rules: PeriodRules) = range(rules).start.plusDays(3)

        override fun shifted(steps: Int) = Week(anyDay.plusWeeks(steps.toLong()))
    }

    data class Month(val month: YearMonth) : Period {
        override fun range(rules: PeriodRules) = rules.monthRange(month)
        override fun label(rules: PeriodRules, today: LocalDate): String {
            val name = month.format(DateTimeFormatter.ofPattern("MMM", Locale.ENGLISH))
            return if (month.year == today.year) name else "$name ${month.year}"
        }

        override fun shifted(steps: Int) = Month(month.plusMonths(steps.toLong()))
    }

    /** Twelve accounting months, January's to December's, as Start of Month places them. */
    data class Year(val year: Int) : Period {
        override fun range(rules: PeriodRules) =
            DateRange(rules.monthRange(YearMonth.of(year, 1)).start, rules.monthRange(YearMonth.of(year, 12)).endInclusive)
        override fun label(rules: PeriodRules, today: LocalDate) = year.toString()

        override fun shifted(steps: Int) = Year(year + steps)
    }

    /** A financial year: twelve calendar months from the month in [PeriodRules.fyStartMonth]. */
    data class FinancialYear(val year: Int) : Period {
        override fun range(rules: PeriodRules) = rules.fyRange(year)
        override fun label(rules: PeriodRules, today: LocalDate) = rules.fyLabel(year)

        override fun shifted(steps: Int) = FinancialYear(year + steps)

        companion object {
            /** The financial year holding [date]. */
            fun holding(date: LocalDate, rules: PeriodRules) = FinancialYear(rules.fyOf(date))
        }
    }

    data class Custom(val start: LocalDate, val end: LocalDate) : Period {
        override fun range(rules: PeriodRules) = DateRange(start, end)
        override fun label(rules: PeriodRules, today: LocalDate) = Dates.span(start, end, today)

        override fun shifted(steps: Int): Period {
            val days = (ChronoUnit.DAYS.between(start, end) + 1) * steps
            return Custom(start.plusDays(days), end.plusDays(days))
        }
    }
}

/**
 * A period still going against one of the same kind before it: the same days of it, never a few days
 * against a whole one. web/lib/periods.js has the same two, held to docs/cases/same-days.json with these.
 */
object SameDays {
    /** Whether [period] is held to the date a year before, not to as many days. */
    private fun byDate(period: Period) = period is Period.Year || period is Period.FinancialYear

    /**
     * The days of [other] that [period] is set against on [today]: as many as it has had, today counted;
     * for a year, up to the same date a year before, as a leap year has a day more; all of [other] once
     * [period] has ended or has had as many. [period] has begun by [today].
     */
    fun part(period: Period, other: Period, today: LocalDate, rules: PeriodRules): DateRange {
        val range = period.range(rules)
        val whole = other.range(rules)
        if (today > range.endInclusive) return whole
        val end = if (byDate(period)) maxOf(today.minusYears(1), whole.start) else whole.start.plusDays(ChronoUnit.DAYS.between(range.start, today))
        return DateRange(whole.start, minOf(whole.endInclusive, end))
    }

    /**
     * What [part] of [other], called [name], is called: that name when it is the whole, else its days,
     * "1–15 Feb", "15 Nov – 4 Dec" or "2026 to 15 Mar"; [withYear] adds the year to days.
     */
    fun label(other: Period, name: String, part: DateRange, rules: PeriodRules, withYear: Boolean = false): String {
        val (start, end) = part
        if (end >= other.range(rules).endInclusive) return name
        fun day(date: LocalDate) = "${date.dayOfMonth} ${date.month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH)}"
        val to = if (withYear) "${day(end)} ${end.year}" else day(end)
        return when {
            start == end -> if (byDate(other)) "${day(end)} ${end.year}" else to
            byDate(other) -> "$name to ${day(end)}"
            YearMonth.from(start) == YearMonth.from(end) -> "${start.dayOfMonth}–$to"
            else -> "${day(start)} – $to"
        }
    }
}

object Dates {
    private val dayHeader = DateTimeFormatter.ofPattern("MMM d EEE", Locale.ENGLISH)
    private val shortDate = DateTimeFormatter.ofPattern("MMM d", Locale.ENGLISH)
    private val time12 = DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH)
    private val time24 = DateTimeFormatter.ofPattern("HH:mm", Locale.ENGLISH)

    /** Whether times read 16:00 and 09:00 rather than 4:00 PM and 9:00 AM: the phone's own setting, read as the app starts and resumes. */
    @Volatile var use24Hour: Boolean = false

    private val time: DateTimeFormatter get() = if (use24Hour) time24 else time12
    private val iso = DateTimeFormatter.ISO_LOCAL_DATE

    fun dayHeader(date: LocalDate): String = date.format(dayHeader)
    fun short(date: LocalDate): String = date.format(shortDate)

    /**
     * "Nov 2 - 8", or "Oct 26 - Nov 1" across two months, with the year when it isn't this year's. A range of
     * a year or more names both years, as "Jan 5, 2025 - Jan 10, 2026": with only the end's, it read as days.
     */
    fun span(start: LocalDate, end: LocalDate, today: LocalDate): String {
        if (!start.plusYears(1).isAfter(end)) return "${short(start)}, ${start.year} - ${short(end)}, ${end.year}"
        val last = if (YearMonth.from(start) == YearMonth.from(end)) end.dayOfMonth.toString() else short(end)
        val year = if (start.year == today.year && end.year == today.year) "" else ", ${end.year}"
        return "${short(start)} - $last$year"
    }

    fun iso(date: LocalDate): String = date.format(iso)
    fun time(value: java.time.LocalDateTime): String = value.format(time)
    fun time(value: java.time.LocalTime): String = value.format(time)
    fun full(value: java.time.LocalDateTime): String = "${short(value.toLocalDate())} ${time(value)}"
}
