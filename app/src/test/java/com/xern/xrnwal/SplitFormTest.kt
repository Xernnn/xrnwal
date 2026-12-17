package com.xern.xrnwal

import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.PartEntry
import com.xern.xrnwal.data.ShareEntry
import com.xern.xrnwal.data.SplitForm
import com.xern.xrnwal.data.SplitForm.Shares
import com.xern.xrnwal.data.SplitForm.Split
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the bill page's Split and Share save (docs/next.md part 3), and when they won't. */
class SplitFormTest {
    @Test
    fun whatIsLeftToPlaceCountsTheKeypadsSums() {
        val parts = listOf(PartEntry(1, "90"), PartEntry(2, "30+4.8"))
        assertEquals(0L, SplitForm.left(12_480, parts))
        assertEquals(1_000L, SplitForm.left(13_480, parts))
        assertEquals(12_480L, SplitForm.left(12_480, listOf(PartEntry(1, "0"), PartEntry(null, ""))))
    }

    @Test
    fun splitStartsWithTheBillsCategoryHoldingItAll() {
        assertEquals(listOf(PartEntry(7, "124.8")), SplitForm.start(7, "124.8", emptyList()))
        assertEquals(listOf(PartEntry(1, "90"), PartEntry(2, "34.8")), SplitForm.start(7, "124.8", listOf(BillPart(5, 1, 9_000), BillPart(5, 2, 3_480))))
    }

    @Test
    fun restFillsAPartWithWhatTheOthersLeave() {
        val parts = listOf(PartEntry(1, "124.8"), PartEntry(2, "34.8"))
        assertEquals(listOf(PartEntry(1, "90"), PartEntry(2, "34.8")), SplitForm.rest(12_480, parts, 0))
        assertEquals("0", SplitForm.rest(1_000, listOf(PartEntry(1, "20"), PartEntry(2, "0")), 1)[1].amount)
    }

    @Test
    fun theLargestPartIsTheBillsCategory() {
        val saved = SplitForm.split(BillType.EXPENSE, 12_480, 1, listOf(PartEntry(1, "34.8"), PartEntry(2, "90"), PartEntry(3, "0")))
        assertEquals(Split.Saved(2, listOf(BillPart(0, 1, 3_480), BillPart(0, 2, 9_000))), saved)
        // On a tie, the first.
        assertEquals(3L, (SplitForm.split(BillType.INCOME, 1_000, 1, listOf(PartEntry(3, "5"), PartEntry(4, "5"))) as Split.Saved).categoryId)
    }

    @Test
    fun onePartLeftIsABillOfThatCategory() {
        assertEquals(Split.Saved(4, emptyList()), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(4, "10"), PartEntry(5, "0"))))
        assertEquals(Split.Saved(4, emptyList()), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(4, "6"), PartEntry(4, "4"))))
        assertEquals(Split.Saved(1, emptyList()), SplitForm.split(BillType.EXPENSE, 1_000, 1, emptyList()))
    }

    @Test
    fun aSplitSavesOnlyOnceItPlacesTheWholeAmountInCategories() {
        assertEquals(Split.Problem("Place the rest of the amount"), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(1, "6"), PartEntry(2, "3"))))
        assertEquals(Split.Problem("Place the rest of the amount"), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(1, "6"), PartEntry(2, "5"))))
        assertEquals(Split.Problem("Choose a category for each part"), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(1, "6"), PartEntry(null, "4"))))
        assertEquals(Split.Problem("A part can't be below 0"), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(1, "12"), PartEntry(2, "0-2"))))
    }

    @Test
    fun aTransferHasNoParts() {
        assertEquals(Split.Saved(null, emptyList()), SplitForm.split(BillType.TRANSFER, 1_000, null, listOf(PartEntry(1, "6"), PartEntry(2, "4"))))
        assertEquals(Shares.Saved(emptyList()), SplitForm.shares(BillType.TRANSFER, 1_000, false, listOf(ShareEntry(101, "5"))))
    }

    @Test
    fun sharesAreOnlyOnAnExpenseYouPaid() {
        assertEquals(
            Shares.Saved(listOf(BillShare(0, 101, 3_000), BillShare(0, 102, 2_500))),
            SplitForm.shares(BillType.EXPENSE, 9_000, false, listOf(ShareEntry(101, "30"), ShareEntry(102, "20+5"), ShareEntry(103, "0"))),
        )
        assertEquals(Shares.Saved(emptyList()), SplitForm.shares(BillType.EXPENSE, 9_000, true, listOf(ShareEntry(101, "30"))))
        assertEquals(Shares.Saved(emptyList()), SplitForm.shares(BillType.INCOME, 9_000, false, listOf(ShareEntry(101, "30"))))
        assertEquals(Shares.Problem("The shares come to more than the bill"), SplitForm.shares(BillType.EXPENSE, 9_000, false, listOf(ShareEntry(101, "50"), ShareEntry(102, "41"))))
        // All of it can be theirs.
        assertEquals(Shares.Saved(listOf(BillShare(0, 101, 9_000))), SplitForm.shares(BillType.EXPENSE, 9_000, false, listOf(ShareEntry(101, "90"))))
    }

    @Test
    fun splitEvenlyLeavesYouTheCentsThatDontDivide() {
        assertEquals(listOf(ShareEntry(101, "30"), ShareEntry(102, "30")), SplitForm.evenly(9_000, listOf(101, 102)))
        assertEquals(listOf(ShareEntry(101, "33.33"), ShareEntry(102, "33.33")), SplitForm.evenly(10_000, listOf(101, 102)))
        assertEquals(listOf(ShareEntry(101, "0.5")), SplitForm.evenly(101, listOf(101)))
        assertEquals(emptyList<ShareEntry>(), SplitForm.evenly(10_000, emptyList()))
    }

    @Test
    fun changingTheTypeEndsASplitAndKeepsSharesOnlyOnAnExpense() {
        val parts = listOf(PartEntry(1, "90"), PartEntry(4, "34.8"))
        val shares = listOf(ShareEntry(101, "30"))
        assertEquals(SplitForm.Switched(parts, shares, true), SplitForm.switched(BillType.EXPENSE, parts, shares, paidByPerson = false, changed = false))
        assertEquals(SplitForm.Switched(emptyList(), emptyList(), true), SplitForm.switched(BillType.INCOME, parts, shares, paidByPerson = false, changed = true))
        assertEquals(SplitForm.Switched(emptyList(), shares, true), SplitForm.switched(BillType.EXPENSE, parts, shares, paidByPerson = false, changed = true))
        // A person who paid: back to your account on income, kept on a transfer, where people may be either side.
        assertEquals(false, SplitForm.switched(BillType.INCOME, emptyList(), emptyList(), paidByPerson = true, changed = true).keepsPayer)
        assertEquals(true, SplitForm.switched(BillType.TRANSFER, emptyList(), emptyList(), paidByPerson = true, changed = true).keepsPayer)
    }
}
