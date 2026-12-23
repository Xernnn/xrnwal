package com.xern.xrnwal

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

/** The control centre's New bill tile: there for the system to bind, and no way past the app's lock. */
class BillTileTest {
    private val manifest = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/AndroidManifest.xml")).documentElement
    private val source = File("src/main/java/com/xern/xrnwal/work/BillTile.kt").readText()

    private fun all(tag: String) = manifest.getElementsByTagName(tag).let { list -> List(list.length) { list.item(it) as Element } }

    @Test
    fun onlyTheSystemCanBindTheTile() {
        val tile = all("service").single { it.getAttribute("android:name") == ".work.BillTile" }
        assertEquals("true", tile.getAttribute("android:exported"))
        assertEquals("android.permission.BIND_QUICK_SETTINGS_TILE", tile.getAttribute("android:permission"))
        assertEquals("android.service.quicksettings.action.QS_TILE", (tile.getElementsByTagName("action").item(0) as Element).getAttribute("android:name"))
        assertTrue(File("src/main/res/values/strings.xml").readText().contains("<string name=\"tile_new_bill\">New bill</string>"))
        assertTrue("it asks for no permission of its own", all("uses-permission").none { "QUICK_SETTINGS" in it.getAttribute("android:name") })
    }

    /** MainActivity draws its lock over every page, so what a tile opens has to be that, not a page or activity of its own. */
    @Test
    fun itOpensTheAddPageThroughTheActivityThatAsksForTheLock() {
        assertEquals(listOf("MainActivity"), Regex("""(\w+)::class\.java""").findAll(source).map { it.groupValues[1] }.toList())
        assertTrue("setAction(MainActivity.ACTION_ADD_BILL)" in source)
        assertTrue("a locked phone is unlocked first", "if (isLocked) unlockAndRun(" in source)
    }
}
