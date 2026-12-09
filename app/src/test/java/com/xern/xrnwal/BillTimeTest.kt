package com.xern.xrnwal

import com.xern.xrnwal.ui.minuteStops
import org.junit.Assert.assertEquals
import org.junit.Test

/** The time of a bill: the minute wheel's quarters. */
class BillTimeTest {
    @Test
    fun theMinuteWheelStepsByQuarters() {
        assertEquals(listOf(0, 15, 30, 45), minuteStops(0))
        assertEquals(listOf(0, 15, 30, 45), minuteStops(45))
    }

    @Test
    fun aTimeOffTheQuartersKeepsItsMinuteInPlace() {
        // A bill entered at 12:41 opens on 41, between 30 and 45, and turns on to the quarters from there.
        assertEquals(listOf(0, 15, 30, 41, 45), minuteStops(41))
        assertEquals(listOf(0, 3, 15, 30, 45), minuteStops(3))
        assertEquals(listOf(0, 15, 30, 45, 59), minuteStops(59))
    }
}
