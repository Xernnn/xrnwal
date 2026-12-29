package com.xern.xrnwal

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Nothing shows over the lock screen. A dialog or a menu is a window of its own above the page's, so one
 * left open (choosing an account, with every balance on it) stayed readable and usable over the PIN pad.
 */
class LockCoverTest {
    private val ui = File("src/main/java/com/xern/xrnwal/ui").listFiles()!!.filter { it.extension == "kt" }
    private fun source(name: String) = ui.first { it.name == name }.readText()

    @Test
    fun everyWindowOverThePagesIsOpenedThroughTheOnesTheLockCovers() {
        val window = Regex("""(?<!\w)(?:Dialog|BasicAlertDialog|AlertDialog|DatePickerDialog|TimePickerDialog|DropdownMenu|ExposedDropdownMenu|Popup|ModalBottomSheet)\(""")
        val raw = ui.filter { it.name != "Overlays.kt" }.flatMap { file ->
            file.readLines().filter { line -> !line.trimStart().startsWith("fun ") && window.containsMatchIn(line) }.map { "${file.name}: ${it.trim()}" }
        }
        assertEquals(emptyList<String>(), raw)
    }

    @Test
    fun theyAreLeftOutWhileItShows() {
        val overlays = source("Overlays.kt")
        val made = Regex("""@Composable\nfun (\w+)\((?s:.*?)(?=\n@Composable|\z)""").findAll(overlays).associate { it.groupValues[1] to it.value }
        assertEquals(setOf("AppDialog", "AppAlert", "AppMenu"), made.keys)
        made.forEach { (name, body) -> assertTrue(name, "LocalLockShown.current" in body) }
        assertTrue("the pages are told", "LocalLockShown provides lockShown" in source("App.kt"))
    }
}
