package com.xern.xrnwal

import com.xern.xrnwal.data.PhotoFiles
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.math.roundToInt

class PhotoTest {
    @Test
    fun theCameraWritesIntoAFolderTheFileProviderShares() {
        // FileProvider.getUriForFile throws for a file outside every path it is given.
        val paths = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/xml/file_paths.xml")).documentElement
        val caches = paths.getElementsByTagName("cache-path")
        val shared = (0 until caches.length).map { (caches.item(it) as Element).getAttribute("path").trimEnd('/') }
        assertTrue(shared.toString(), PhotoFiles.CAMERA_FOLDER in shared)
        // Bills' photos stay where they were.
        assertEquals("photos/", (paths.getElementsByTagName("files-path").item(0) as Element).getAttribute("path"))
    }

    /** The longest side a picture of [width] by [height] ends up with, decoded and scaled as a bill's photo is. */
    private fun kept(width: Int, height: Int): Int {
        val sample = PhotoFiles.sample(width, height)
        val decoded = maxOf(width, height) / sample
        return (decoded * PhotoFiles.scale(width / sample, height / sample)).roundToInt()
    }

    @Test
    fun aCameraPictureIsShrunkToThe1600PixelsAGalleryOneIs() {
        // A phone camera's 12 and 50 megapixel pictures, portrait and landscape.
        assertEquals(2, PhotoFiles.sample(4000, 3000))
        assertEquals(1600, kept(4000, 3000))
        assertEquals(1600, kept(3000, 4000))
        assertEquals(4, PhotoFiles.sample(8160, 6144))
        assertEquals(1600, kept(8160, 6144))
        // A small one is kept as it is, never enlarged.
        assertEquals(1, PhotoFiles.sample(1200, 900))
        assertEquals(1200, kept(1200, 900))
        assertEquals(1f, PhotoFiles.scale(0, 0))
    }

    /** The bill page held every pixel of a photo it draws the size of a finger. */
    @Test
    fun aPhotoDrawnSmallIsDecodedSmall() {
        // 34 dp on a phone of three pixels to a dp, of a receipt kept at 1600 by 1200.
        val sample = PhotoFiles.smallSample(1600, 1200, 102)
        assertEquals(8, sample)
        assertEquals("bytes held, 7,680,000 before", 120_000, (1600 / sample) * (1200 / sample) * 4)
        // Never less than it is drawn at, a long thin receipt's short side too, and a small one whole.
        assertEquals(2, PhotoFiles.smallSample(1600, 300, 102))
        assertEquals(1, PhotoFiles.smallSample(150, 150, 102))
        // One that can't be read has no size.
        assertEquals(1, PhotoFiles.smallSample(-1, -1, 102))
    }
}
