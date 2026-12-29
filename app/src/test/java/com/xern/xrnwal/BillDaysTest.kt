package com.xern.xrnwal

import com.xern.xrnwal.data.BalanceAdjustment
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.ui.BillDay
import com.xern.xrnwal.ui.billDays
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/** The pages that go on into every bill of an account, a ledger or a recurring item. */
class BillDaysTest {
    private val day = 86_400_000L
    private fun bill(id: Long, on: Long) = Bill(id = id, ledgerId = 1, type = 0, amountCents = 1, currency = "AUD", atMillis = on * day + id, offsetSeconds = 0)
    private fun date(on: Long) = LocalDate.ofEpochDay(on)

    @Test
    fun billsComeByTheDayNewestFirst() {
        val (a, b, c) = listOf(bill(1, 10), bill(2, 10), bill(3, 7))
        assertEquals(listOf(BillDay(date(10), listOf(b, a)), BillDay(date(7), listOf(c))), billDays(listOf(b, a, c)))
        assertEquals(emptyList<BillDay>(), billDays(emptyList()))
    }

    @Test
    fun aCorrectionHasItsDayWithOrWithoutBills() {
        fun correction(on: Long) = BalanceAdjustment(id = on, accountId = 1, atMillis = on * day, beforeCents = 0, afterCents = 1, offsetSeconds = 0)
        val bills = listOf(bill(1, 10), bill(3, 7))
        val days = billDays(bills, listOf(correction(12), correction(8), correction(7)))
        assertEquals(listOf(12L, 10L, 8L, 7L).map(::date), days.map { it.date })
        assertEquals(listOf(0, 1, 0, 1), days.map { it.bills.size })
        assertEquals(listOf(1, 0, 1, 1), days.map { it.adjustments.size })
        assertEquals(listOf(date(8)), billDays(emptyList(), listOf(correction(8))).map { it.date })
    }

    /** An account's page made a row for each of its bills, all of them, before it could show the first. */
    @Test
    fun thosePagesMakeOnlyTheDaysInSight() {
        fun source(name: String) = File("src/main/java/com/xern/xrnwal/ui/$name").readText()
        for ((file, page) in listOf("Accounts.kt" to "AccountDetailScreen", "Manage.kt" to "LedgerDetailScreen", "Planning.kt" to "RecurringDetailScreen")) {
            val body = source(file).substringAfter("fun $page(").substringBefore("\n}\n")
            assertTrue(page, "BillsBody(" in body)
            assertFalse(page, Regex("""\bBillDays\(""").containsMatchIn(body))
        }
        assertTrue("LazyColumn(" in source("Components.kt").substringAfter("fun ColumnScope.BillsBody(").substringBefore("\n}\n"))
    }
}
