package com.xern.xrnwal

import com.xern.xrnwal.data.Allocations
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Insights
import com.xern.xrnwal.data.Insights.Against
import com.xern.xrnwal.domain.DateRange
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.domain.SameDays
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

/**
 * A period still going is set against the same days of the one before it, by the cases the laptop page is
 * held to as well (docs/cases/same-days.json), and in the Spending pace as web/test/reports.test.mjs has it.
 */
class SameDaysTest {
    private fun day(text: String): LocalDate = LocalDate.parse(text)

    private fun bill(date: String, cents: Long) = Bill(
        ledgerId = 1, type = BillType.EXPENSE, categoryId = null, amountCents = cents, currency = "AUD",
        atMillis = day(date).atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(),
    )

    private fun period(o: JsonObject): Period = when {
        "month" in o -> Period.Month(YearMonth.parse(o["month"]!!.jsonPrimitive.content))
        "year" in o -> Period.Year(o["year"]!!.jsonPrimitive.int)
        else -> Period.FinancialYear(o["fy"]!!.jsonPrimitive.int)
    }

    @Test
    fun everySharedCaseGivesTheDaysAndTheirName() {
        val cases = Json.parseToJsonElement(File("../docs/cases/same-days.json").readText()).jsonObject["cases"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 11)
        for (case in cases) {
            val rules = PeriodRules(startDay = case["startDay"]?.jsonPrimitive?.int ?: 1)
            val today = day(case["today"]!!.jsonPrimitive.content)
            val period = period(case["period"]!!.jsonObject)
            for (against in case["against"]!!.jsonArray.map { it.jsonObject }) {
                val other = period(against["other"]!!.jsonObject)
                val part = SameDays.part(period, other, today, rules)
                assertEquals("$case", DateRange(day(against["from"]!!.jsonPrimitive.content), day(against["to"]!!.jsonPrimitive.content)), part)
                // A month of the same name is a year before, so its days say the year.
                val yearBefore = period is Period.Month && other is Period.Month && other.month.month == period.month.month
                val name = other.label(rules, today)
                assertEquals("$case", against["said"]!!.jsonPrimitive.contentOrNull ?: name, SameDays.label(other, name, part, rules, yearBefore))
            }
        }
    }

    private fun pace(bills: List<Bill>, period: Period, today: String) = Insights.pace(bills, period, day(today), PeriodRules(), Allocations.NONE)!!

    @Test
    fun aMonthThatHasEndedIsSetAgainstTheWholeOfTheOneBeforeOneStillGoingAgainstAsManyDays() {
        val bills = listOf(bill("2026-10-01", 1_000), bill("2026-10-31", 5_000), bill("2026-11-02", 3_000), bill("2026-12-01", 700), bill("2027-01-31", 40))
        val november = Period.Month(YearMonth.of(2026, 11))
        // On its last day November is still going: 30 days of October.
        assertEquals(Against(1_000, 29, "1–30 Oct"), pace(bills, november, "2026-11-30").against.last())
        val over = pace(bills, november, "2026-12-01")
        assertEquals(Against(6_000, 30, "Oct"), over.against.last())
        assertEquals(Against(1_000, 14, "1–15 Oct"), over.against[14])
        // New Year's Day against one day of December; and February's 28 days, all of them, against January.
        assertEquals(listOf(Against(700, 0, "1 Dec")), pace(bills, Period.Month(YearMonth.of(2027, 1)), "2027-01-01").against)
        assertEquals(Against(40, 30, "Jan"), pace(bills, Period.Month(YearMonth.of(2027, 2)), "2027-03-01").against.last())
    }

    @Test
    fun aYearsRunningMonthIsSetAgainstTheSameDaysAYearBeforeAndCountsNothingDatedAhead() {
        val bills = listOf(
            bill("2025-10-05", 2_000), bill("2025-11-10", 1_000), bill("2025-11-25", 90_000), bill("2025-12-01", 8_000),
            bill("2026-10-05", 2_500), bill("2026-11-02", 3_000),
            bill("2026-11-28", 7_000), // dated ahead, with Include future on
        )
        val year = pace(bills, Period.Year(2026), "2026-11-20")
        assertEquals("the 28th's bill is not in it yet", 5_500L, year.now.last())
        assertEquals(Against(3_000, 10, "2025 to 20 Nov"), year.against.last())
        assertEquals("October is over: all of it", Against(2_000, 9, "2025 to 31 Oct"), year.against[9])
        assertEquals("the line itself is of whole months", 93_000L, year.then[10])
        assertEquals(Against(101_000, 11, "2025"), pace(bills, Period.Year(2026), "2027-01-01").against.last())
        assertEquals(Against(3_000, 4, "FY 2025–26 to 20 Nov"), pace(bills, Period.FinancialYear(2026), "2026-11-20").against.last())
    }
}
