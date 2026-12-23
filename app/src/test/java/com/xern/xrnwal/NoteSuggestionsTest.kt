package com.xern.xrnwal

import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.noteSuggestions
import org.junit.Assert.assertEquals
import org.junit.Test

/** The bill page's recommended notes, as web/test/editor.test.mjs checks the laptop page's. */
class NoteSuggestionsTest {
    /** [notes] of category 1, the newest first, as the wallet holds its bills. */
    private fun wallet(vararg notes: String) = Snapshot(
        ledgers = listOf(Ledger(1, "Default")),
        bills = notes.mapIndexed { i, note -> bill(i + 1L, 1, note, 1_000_000L - i) } + bill(100, 2, "Bunnings", 1),
    )

    private fun bill(id: Long, category: Long, note: String, at: Long) =
        Bill(id = id, ledgerId = 1, type = BillType.EXPENSE, categoryId = category, amountCents = 500, currency = "AUD", note = note, atMillis = at)

    @Test
    fun withNothingTypedTheNewestThreeOfTheCategoryEachOnce() {
        val s = wallet("", "Coles", "Aldi", "Coles", "Woolworths", "Farmers market")
        assertEquals(listOf("Coles", "Aldi", "Woolworths"), s.noteSuggestions(1))
        assertEquals(listOf("Coles", "Aldi", "Woolworths"), s.noteSuggestions(1, "  "))
        assertEquals(listOf("Bunnings"), s.noteSuggestions(2))
        assertEquals(emptyList<String>(), s.noteSuggestions(3))
    }

    @Test
    fun typingNarrowsThemToTheOnesHoldingItNewestFirst() {
        val s = wallet("Coles", "Aldi", "Woolworths", "Farmers market")
        assertEquals(listOf("Farmers market"), s.noteSuggestions(1, "ma"))
        assertEquals(listOf("Coles", "Woolworths"), s.noteSuggestions(1, "O"))
        assertEquals(emptyList<String>(), s.noteSuggestions(1, "zz"))
    }

    @Test
    fun accentsDontMatterEitherWay() {
        val s = wallet("Phở bò", "Đi chợ", "Pho mai", "Coles")
        assertEquals(listOf("Phở bò", "Pho mai"), s.noteSuggestions(1, "pho"))
        assertEquals(listOf("Phở bò", "Pho mai"), s.noteSuggestions(1, "PHỞ"))
        assertEquals(listOf("Đi chợ"), s.noteSuggestions(1, "di cho"))
        // Letters and their accents typed as separate characters, as some keyboards do.
        assertEquals(listOf("Đi chợ"), s.noteSuggestions(1, "cho\u031B\u0323"))
    }

    @Test
    fun neverTheNoteAlreadyTyped() {
        val s = wallet("Coles", "Coles express")
        assertEquals(listOf("Coles express"), s.noteSuggestions(1, "Coles"))
        assertEquals(listOf("Coles express"), s.noteSuggestions(1, "Coles "))
        // One that differs only in its capitals or accents is still worth a tap.
        assertEquals(listOf("Coles", "Coles express"), s.noteSuggestions(1, "coles"))
    }
}
