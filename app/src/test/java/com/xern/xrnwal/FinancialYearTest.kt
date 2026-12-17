package com.xern.xrnwal

import com.xern.xrnwal.data.Allocations
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Insights
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Stats
import com.xern.xrnwal.domain.DateRange
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.ui.BillQuery
import com.xern.xrnwal.ui.financialYearChoices
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

/** Financial years, as web/test/analysis.test.mjs checks the page's (docs/next.md part 4). */
class FinancialYearTest {
    private fun day(text: String) = LocalDate.parse(text)

    @Test
    fun aFinancialYearRunsFromItsMonthToTheDayBeforeTheSameDateAYearOn() {
        val july = PeriodRules()
        assertEquals(7, july.fyStartMonth)
        assertEquals(4, PeriodRules(fyStartMonth = 4).fyFirst)
        for (bad in listOf(0, 13, -1)) assertEquals(7, PeriodRules(fyStartMonth = bad).fyFirst)
        assertEquals(DateRange(day("2026-07-01"), day("2027-06-30")), july.fyRange(2026))
        assertEquals("FY 2026–27", july.fyLabel(2026))
        assertEquals("FY 2099–00", july.fyLabel(2099))
        assertEquals(2025, july.fyOf(day("2026-06-30")))
        assertEquals(2026, july.fyOf(day("2026-07-01")))
        assertEquals(Period.FinancialYear(2026), Period.FinancialYear.holding(day("2027-02-03"), july))

        val fy = Period.FinancialYear(2026)
        assertEquals(july.fyRange(2026), fy.range(july))
        assertEquals("FY 2026–27", fy.label(july, day("2026-12-17")))
        assertEquals(Period.FinancialYear(2024), fy.shifted(-2))

        val april = PeriodRules(fyStartMonth = 4)
        assertEquals(DateRange(day("2026-04-01"), day("2027-03-31")), april.fyRange(2026))
        assertEquals(2025, april.fyOf(day("2026-03-31")))

        val january = PeriodRules(fyStartMonth = 1)
        assertEquals("FY 2026", january.fyLabel(2026))
        assertEquals(DateRange(day("2026-01-01"), day("2026-12-31")), january.fyRange(2026))

        // Start of Month doesn't move it.
        assertEquals(DateRange(day("2026-07-01"), day("2027-06-30")), PeriodRules(startDay = 25).fyRange(2026))
        // Settings pass theirs on, and a wallet without one starts in July.
        assertEquals(4, Settings(fyStartMonth = 4).periodRules.fyStartMonth)
        assertEquals(7, Settings().periodRules.fyStartMonth)
    }

    @Test
    fun everyDayLiesInTheFinancialYearHoldingItAndTheYearsMeet() {
        for (first in listOf(1, 4, 7, 10)) {
            val rules = PeriodRules(fyStartMonth = first)
            var at = day("2024-01-01")
            while (at <= day("2027-12-31")) {
                assertTrue("$first $at", at in rules.fyRange(rules.fyOf(at)))
                at = at.plusDays(3)
            }
            assertEquals(rules.fyRange(2025).endInclusive.plusDays(1), rules.fyRange(2026).start)
        }
    }

    private val zone = ZoneId.systemDefault()

    private fun bill(id: Long, date: String, cents: Long, type: Int = BillType.EXPENSE): Bill {
        val at = day(date).atTime(12, 0).atZone(zone).toInstant().toEpochMilli()
        return Bill(id = id, ledgerId = 1, type = type, amountCents = cents, currency = "AUD", atMillis = at)
    }

    @Test
    fun reportsCountAFinancialYearByItsCalendarMonths() {
        // Start of Month on the 25th, which moves accounting months but not the financial year's.
        val rules = PeriodRules(startDay = 25)
        val fy = Period.FinancialYear(2026)
        val range = fy.range(rules)
        val bills = listOf(
            bill(1, "2026-06-30", 999), // the year before
            bill(2, "2026-07-01", 100),
            bill(3, "2026-07-28", 200), // the 25th starts August's accounting month, but this is July
            bill(4, "2027-06-30", 400),
            bill(5, "2027-07-01", 999), // the year after
            bill(6, "2026-08-02", 50, BillType.INCOME),
        )
        val points = Stats.trend(bills, fy, range, BillType.EXPENSE, rules, Allocations.NONE)
        assertEquals(12, points.size)
        assertEquals("Jul", points.first().label)
        assertEquals("Jun", points.last().label)
        assertEquals(300L, points.first().cents)
        assertEquals(400L, points.last().cents)
        assertEquals(day("2026-07-01"), points.first().date)
        assertEquals(day("2027-06-01"), points.last().date)
        assertEquals(700L, points.sumOf { it.cents })
        // Only your own part of a shared bill, as a calendar year's trend counts it.
        val shared = Allocations(emptyList(), listOf(BillShare(billId = 4, accountId = 90, amountCents = 150)), setOf(90L))
        assertEquals(250L, Stats.trend(bills, fy, range, BillType.EXPENSE, rules, shared).last().cents)

        // Months begun by today while it holds it, else all twelve.
        assertEquals(6, Stats.averageUnits(fy, range, day("2026-12-17"), rules))
        assertEquals(1, Stats.averageUnits(fy, range, day("2026-07-01"), rules))
        assertEquals(12, Stats.averageUnits(fy, range, day("2027-08-01"), rules))
        assertEquals(6, Insights.elapsed(fy, range, day("2026-12-17"), points.size, rules))

        // The month charts end at its last month.
        val window = Insights.window(fy, range, rules)
        assertEquals(YearMonth.of(2026, 7), window.first())
        assertEquals(YearMonth.of(2027, 6), window.last())
        assertEquals(YearMonth.of(2024, 4), Insights.window(Period.FinancialYear(2024), PeriodRules(fyStartMonth = 4).fyRange(2024), PeriodRules(fyStartMonth = 4)).first())
    }

    @Test
    fun filtersOfferRecentFinancialYearsAndKnowWhenTheirDatesAreOne() {
        val rules = PeriodRules()
        assertEquals(listOf(2027, 2026, 2025, 2024, 2023, 2022, 2021), financialYearChoices(day("2026-12-17"), rules))
        val query = BillQuery(text = "rent").inFinancialYear(2025, rules)
        assertEquals(day("2025-07-01"), query.start)
        assertEquals(day("2026-06-30"), query.end)
        assertEquals("rent", query.text)
        assertEquals(2025, query.financialYear(rules))
        assertEquals(null, query.copy(end = day("2026-06-29")).financialYear(rules))
        assertEquals(null, BillQuery().financialYear(rules))
        // The same dates are no financial year once the year starts in April.
        assertEquals(null, query.financialYear(PeriodRules(fyStartMonth = 4)))
    }
}
