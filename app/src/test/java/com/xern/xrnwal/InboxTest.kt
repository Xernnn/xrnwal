package com.xern.xrnwal

import com.xern.xrnwal.data.Inbox
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** A file another app shares to be imported. */
class InboxTest {
    private val folder = Files.createTempDirectory("inbox").toFile().apply { deleteOnExit() }
    private val target = Inbox.file(folder)
    private fun kept() = target.parentFile!!.list()!!.toList()

    @Test
    fun aSharedFileIsKeptByteForByte() {
        val file = ByteArray(200_000) { (it % 251).toByte() }
        assertTrue(Inbox.keep(file.inputStream(), target))
        assertTrue(file.contentEquals(target.readBytes()))
        assertEquals(listOf("received.csv"), kept())
    }

    /** Any app can share one: it was written on until the phone was full, then read whole at each Import page. */
    @Test
    fun anEndlessOneIsTurnedDownAndWhatWaitedStays() {
        assertTrue(Inbox.keep("Date,Amount".byteInputStream(), target))
        var given = 0L
        val endless = object : InputStream() {
            override fun read(): Int = 0
            override fun read(b: ByteArray, off: Int, len: Int): Int = len.also { given += it; check(given < 100_000_000) { "read on" } }
        }
        assertFalse(Inbox.keep(endless, target))
        assertTrue("$given", given <= Inbox.MOST_BYTES + 1024 * 1024)
        assertEquals("Date,Amount", target.readText())
        assertEquals(listOf("received.csv"), kept())
    }

    /** The app closed, or the other one stopped, halfway: half a file was read as all of it. */
    @Test
    fun oneCutShortIsNotTakenForTheFile() {
        val broken = object : InputStream() {
            private var left = 3
            override fun read(): Int = -1
            override fun read(b: ByteArray, off: Int, len: Int): Int = if (left-- > 0) len else throw IOException("gone")
        }
        assertThrows(IOException::class.java) { Inbox.keep(broken, target) }
        assertFalse(target.exists())
        assertEquals(emptyList<String>(), kept())
    }
}
