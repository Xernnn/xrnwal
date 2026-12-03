package com.xern.xrnwal

import android.content.Intent
import com.xern.xrnwal.work.WidgetDay
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import java.time.ZoneId
import java.time.ZonedDateTime
import javax.xml.parsers.DocumentBuilderFactory

/** The widgets turn their day at midnight, not up to an hour later at their hourly redraw. */
class WidgetDayTest {
    private val sydney = ZoneId.of("Australia/Sydney")

    private fun at(zone: ZoneId, year: Int, month: Int, day: Int, hour: Int, minute: Int = 0) =
        ZonedDateTime.of(year, month, day, hour, minute, 0, 0, zone)

    @Test
    fun theWidgetsAreDrawnAgainAtTheNextLocalMidnight() {
        val midnight = at(sydney, 2026, 12, 4, 0).toInstant().toEpochMilli()
        assertEquals(midnight, WidgetDay.nextTurn(at(sydney, 2026, 12, 3, 23, 30)))
        assertEquals(midnight, WidgetDay.nextTurn(at(sydney, 2026, 12, 3, 0, 1)))
        // Drawn at midnight itself, the next turn is a day on.
        assertEquals(at(sydney, 2026, 12, 5, 0).toInstant().toEpochMilli(), WidgetDay.nextTurn(at(sydney, 2026, 12, 4, 0)))
        // The night the clocks go forward in Sydney (2 to 3 am) still turns at midnight.
        assertEquals(at(sydney, 2026, 10, 4, 0).toInstant().toEpochMilli(), WidgetDay.nextTurn(at(sydney, 2026, 10, 3, 22)))
        // Where the clocks skip midnight itself, as Chile's do in September, the day starts at one.
        val santiago = ZoneId.of("America/Santiago")
        assertEquals(
            at(santiago, 2026, 9, 6, 1).toInstant().toEpochMilli(),
            WidgetDay.nextTurn(at(santiago, 2026, 9, 5, 23)),
        )
    }

    @Test
    fun aChangedClockOrTimeZoneRedrawsTheWidgets() {
        val android = "http://schemas.android.com/apk/res/android"
        val manifest = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }.newDocumentBuilder()
            .parse(File("src/main/AndroidManifest.xml")).documentElement
        val receivers = manifest.getElementsByTagName("receiver")
        val receiver = (0 until receivers.length).map { receivers.item(it) as Element }
            .single { it.getAttributeNS(android, "name") == ".work.WidgetDayReceiver" }
        val actions = receiver.getElementsByTagName("action").let { list ->
            (0 until list.length).map { (list.item(it) as Element).getAttributeNS(android, "name") }
        }
        assertEquals(listOf(Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED), actions)
        assertTrue(WidgetDay.ACTION in WidgetDay.ACTIONS && actions.all { it in WidgetDay.ACTIONS })
    }
}
