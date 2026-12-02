package com.xern.xrnwal

import com.xern.xrnwal.ui.recurringProblem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** What the Recurring Transactions page makes of what is typed into it. */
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
    }

}
