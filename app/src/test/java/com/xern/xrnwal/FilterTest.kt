package com.xern.xrnwal

import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.ui.AMOUNT_PRESETS
import com.xern.xrnwal.ui.BillQuery
import com.xern.xrnwal.ui.searchTerms
import com.xern.xrnwal.ui.typedAmount
import org.junit.Assert.assertEquals
import org.junit.Test

/** The Filter page: what its search box finds, and its amounts. */
class FilterTest {
    private val food = Category(id = 1, name = "Food", icon = "🍜", type = BillType.EXPENSE)
    private val bills = listOf(1_250L to "Noodles", 1_200L to "Coffee", 500L to "Bun", 19_950L to "Market", 20_000L to "Shoes").mapIndexed { i, (cents, note) ->
        Bill(id = i + 1L, ledgerId = 1, type = BillType.EXPENSE, categoryId = food.id, accountId = 1, amountCents = cents, currency = "AUD", note = note, atMillis = 1_000L * i)
    }
    private val wallet = Snapshot(categories = listOf(food), bills = bills)
    private fun found(query: BillQuery) = query.apply(wallet).map { it.note }

    /** "12,5" was two searches, 12 and 5: every bill with either in it, and not the one of 12.50. */
    @Test
    fun anAmountIsFoundWithEitherDecimalMark() {
        assertEquals(listOf("Noodles"), found(BillQuery("12,5")))
        assertEquals(listOf("Noodles"), found(BillQuery("12.5")))
        for (typed in listOf("12.50", "12,50")) assertEquals(typed, listOf("Noodles"), found(BillQuery(typed)))
        assertEquals(listOf("500", "12", "12.05"), searchTerms("500, 12.00, 12.05"))
        assertEquals(listOf("Coffee", "Bun"), found(BillQuery("coffee, bun")))
        assertEquals(listOf("coffee", "12,5", "bun"), searchTerms("Coffee,12,5, bun,"))
        assertEquals(emptyList<String>(), searchTerms(" , ，"))
    }

    /** A bill of 199.50 was in none of 0-199 and 200-499. */
    @Test
    fun theAmountChoicesLeaveNoGap() {
        AMOUNT_PRESETS.zipWithNext().forEach { (a, b) -> assertEquals(a.second, b.first) }
        val (from, to) = AMOUNT_PRESETS.first()
        assertEquals(listOf("Noodles", "Coffee", "Bun", "Market", "Shoes"), found(BillQuery(minCents = from * 100, maxCents = to * 100)))
    }

    /** Opened again, a filter from 12.50 was one from 12, and Confirm made it so. */
    @Test
    fun aFiltersAmountOpensAgainWithItsCents() {
        assertEquals("12.5", typedAmount(1_250, '.'))
        assertEquals("12,5", typedAmount(1_250, ','))
        assertEquals("200", typedAmount(20_000, ','))
        for (mark in charArrayOf('.', ',')) for (cents in listOf(1L, 1_250L, 20_000L, 123_456_789L)) {
            assertEquals(cents, Money.parse(typedAmount(cents, mark), mark))
        }
    }
}
