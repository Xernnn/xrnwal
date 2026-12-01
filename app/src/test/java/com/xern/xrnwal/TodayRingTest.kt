package com.xern.xrnwal

import com.xern.xrnwal.work.WidgetViews
import com.xern.xrnwal.work.WidgetViews.RingInk
import org.junit.Assert.assertEquals
import org.junit.Test

/** The Today widget's ring: its accent within today's allowance, ink past it, red once the month is over. */
class TodayRingTest {
    @Test
    fun withinTodaysAllowanceTheRingIsTheAccent() {
        assertEquals(RingInk.Accent, WidgetViews.ringInk(share = 0.6f, monthShare = 0.5f))
        assertEquals(RingInk.Accent, WidgetViews.ringInk(share = 1f, monthShare = 1f))
    }

    @Test
    fun pastTodaysAllowanceWithTheMonthStillWithinItsLimitTheRingIsInk() {
        assertEquals(RingInk.Ink, WidgetViews.ringInk(share = 1.4f, monthShare = 0.7f))
    }

    @Test
    fun onceTheMonthIsPastItsLimitTheRingIsRed() {
        // The month gone, today may spend nothing, so any spending fills the ring.
        assertEquals(RingInk.Over, WidgetViews.ringInk(share = 1.01f, monthShare = 1.2f))
        assertEquals(RingInk.Over, WidgetViews.ringInk(share = 0f, monthShare = 1.2f))
    }

    @Test
    fun exactlyTheMonthsLimitIsNotOverIt() {
        assertEquals(RingInk.Ink, WidgetViews.ringInk(share = 1.01f, monthShare = 1f))
    }
}
