package com.xern.xrnwal

import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPage
import com.xern.xrnwal.data.BillSplit
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.LastEntry
import com.xern.xrnwal.data.NextBill
import com.xern.xrnwal.data.ShareEntry
import com.xern.xrnwal.data.sameTimeFor
import java.time.LocalDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** When leaving the bill page asks first: only when something entered on it would be lost. */
class BillPageTest {
    private val minute = 60_000L
    private val new = Bill(ledgerId = 1, type = BillType.EXPENSE, categoryId = 1, accountId = 1, amountCents = 0, currency = "AUD", atMillis = 1_000 * minute)
    private val coffee = new.copy(categoryId = 2, note = "Flat white")

    private fun page(bill: Bill, amount: String = "0", tags: List<Long> = emptyList(), split: BillSplit? = null, shares: List<ShareEntry> = emptyList(), paidByPerson: Boolean = false, rate: Double? = null) =
        BillPage.of(bill, amount, tags, split, shares, paidByPerson, rate)

    @Test
    fun aNewBillAsksOnceSomethingIsTypedOrAttached() {
        fun asks(now: BillPage) = now.changedFrom(page(new), blank = true)
        assertFalse(asks(page(new)))
        assertTrue(asks(page(new, "4.5")))
        assertTrue(asks(page(new, "4+")))
        assertTrue(asks(page(new.copy(note = "Flat white"))))
        assertTrue(asks(page(new.copy(photo = "photos/a.jpg"))))
        assertTrue(asks(page(new, tags = listOf(1))))
        assertTrue(asks(page(new, shares = listOf(ShareEntry(101, "5")))))
    }

    @Test
    fun aNewBillsTabCategoryAccountAndTimeAloneDontAsk() {
        fun asks(now: BillPage) = now.changedFrom(page(new), blank = true)
        assertFalse(asks(page(new.copy(type = BillType.TRANSFER, categoryId = null, toAccountId = 2))))
        assertFalse(asks(page(new.copy(categoryId = 5, accountId = 2, currency = "USD"))))
        assertFalse(asks(page(new.copy(atMillis = 0))))
        // Turned to the transfer tab, a bill with an amount still has it.
        assertTrue(asks(page(new.copy(type = BillType.TRANSFER, categoryId = null), "20")))
    }

    @Test
    fun aBillHandedOverWithItsAmountAsksOnlyOnceThatChanges() {
        val opened = page(new, "12.5")
        assertFalse(page(new, "12.50").changedFrom(opened, blank = true))
        assertTrue(page(new, "12.55").changedFrom(opened, blank = true))
    }

    @Test
    fun oneFilledFromATemplateOrANoticeAsksOnlyOnceTouched() {
        val opened = page(coffee, "4.5", listOf(1, 2))
        fun asks(now: BillPage) = now.changedFrom(opened, blank = false)
        assertFalse(asks(page(coffee, "4.5", listOf(2, 1))))
        assertTrue(asks(page(coffee, "5", listOf(1, 2))))
        assertTrue(asks(page(coffee.copy(categoryId = 3), "4.5", listOf(1, 2))))
        assertTrue(asks(page(coffee.copy(photo = "photos/a.jpg"), "4.5", listOf(1, 2))))
        assertTrue(asks(page(coffee, "4.5", listOf(1))))
    }

    @Test
    fun aStoredBillAsksForAnyChangeAndNotForOnePutBack() {
        val stored = coffee.copy(id = 7, rate = 1.52, toAmountCents = 300)
        val opened = page(stored, "4.5")
        fun asks(now: BillPage) = now.changedFrom(opened, blank = false)
        // The seconds, the rate and the fixed amount are worked out, not entered.
        assertFalse(asks(page(stored.copy(atMillis = stored.atMillis + 59_000, rate = 1.6, toAmountCents = null), "4.50")))
        assertTrue(asks(page(stored.copy(atMillis = stored.atMillis + minute), "4.5")))
        assertTrue(asks(page(stored.copy(type = BillType.INCOME, categoryId = 9), "4.5")))
        assertTrue(asks(page(stored.copy(accountId = 2), "4.5")))
        assertTrue(asks(page(stored.copy(inBudget = false), "4.5")))
        assertTrue(asks(page(stored.copy(ledgerId = 2), "4.5")))
        assertTrue(asks(page(stored.copy(taxId = 3), "4.5")))
        assertTrue(asks(page(stored.copy(photo = "photos/a.jpg"), "4.5")))
        assertTrue(asks(page(stored, "4.5", rate = 1.6)))
        assertTrue(asks(page(stored, "4+")))
    }

    @Test
    fun aSplitAsksOnceAPartHoldsSomething() {
        val opened = page(new)
        // Split and Share opened with nothing typed yet.
        assertFalse(page(new, split = BillSplit.start(1, "0")).changedFrom(opened, blank = true))
        assertFalse(page(new, shares = listOf(ShareEntry(101))).changedFrom(opened, blank = true))
        val split = BillSplit.start(1, "30").pick(2).type("10")
        assertTrue(page(new, "30", split = split).changedFrom(page(new, "30"), blank = true))
        assertTrue(page(new, "30", split = split.type("12")).changedFrom(page(new, "30", split = split), blank = false))
        assertFalse(page(new, "30", split = split.choose(0)).changedFrom(page(new, "30", split = split), blank = false))
        // A person paid it: nobody owes a share, and none is saved.
        assertFalse(page(new, shares = listOf(ShareEntry(101, "5")), paidByPerson = true).changedFrom(opened, blank = true))
    }

    // Save and next: a receipt entered as a bill per category.

    private val noon = LocalDateTime.of(2026, 3, 14, 12, 41, 7)

    @Test
    fun theNextBillStartsOnWhatTheSavedOneSharesWithIt() {
        val groceries = coffee.copy(ledgerId = 3, accountId = 9, currency = "USD", amountCents = 8_420, photo = "photos/a.jpg")
        assertEquals(NextBill(1, BillType.EXPENSE, 3, 9, "USD", noon), NextBill.after(groceries, noon, before = null))
        // Bound to no account, it stays so.
        assertEquals(null, NextBill.after(groceries.copy(accountId = null), noon, before = null).accountId)
    }

    @Test
    fun twoAlikeInARowAreStillTwoPages() {
        val first = NextBill.after(coffee, noon, before = null)
        val second = NextBill.after(coffee, noon, before = first)
        assertNotEquals("the page would keep the first one's amount", first, second)
        assertEquals(first.copy(round = 2), second)
    }

    /** The next page has the last bill's time already, so it isn't offered beside Tags as well. */
    @Test
    fun theNextBillIsNotOfferedTheTimeItHas() {
        val next = NextBill.after(coffee, noon, before = null)
        assertEquals(null, LastEntry(noon, 1_000).sameTimeFor(next.at, 2_000))
    }
}
