package com.xern.xrnwal

import com.xern.xrnwal.work.WidgetViews
import com.xern.xrnwal.work.WidgetViews.Box
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The red line the Month widget lays over its bar once the month's spending passes its limit. */
class MonthBarTest {
    /** The bar as it is drawn at one pixel a dp: 16 thick, from 3 to 341, inside a chart 18 tall. */
    private val bar = Box(left = 3f, top = 1f, right = 341f, bottom = 17f)
    private val length = bar.right - bar.left

    private fun line(share: Float) = WidgetViews.overLine(share, bar)

    @Test
    fun underTheBudgetThereIsNoRedLine() {
        assertNull(line(0f))
        assertNull(line(0.8f))
    }

    @Test
    fun spendingExactlyTheBudgetIsNotOverIt() {
        assertNull(line(1f))
    }

    @Test
    fun twentyPercentOverRunsAcrossTheFirstFifthOfTheBar() {
        val red = line(1.2f)!!
        assertEquals(bar.left + length * 0.2f, red.right, 0.01f)
        // Thinner than the bar and centred on it, so the full bar still shows above and below it.
        assertEquals(6f, red.bottom - red.top, 0.01f)
        assertEquals((bar.top + bar.bottom) / 2, (red.top + red.bottom) / 2, 0.01f)
        // Its round end sits inside the bar's, as far in from the left as from the top.
        assertEquals(red.top - bar.top, red.left - bar.left, 0.01f)
    }

    @Test
    fun threeHundredPercentOverRunsTheWholeBarAndNoFurther() {
        val red = line(4f)!!
        assertEquals(bar.left + 5f, red.left, 0.01f)
        assertEquals(bar.right - 5f, red.right, 0.01f)
    }

    @Test
    fun aCentOverStillShowsAsADot() {
        val red = line(1.0001f)!!
        assertTrue(red.right - red.left >= red.bottom - red.top)
    }
}
