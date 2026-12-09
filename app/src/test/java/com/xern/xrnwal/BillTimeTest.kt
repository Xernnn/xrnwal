package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillCsv
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.DayTime
import com.xern.xrnwal.data.LastEntry
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.sameTimeFor
import com.xern.xrnwal.data.timesOn
import com.xern.xrnwal.ui.minuteStops
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime

/** The time of a bill: the other bills' times on its day, the last one saved, and the minute wheel's quarters. */
class BillTimeTest {
    private val day = LocalDate.of(2026, 12, 8)
    private val groceries = Category(id = 1, name = "Groceries", icon = "🛒", type = BillType.EXPENSE)
    private val home = Category(id = 2, name = "Household", icon = "🧻", type = BillType.EXPENSE)
    private val everyday = Account(id = 1, name = "Everyday")
    private val saver = Account(id = 2, name = "Saver")

    private fun bill(id: Long, at: LocalDateTime, note: String = "", category: Long? = groceries.id, ledger: Long = 1, rule: Long? = null, type: Int = BillType.EXPENSE) = Bill(
        id = id, ledgerId = ledger, type = type, categoryId = if (type == BillType.TRANSFER) null else category, accountId = everyday.id,
        toAccountId = if (type == BillType.TRANSFER) saver.id else null, amountCents = 1_000, currency = "AUD", note = note,
        atMillis = BillCsv.millisOf(at), recurringId = rule,
    )

    private fun wallet(vararg bills: Bill) = Snapshot(accounts = listOf(everyday, saver), categories = listOf(groceries, home), bills = bills.toList())

    @Test
    fun theDaysOtherBillsOfferTheirTimesEnteredLastFirst() {
        val s = wallet(
            bill(1, day.atTime(8, 5, 30), note = "Coffee"),
            bill(2, day.atTime(12, 41, 12), note = "Coles"),
            // The same receipt's second part: its time is offered once, named after the one entered last.
            bill(3, day.atTime(12, 41, 50), category = home.id),
            bill(4, day.atTime(18, 20), type = BillType.TRANSFER),
            // The day before and the day after, another ledger and a recurring rule's are not offered.
            bill(5, day.minusDays(1).atTime(9, 0), note = "Bakery"),
            bill(6, day.plusDays(1).atTime(0, 0), note = "Train"),
            bill(7, day.atTime(10, 0), note = "Trip", ledger = 2),
            bill(8, day.atTime(0, 0), note = "Rent", rule = 1),
        )
        assertEquals(
            listOf(
                DayTime(LocalTime.of(18, 20), "Everyday » Saver"),
                DayTime(LocalTime.of(12, 41), "Household"),
                DayTime(LocalTime.of(8, 5), "Coffee"),
            ),
            s.timesOn(day, ledger = 1),
        )
    }

    @Test
    fun theBillBeingEditedIsNotOfferedItsOwnTime() {
        val s = wallet(bill(1, day.atTime(12, 41), note = "Coles"), bill(2, day.atTime(12, 50), note = "Chemist"))
        assertEquals(listOf(DayTime(LocalTime.of(12, 41), "Coles")), s.timesOn(day, ledger = 1, except = 2))
    }

    @Test
    fun atMostFourTimesAreOffered() {
        val s = wallet(*(1L..6L).map { bill(it, day.atTime(9 + it.toInt(), 0), note = "Shop $it") }.toTypedArray())
        assertEquals(listOf("Shop 6", "Shop 5", "Shop 4", "Shop 3"), s.timesOn(day, ledger = 1).map { it.label })
        assertEquals(emptyList<DayTime>(), wallet().timesOn(day, ledger = 1))
    }
    @Test
    fun aBillSavedAMomentAgoOffersItsTimeToTheNext() {
        // Groceries saved at 19:02 for a receipt of 12:41; household opens at 19:03.
        val saved = 1_000_000_000L
        val last = LastEntry(day.atTime(12, 41, 37), savedMillis = saved)
        val page = day.atTime(19, 3, 20)
        assertEquals(day.atTime(12, 41), last.sameTimeFor(page, saved + 60_000))
        assertEquals(day.atTime(12, 41), last.sameTimeFor(page, saved + 5 * 60_000))
        // Not after five minutes, nor before the save (the clock was put back), nor with nothing saved yet.
        assertNull(last.sameTimeFor(page, saved + 5 * 60_000 + 1))
        assertNull(last.sameTimeFor(page, saved - 1))
        assertNull((null as LastEntry?).sameTimeFor(page, saved))
        // A page already at that minute is offered nothing.
        assertNull(last.sameTimeFor(day.atTime(12, 41, 5), saved + 60_000))
        // From another day, the day comes with it.
        assertEquals(day.minusDays(2).atTime(9, 30), LastEntry(day.minusDays(2).atTime(9, 30), saved).sameTimeFor(page, saved + 60_000))
    }

    @Test
    fun theMinuteWheelStepsByQuarters() {
        assertEquals(listOf(0, 15, 30, 45), minuteStops(0))
        assertEquals(listOf(0, 15, 30, 45), minuteStops(45))
    }

    @Test
    fun aTimeOffTheQuartersKeepsItsMinuteInPlace() {
        // A bill entered at 12:41 opens on 41, between 30 and 45, and turns on to the quarters from there.
        assertEquals(listOf(0, 15, 30, 41, 45), minuteStops(41))
        assertEquals(listOf(0, 3, 15, 30, 45), minuteStops(3))
        assertEquals(listOf(0, 15, 30, 45, 59), minuteStops(59))
    }
}
