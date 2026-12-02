package com.xern.xrnwal

import com.xern.xrnwal.domain.DecimalMode
import com.xern.xrnwal.domain.MoneyFormat
import com.xern.xrnwal.domain.SeparatorStyle
import com.xern.xrnwal.ui.converted
import com.xern.xrnwal.ui.recurringProblem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** What the Recurring Transactions and Exchange Rate pages make of what is typed into them. */
class EntryCheckTest {
    @Test
    fun aRecurringTransferNeedsTwoDifferentAccounts() {
        // The add page refused one account at both ends; a rule took it and recorded a bill every month
        // that moved nothing.
        assertEquals("Choose two different accounts", recurringProblem(transfer = true, 5_000, null, 1, 1))
        assertNull(recurringProblem(transfer = true, 5_000, null, 1, 2))
        assertEquals("Please select an account", recurringProblem(transfer = true, 5_000, null, 1, null))
        assertEquals("Please enter amount", recurringProblem(transfer = true, 0, null, 1, 2))
        assertEquals("Please select a category", recurringProblem(transfer = false, 5_000, null, 1, null))
        assertNull("an expense on no account", recurringProblem(transfer = false, 5_000, 3, null, null))
        // An account deleted since: saving would record the dates it missed there.
        assertEquals("Please select an account", recurringProblem(transfer = true, 5_000, null, 1, 2, accountGone = true))
        assertEquals("Please select an account", recurringProblem(transfer = false, 5_000, 3, 1, null, accountGone = true))
    }

    private val dots = MoneyFormat(SeparatorStyle.DOT_COMMA, DecimalMode.ADAPTIVE)
    private val commas = MoneyFormat(SeparatorStyle.COMMA_DOT, DecimalMode.ADAPTIVE)

    /** One unit in AUD, the base. */
    private val rates = mapOf("AUD" to 1.0, "VND" to 0.00006, "USD" to 1.5)
    private fun rate(code: String) = rates.getValue(code)

    @Test
    fun theConverterReadsThousandsAsTheAddPageDoes() {
        // With dots for thousands, "1.000.000" dong converted to nothing and "1.000" dollars to one dollar's worth.
        assertEquals("60", converted("1.000.000", "VND", "AUD", ::rate, dots))
        assertEquals("16666666,67", converted("1.000", "AUD", "VND", ::rate, dots))
        assertEquals("15", converted("10", "USD", "AUD", ::rate, dots))
        assertEquals("1,5", converted("1", "USD", "AUD", ::rate, dots))
        assertEquals("1,5", converted("1,0", "USD", "AUD", ::rate, dots))
        // With commas for thousands, the other way round.
        assertEquals("1500", converted("1,000", "USD", "AUD", ::rate, commas))
        assertEquals("1.5", converted("1.0", "USD", "AUD", ::rate, commas))
        assertEquals("", converted("", "USD", "AUD", ::rate, dots))
        assertEquals("", converted("abc", "USD", "AUD", ::rate, dots))
    }
}
