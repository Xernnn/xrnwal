package com.xern.xrnwal

import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.baseEstimate
import com.xern.xrnwal.data.knownRate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The base amount under a foreign one on the add page. */
class BaseEstimateTest {
    private val snapshot = Snapshot(rates = listOf(CurrencyRate("VND", 0.00006)))

    @Test
    fun aForeignAmountShowsWhatItIsInTheBaseAtTheBillsRate() {
        // ₫1.700.000 at 0.0000574739 dollars a dong: A$97.71.
        assertEquals(9_771L, baseEstimate("1700000", "VND", "AUD", 0.0000574739))
        // A sum is worked out, and one half typed counts as far as it goes.
        assertEquals(10_058L, baseEstimate("1700000+50000", "VND", "AUD", 0.0000574739))
        assertEquals(9_771L, baseEstimate("1700000+", "VND", "AUD", 0.0000574739))
        // Nothing in the base, before an amount, or with no rate to go by.
        assertNull(baseEstimate("1700000", "AUD", "AUD", 1.0))
        assertNull(baseEstimate("0", "VND", "AUD", 0.00006))
        assertNull(baseEstimate("1700000", "VND", "AUD", null))
        // Snapshot.rate counts a currency without a rate one to one, which would read ≈ A$1.700.000.
        assertEquals(0.00006, snapshot.knownRate("VND")!!, 0.0)
        assertNull(snapshot.knownRate("JPY"))
        assertEquals(1.0, snapshot.knownRate("AUD")!!, 0.0)
    }
}
