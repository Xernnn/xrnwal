package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.BillWhole
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Snapshot
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * A bill's page saved after the laptop's edit of the same bill came in under it. The page wrote every field
 * as it had opened: an amount put right on the laptop went back to the wrong one, there too, once the
 * phone's note was saved.
 */
class BillWholeTest {
    private val wallet = Snapshot(
        accounts = listOf(Account(id = 1, name = "Everyday"), Account(id = 2, name = "Travel", currency = "USD")),
        rates = listOf(CurrencyRate("USD", 1.5), CurrencyRate("EUR", 1.6)),
    )
    private val lunch = Bill(id = 9, ledgerId = 1, type = BillType.EXPENSE, categoryId = 3, accountId = 1, amountCents = 12_00, currency = "AUD", note = "Lunch", atMillis = 1_796_000_000_000, offsetSeconds = 36_000)
    private val opened = BillWhole(lunch, tagIds = listOf(1, 2))

    private fun BillWhole.over(now: BillWhole, was: BillWhole = opened) = savedOver(was, now, wallet::fixedAmount)
    private fun BillWhole.with(change: Bill.() -> Bill) = copy(bill = bill.change())

    @Test
    fun whatThePageDidntChangeKeepsTheOtherDevicesEdit() {
        val laptop = opened.with { copy(amountCents = 21_00, categoryId = 4) }.copy(tagIds = listOf(2, 3))
        val saved = opened.with { copy(note = "Lunch with Sam") }.copy(tagIds = listOf(1, 2, 5)).over(laptop)
        assertEquals(lunch.copy(note = "Lunch with Sam", amountCents = 21_00, categoryId = 4), saved.bill)
        assertEquals("1 went on the laptop, 5 came here", listOf(2L, 3L, 5L), saved.tagIds)
    }

    @Test
    fun whatWasChangedOnBothIsThePages() {
        val laptop = opened.with { copy(amountCents = 21_00, note = "Dinner") }
        val saved = opened.with { copy(amountCents = 13_00) }.over(laptop)
        assertEquals(lunch.copy(amountCents = 13_00, note = "Dinner"), saved.bill)
    }

    @Test
    fun withNoEditMeanwhileItIsThePageItself() {
        val page = opened.with { copy(amountCents = 13_00, rate = 1.0) }.copy(tagIds = emptyList())
        assertEquals(page, page.over(opened.copy(tagIds = listOf(2, 1))))
    }

    @Test
    fun aRateStaysWithItsCurrency() {
        // The laptop made it euros; the page only moved it a day.
        val laptop = opened.with { copy(currency = "EUR", rate = 1.6) }
        val page = opened.with { copy(atMillis = atMillis + 86_400_000) }
        val saved = page.over(laptop).bill
        assertEquals("EUR" to 1.6, saved.currency to saved.rate)
        assertEquals(page.bill.date, saved.date)
    }

    @Test
    fun whatLandsInAnAccountInAnotherCurrencyFollowsTheAmount() {
        val was = BillWhole(lunch.copy(accountId = 2, toAmountCents = 8_00))
        val laptop = was.with { copy(amountCents = 24_00, toAmountCents = 16_00) }
        assertEquals(16_00L, was.with { copy(note = "x") }.over(laptop, was).bill.toAmountCents)
        // Moved here to the account in dollars, with the laptop's new amount: 24 AUD at 1.5 is 16 USD.
        val saved = opened.with { copy(accountId = 2, toAmountCents = 8_00) }.over(opened.with { copy(amountCents = 24_00) }).bill
        assertEquals(listOf<Any?>(2L, 24_00L, 16_00L), listOf(saved.accountId, saved.amountCents, saved.toAmountCents))
    }

    /** Taken apart, its parts would no longer add up to it. */
    @Test
    fun aSplitBillsMoneyGoesAsOne() {
        fun parts(a: Long, b: Long) = listOf(BillPart(9, 3, a), BillPart(9, 4, b))
        val was = opened.copy(parts = parts(7_00, 5_00), shares = listOf(BillShare(9, 8, 4_00)))
        val laptop = was.with { copy(amountCents = 20_00, note = "Dinner") }.copy(parts = parts(15_00, 5_00))
        // Only the note changed here: the laptop's amount, with its parts.
        val noted = was.with { copy(note = "Both") }.over(laptop, was)
        assertEquals(laptop.with { copy(note = "Both") }, noted)
        // The split changed here too: the page's, whole.
        val page = was.copy(parts = parts(6_00, 6_00))
        val divided = page.over(laptop, was)
        assertEquals(12_00L, divided.bill.amountCents)
        assertEquals(page.parts, divided.parts)
        assertEquals("Dinner", divided.bill.note)
        // Split on the laptop while the page was open: it still adds up.
        val split = opened.copy(parts = parts(7_00, 5_00))
        assertEquals(split.parts, opened.with { copy(note = "x") }.over(split).parts)
    }

    @Test
    fun aBillMadeATransferThereStaysOne() {
        val laptop = opened.with { copy(type = BillType.TRANSFER, categoryId = null, toAccountId = 2, toAmountCents = 8_00, taxId = null) }
        val saved = opened.with { copy(note = "x", categoryId = 3) }.over(laptop).bill
        assertEquals(laptop.bill.copy(note = "x"), saved)
    }

    /** The bill was written first and its split and shares after it, so closing the app between them lost those. */
    @Test
    fun aNoticesBillIsRecordedWithItsSplitInOneStep() {
        val page = File("src/main/java/com/xern/xrnwal/ui/BillEdit.kt").readText()
        assertFalse("saveBillParts(" in page || "saveBillShares(" in page)
        assertEquals(1, Regex("""repo\.recordDraftAs\(notice, bill, tagIds, splitParts, sharedWith\)""").findAll(page).count())
    }
}
