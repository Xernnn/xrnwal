package com.xern.xrnwal

import com.xern.xrnwal.data.ALL_LEDGERS
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.newBillLedger
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.ui.AppUi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth

/** A ledger picked on Home is a filter for the moment (docs/default-ledger.md), not a setting. */
class AppUiTest {
    private val wallet = Snapshot(ledgers = listOf(Ledger(id = 1, name = "Main"), Ledger(id = 2, name = "Trip", sort = 1)))

    private fun ui() = AppUi(LocalDate.of(2026, 12, 18), PeriodRules())

    @Test
    fun homeOpensOnTheDefaultLedger() {
        val ui = ui()
        assertEquals(0, ui.tab)
        assertNull(ui.ledgerPick)
        assertEquals(1L, wallet.homeLedgerFor(ui.ledgerPick))
    }

    @Test
    fun anotherTabPutsHomeBackOnTheDefaultLedgerAndTheSameOneDoesnt() {
        val ui = ui()
        ui.ledgerPick = 2
        // Home tapped again while on Home: the pick stays.
        ui.openTab(0)
        assertEquals(2L, ui.ledgerPick)
        // Reports, and back to Home: the default ledger.
        ui.openTab(1)
        assertEquals(1, ui.tab)
        assertNull(ui.ledgerPick)
        ui.openTab(0)
        assertEquals(1L, wallet.homeLedgerFor(ui.ledgerPick))
        // All ledgers goes the same way.
        ui.ledgerPick = ALL_LEDGERS
        ui.openTab(3)
        assertNull(ui.ledgerPick)
        // A new bill opened from another tab starts in the default ledger.
        assertEquals(1L, wallet.newBillLedger(ui.ledgerPick))
    }

    @Test
    fun theAppOpenedAnewPutsHomeBackOnTheDefaultLedger() {
        val ui = ui()
        ui.ledgerPick = 2
        // Pages opened over Home leave it: nothing here changes it but the tab and the app opened anew.
        assertEquals(2L, wallet.newBillLedger(ui.ledgerPick))
        val before = ui.openings
        ui.openedAnew()
        assertNull(ui.ledgerPick)
        assertEquals(0, ui.tab)
        assertEquals(before + 1, ui.openings)
        // Started again, it is a new AppUi: on the default ledger too.
        assertNull(ui().ledgerPick)
    }

    /** Left open on New Year's Eve and come back to the next morning, Home still showed December, and its Today. */
    @Test
    fun aNewMonthIsTheOneShownWhenTheAppWasLeftOpen() {
        val eve = LocalDate.of(2026, 12, 31)
        val ui = AppUi(eve, PeriodRules())
        ui.reportPeriod = Period.Year(2026)
        ui.dayTurned(eve, PeriodRules())
        assertEquals(Period.Month(YearMonth.of(2026, 12)), ui.homePeriod)
        ui.dayTurned(eve.plusDays(1), PeriodRules())
        assertEquals(eve.plusDays(1), ui.today)
        assertEquals(Period.Month(YearMonth.of(2027, 1)), ui.homePeriod)
        assertEquals(Period.Year(2027), ui.reportPeriod)
        // October, picked to look at, stays; so does the month while only the day is new.
        ui.homePeriod = Period.Month(YearMonth.of(2026, 10))
        ui.dayTurned(eve.plusDays(40), PeriodRules())
        assertEquals(Period.Month(YearMonth.of(2026, 10)), ui.homePeriod)
        assertEquals(Period.Year(2027), ui.reportPeriod)
    }

    @Test
    fun everyKindOfPeriodFollowsTheDayAsItIsPlaced() {
        val eve = LocalDate.of(2026, 12, 31)
        val day = eve.plusDays(1)
        val rules = PeriodRules()
        // New Year's Day is in the week, and the financial year, of the day before.
        assertEquals(Period.Week(eve), Period.Week(eve).following(eve, day, rules))
        assertEquals(Period.Week(day.plusDays(3)), Period.Week(eve).following(eve, day.plusDays(3), rules))
        assertEquals(Period.FinancialYear(2026), Period.FinancialYear(2026).following(eve, day, rules))
        assertEquals(Period.FinancialYear(2027), Period.FinancialYear(2026).following(eve, LocalDate.of(2027, 7, 1), rules))
        // From the 15th, New Year's Day is still in December's month and year.
        val later = PeriodRules(startDay = 15)
        assertEquals(Period.Month(YearMonth.of(2026, 12)), Period.Month(YearMonth.of(2026, 12)).following(eve, day, later))
        assertEquals(Period.Year(2026), Period.Year(2026).following(eve, day, later))
        assertEquals(Period.Year(2027), Period.Year(2026).following(eve, LocalDate.of(2027, 1, 15), later))
        val trip = Period.Custom(eve.minusDays(3), eve)
        assertEquals(trip, trip.following(eve, day, rules))
    }

    @Test
    fun theAppIsOpenedAnewAfterMoreThanAMinuteAwayAsTheLockAsksAgain() {
        // Not as it first starts (never stopped), nor after a minute or less away.
        assertFalse(awayLongEnough(stoppedAt = 0, now = 500_000))
        assertFalse(awayLongEnough(stoppedAt = 100_000, now = 160_000))
        assertTrue(awayLongEnough(stoppedAt = 100_000, now = 160_001))
    }
}
