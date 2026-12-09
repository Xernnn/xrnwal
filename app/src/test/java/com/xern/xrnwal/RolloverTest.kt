package com.xern.xrnwal

import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Budget
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.SettingsStore
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Stats
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.work.WidgetSeries
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

/** Rollover: a month's rest of the monthly budget carries into the next, or its overspend comes off it. */
class RolloverTest {
    private val zone = ZoneId.systemDefault()
    private val today = LocalDate.of(2026, 12, 10)
    private val october = YearMonth.of(2026, 10)
    private var nextId = 1L

    private fun bill(date: LocalDate, cents: Long, type: Int = BillType.EXPENSE, inBudget: Boolean = true, ledger: Long = 1) = Bill(
        id = nextId++, ledgerId = ledger, type = type, amountCents = cents, currency = "AUD", inBudget = inBudget,
        atMillis = date.atTime(12, 0).atZone(zone).toInstant().toEpochMilli(),
    )

    /** A $1.000 budget; October spent $800 of it (and $300 rent outside it), November $1.100, December $200 so far. */
    private val s = Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "General"), Ledger(id = 2, name = "Trip")),
        budgets = listOf(Budget(id = 1, amountCents = 100_000), Budget(id = 2, categoryId = 7, amountCents = 5_000)),
        bills = listOf(
            bill(LocalDate.of(2026, 9, 20), 150_000),
            bill(LocalDate.of(2026, 10, 3), 50_000),
            bill(LocalDate.of(2026, 10, 18), 30_000, ledger = 2),
            bill(LocalDate.of(2026, 10, 1), 30_000, inBudget = false),
            bill(LocalDate.of(2026, 10, 20), 400_000, type = BillType.INCOME),
            bill(LocalDate.of(2026, 11, 9), 110_000),
            bill(LocalDate.of(2026, 12, 2), 20_000),
        ),
    )

    private val on = Settings(rolloverFrom = "2026-10")

    @Test
    fun eachMonthCarriesWhatTheMonthsBeforeItLeftOrOverspent() {
        val rules = PeriodRules()
        fun carried(month: YearMonth) = Stats.carried(s, month, rules, today, 100_000, true, october)
        assertEquals(0L, carried(YearMonth.of(2026, 9)))
        assertEquals(0L, carried(october))
        // October left $200 of its $1.000.
        assertEquals(20_000L, carried(YearMonth.of(2026, 11)))
        // Then November spent $100 over: $100 comes off.
        assertEquals(10_000L, carried(YearMonth.of(2026, 12)))
        // December is still running: what it has left so far goes on.
        assertEquals(90_000L, carried(YearMonth.of(2027, 1)))
    }

    @Test
    fun theMonthsBudgetIsTheSetOnePlusWhatWasCarried() {
        val december = Stats.overall(s, on, YearMonth.of(2026, 12), today)!!
        assertEquals(110_000L, december.budgetCents)
        assertEquals(100_000L, december.setCents)
        assertEquals(10_000L, december.carriedCents)
        assertEquals(20_000L, december.spentCents)
        assertEquals(90_000L, december.remainingCents)
        // $900 over the 22 days from the 10th to the 31st, today included.
        assertEquals(90_000L / 22, december.dailyAverageCents)
    }

    @Test
    fun offByDefaultEachMonthStandsAlone() {
        assertNull(Settings().rolloverFrom)
        val december = Stats.overall(s, Settings(), YearMonth.of(2026, 12), today)!!
        assertEquals(100_000L, december.budgetCents)
        assertEquals(0L, december.carriedCents)
        assertEquals(80_000L, december.remainingCents)
    }

    @Test
    fun noBudgetOrBudgetOffHasNoStatus() {
        assertNull(Stats.overall(s, on.copy(budgetEnabled = false), YearMonth.of(2026, 12), today))
        assertNull(Stats.overall(s.copy(budgets = s.budgets.filter { it.categoryId != null }), on, YearMonth.of(2026, 12), today))
    }

    @Test
    fun aMonthThatCantBeReadIsOff() {
        assertNull(Settings(rolloverFrom = "December").rolloverMonth)
        assertEquals(0L, Stats.overall(s, Settings(rolloverFrom = "December"), YearMonth.of(2026, 12), today)!!.carriedCents)
    }

    @Test
    fun accountingMonthsCarryAsTheStartDayPlacesThem() {
        // Months start on the 25th: "October" runs from Oct 25 to Nov 24.
        val rules = PeriodRules(startDay = 25)
        val bills = Snapshot(
            bills = listOf(
                bill(LocalDate.of(2026, 10, 24), 99_000),
                bill(LocalDate.of(2026, 11, 20), 30_000),
                bill(LocalDate.of(2026, 11, 26), 50_000),
            ),
        )
        assertEquals(70_000L, Stats.carried(bills, YearMonth.of(2026, 11), rules, today, 100_000, true, october))
    }

    @Test
    fun futureBillsCarryOnlyWithIncludeFutureOn() {
        val early = LocalDate.of(2026, 11, 5)
        val withFuture = Stats.carried(s, YearMonth.of(2026, 12), PeriodRules(), early, 100_000, true, october)
        val without = Stats.carried(s, YearMonth.of(2026, 12), PeriodRules(), early, 100_000, false, october)
        assertEquals(10_000L, withFuture)
        assertEquals(120_000L, without)
    }

    @Test
    fun theWidgetsAllowanceFollowsWhatWasCarried() {
        val settings = on.copy(activeLedger = 1, includeFuture = false)
        val pace = WidgetSeries.of(s, settings, today).pace
        assertTrue(pace.fromBudget)
        assertEquals(110_000L, pace.limit)
        assertEquals(20_000L, pace.spent)
        assertEquals(90_000L / 22, pace.allowanceToday)

        val alone = WidgetSeries.of(s, settings.copy(rolloverFrom = null), today).pace
        assertEquals(100_000L, alone.limit)
    }

    @Test
    fun anOverspendCarriedPastTheBudgetLeavesTheWidgetsNothingToSpend() {
        // A $2.500 September over a $1.000 budget from September: October starts $500 under nothing.
        val big = s.copy(bills = s.bills + bill(LocalDate.of(2026, 9, 2), 100_000))
        val settings = Settings(rolloverFrom = "2026-09", activeLedger = 1)
        val pace = WidgetSeries.of(big, settings, LocalDate.of(2026, 10, 2)).pace
        assertEquals(-50_000L, pace.limit)
        assertTrue(pace.limited)
        assertTrue(pace.share > 1f)
        assertTrue(pace.ahead)
        assertEquals(0L, pace.allowanceToday)
        assertEquals(0L, pace.perDay)
    }

    @Test
    fun theSwitchGoesToTheServerWithTheOtherSettingsAndAnOlderCopyReadsAsOff() {
        val store = SettingsStore(MemoryPrefs())
        store.update { it.copy(rolloverFrom = "2026-10") }
        val sent = Json.parseToJsonElement(store.export()).jsonObject
        assertEquals("2026-10", sent["rolloverFrom"]?.jsonPrimitive?.content)

        // Off, it is left out, so the copy reads as it did before rollover and an update sends nothing new.
        store.update { it.copy(rolloverFrom = null) }
        assertFalse("rolloverFrom" in Json.parseToJsonElement(store.export()).jsonObject)

        // A copy written by an app from before rollover has no such key.
        val older = SettingsStore(MemoryPrefs())
        older.restore("""{"nickname":"alex","budgetEnabled":true}""")
        assertNull(older.settings.value.rolloverMonth)
    }
}
