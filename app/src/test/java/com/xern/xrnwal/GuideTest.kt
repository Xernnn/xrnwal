package com.xern.xrnwal

import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Guide
import com.xern.xrnwal.data.GuideMarks
import com.xern.xrnwal.data.GuideWallet
import com.xern.xrnwal.data.MemoryPrefs
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.ui.guidePictures
import java.io.File
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Guide's text (assets/guide.json): every page it names is there, every picture is drawn, and search finds what it should. */
class GuideTest {
    private val text = File("src/main/assets/guide.json").readText()
    private val guide = Guide.parse(text).onPhone()

    /** The routes ui/App.kt and ui/Holdings.kt give the app's pages, up to their arguments. */
    private val routes: Set<String> = listOf("App.kt", "Holdings.kt").flatMap { file ->
        Regex("""(?:composable|editRoute|idRoute)\(\s*"([^"?]+)""").findAll(File("src/main/java/com/xern/xrnwal/ui/$file").readText()).map { it.groupValues[1] }
    }.toSet()

    @Test
    fun thePhoneAndTheLaptopPageShareOneText() = assertEquals(File("../web/guide.json").readText(), text)

    @Test
    fun everyLinkOpensAPage() {
        val links = guide.chapters.flatMap { c -> c.steps.mapNotNull { it.`try`.phone } } + guide.features.flatMap { g -> g.items.mapNotNull { it.phone } }
        assertTrue(links.size > 80)
        for (link in links) assertTrue(link, link in setOf("add", "add:transfer", "tab:0", "tab:1", "tab:2") || link in routes)
    }

    @Test
    fun everyStepHasItsWordsAndAPicture() {
        for (chapter in guide.chapters) for (step in chapter.steps) {
            assertTrue(step.title, step.words.isNotBlank())
            if (step.pic == null) assertNotNull(step.title, step.icon) else assertTrue(step.pic!!, step.pic in guidePictures)
        }
        val used = guide.chapters.flatMap { c -> c.steps.mapNotNull { it.pic } }.toSet()
        assertEquals("pictures no step shows", emptySet<String>(), guidePictures.keys - used)
    }

    @Test
    fun chaptersAreNamedOnceAndTheLaptopsOwnAreLeftOut() {
        assertEquals(guide.chapters.size, guide.chapters.map { it.id }.toSet().size)
        assertTrue(guide.chapters.none { it.id == "analysis" })
        assertTrue(guide.chapters.any { it.id == "notices" })
        assertTrue(guide.features.flatMap { it.items }.all { it.phone != null })
    }

    @Test
    fun searchLooksThroughChaptersAndFeatures() {
        assertEquals(listOf("splitting"), guide.search("supermarket  SPLIT").chapters.map { it.id })
        assertTrue(guide.search("haptic").features.single().items.single().phone == "haptics")
        assertEquals(guide, guide.search("  "))
        guide.search("zzzz").let { assertTrue(it.chapters.isEmpty() && it.features.isEmpty()) }
    }

    @Test
    fun aChapterReadStaysTicked() {
        val prefs = MemoryPrefs()
        GuideMarks(prefs).finish("people")
        assertEquals(setOf("people", "tax"), GuideMarks(prefs).finish("tax"))
        assertEquals(setOf("people", "tax"), GuideMarks(prefs).done())
    }

    /** On any day, the first of a month and a leap day included, the pictures have what they point at. */
    @Test
    fun theMadeUpWalletIsWholeOnAnyDay() {
        for (day in listOf("2026-01-01", "2026-12-23", "2028-02-29", "2026-03-31").map(LocalDate::parse)) {
            val wallet = GuideWallet(day)
            val s = wallet.snapshot
            assertEquals(s.bills.size, s.bills.map { it.id }.toSet().size)
            assertTrue(s.bills.all { it.date <= day })
            val split = s.bills.first { it.id == GuideWallet.SPLIT }
            assertEquals(split.amountCents, s.partsOf(split.id).sumOf { it.amountCents })
            assertTrue(s.bills.filter { it.type == BillType.EXPENSE }.totals(s.allocations).expense > 0)
            assertEquals(3_000L, s.balance(s.people.first { it.id == GuideWallet.SAM }))
            assertTrue(wallet.withNotices.waiting.size == 2)
        }
    }
}
