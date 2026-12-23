package com.xern.xrnwal

import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.ui.Fmt
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The eye on Accounts covers Home, Calendar and Reports as well. */
class EyeTest {
    @Test
    fun aCoveredPageWritesNoAmount() {
        val f = Fmt(Settings(), hidden = true)
        assertEquals(List(4) { "****" }, listOf(f.money(123_456), f.money(-1, "USD"), f.signed(123_456), f.plain(-123_456)))
        assertEquals("a chart's scale and bars", "", f.onChart(123_456))
    }

    @Test
    fun anOpenOneWritesThemAll() {
        val f = Fmt(Settings())
        assertTrue(listOf(f.money(123_456), f.signed(123_456), f.plain(123_456)).all { "234" in it })
        assertEquals("1.2k", f.onChart(123_456))
        // What is typed is read alike under the eye.
        assertEquals(f.parse("12.5"), Fmt(Settings(), hidden = true).parse("12.5"))
    }

    private fun source(name: String) = File("src/main/java/com/xern/xrnwal/ui/$name").readText()

    @Test
    fun homeCalendarAndReportsAreUnderIt() {
        for ((file, page) in listOf("Home.kt" to "HomeScreen", "Home.kt" to "CalendarScreen", "Reports.kt" to "ReportsScreen")) {
            assertTrue(page, "fun $page() = UnderTheEye {" in source(file))
        }
    }

    /** A chart writes its figures past the text the rest of the page uses, so each has to ask. */
    @Test
    fun theirChartsWriteFiguresOnlyThroughIt() {
        val charts = source("Charts.kt")
        assertEquals("only where it is made", 1, Regex("""\bcompact\(""").findAll(charts).count())
        assertTrue(Regex("""val text = if \(f\.hidden\) "" else""").containsMatchIn(source("Reports.kt")))
    }
}
