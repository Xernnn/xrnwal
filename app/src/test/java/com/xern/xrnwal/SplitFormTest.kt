package com.xern.xrnwal

import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillSplit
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
        assertEquals(Split.Problem(SplitForm.TOO_MUCH), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(1, "6"), PartEntry(2, "3"))))
        assertEquals(Split.Problem(SplitForm.TOO_MUCH), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(1, "6"), PartEntry(2, "5"))))
        assertEquals(Split.Problem("Choose a category for each part"), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(1, "6"), PartEntry(null, "4"))))
        assertEquals(Split.Problem(SplitForm.TOO_MUCH), SplitForm.split(BillType.EXPENSE, 1_000, 1, listOf(PartEntry(1, "12"), PartEntry(2, "0-2"))))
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
        val split = BillSplit.start(1, "124.8").pick(4).type("34.8")
        val shares = listOf(ShareEntry(101, "30"))
        assertEquals(SplitForm.Switched(split, shares, true), SplitForm.switched(BillType.EXPENSE, split, shares, paidByPerson = false, changed = false))
        assertEquals(SplitForm.Switched(null, emptyList(), true), SplitForm.switched(BillType.INCOME, split, shares, paidByPerson = false, changed = true))
        assertEquals(SplitForm.Switched(null, shares, true), SplitForm.switched(BillType.EXPENSE, split, shares, paidByPerson = false, changed = true))
        // A person who paid: back to your account on income, kept on a transfer, where people may be either side.
        assertEquals(false, SplitForm.switched(BillType.INCOME, null, emptyList(), paidByPerson = true, changed = true).keepsPayer)
        assertEquals(true, SplitForm.switched(BillType.TRANSFER, null, emptyList(), paidByPerson = true, changed = true).keepsPayer)
    }
}
