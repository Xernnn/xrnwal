package com.xern.xrnwal

import com.xern.xrnwal.data.ALL_LEDGERS
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.newBillLedger
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.ui.AppUi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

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

    @Test
    fun theAppIsOpenedAnewAfterMoreThanAMinuteAwayAsTheLockAsksAgain() {
        // Not as it first starts (never stopped), nor after a minute or less away.
        assertFalse(awayLongEnough(stoppedAt = 0, now = 500_000))
        assertFalse(awayLongEnough(stoppedAt = 100_000, now = 160_000))
        assertTrue(awayLongEnough(stoppedAt = 100_000, now = 160_001))
    }
}
