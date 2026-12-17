package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AppDao
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.HoldingDao
import com.xern.xrnwal.data.IdMaker
import com.xern.xrnwal.data.Ids
import com.xern.xrnwal.data.SubscriptionDao
import com.xern.xrnwal.data.TaxDao
import com.xern.xrnwal.data.ViewDao
import com.xern.xrnwal.data.Holding
import com.xern.xrnwal.data.Lot
import com.xern.xrnwal.data.SavedView
import com.xern.xrnwal.data.Subscription
import com.xern.xrnwal.data.TaxKind
import androidx.room.Insert
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.InvocationHandler
import java.lang.reflect.Method
import java.lang.reflect.Modifier
import java.lang.reflect.Proxy
import java.time.Instant
import java.util.Collections
import kotlin.concurrent.thread

class IdsTest {
    private val epoch = Instant.parse("2026-01-01T00:00:00Z").toEpochMilli()

    @Test
    fun anIdIsTheMillisecondsSince2026TimesOneHundredAndTwentyEightPlusTheRandomPart() {
        assertEquals(epoch, IdMaker.EPOCH_MILLIS)
        val day = 86_400_000L
        assertEquals(day * 128 + 5, IdMaker(clock = { epoch + day }, random = { 5 }).next())
        val later = Instant.parse("2026-12-17T03:00:00Z").toEpochMilli()
        assertEquals((later - epoch) * 128 + 77, IdMaker(clock = { later }, random = { 77 }).next())
    }

    @Test
    fun idsAreUniqueAndIncreaseEvenWithinOneMillisecondOrWhenTheClockGoesBack() {
        var now = Instant.parse("2026-12-17T03:00:00Z").toEpochMilli()
        var nextRandom = 127
        val maker = IdMaker(clock = { now }, random = { nextRandom })
        val first = maker.next()
        nextRandom = 0
        val second = maker.next()
        assertEquals("the same millisecond, a smaller random part: one past the last", first + 1, second)
        now -= 60_000
        nextRandom = 64
        val third = maker.next()
        assertEquals("a clock set back gives no id given before", second + 1, third)
        now += 3_600_000
        nextRandom = 3
        val fourth = maker.next()
        assertEquals((now - epoch) * 128 + 3, fourth)
        val many = (1..10_000).map { maker.next() }
        assertEquals(many.size, many.toSet().size)
        assertEquals(many, many.sorted())
        assertTrue(many.first() > fourth)
    }

    @Test
    fun aCenturyOfIdsStaysBelowTwoToTheFortyNinth() {
        val century = Instant.parse("2126-01-01T00:00:00Z").toEpochMilli()
        val id = IdMaker(clock = { century }, random = { 127 }).next()
        assertTrue(id < (1L shl 49))
        // Every one is a whole number JavaScript keeps exactly, so the laptop page reads it back the same.
        assertTrue(id < (1L shl 53))
    }

    @Test
    fun noIdEverMeetsOneRoomCountedUpBeforeEvenWithAClockBefore2026() {
        val wrong = IdMaker(clock = { Instant.parse("2001-01-01T00:00:00Z").toEpochMilli() }, random = { 9 })
        val ids = (1..1_000).map { wrong.next() }
        assertTrue(ids.all { it >= IdMaker.FLOOR })
        assertEquals(ids.size, ids.toSet().size)
        // Room's counter starts at 1; a wallet would need four billion rows to reach the floor.
        assertTrue(IdMaker.FLOOR > 4_000_000_000L)
        val real = Ids.next()
        assertTrue(real > IdMaker.FLOOR)
    }

    @Test
    fun idsMadeOnSeveralThreadsAtOnceAreNeverTheSame() {
        val maker = IdMaker()
        val made = Collections.synchronizedList(ArrayList<Long>())
        (1..8).map { thread { repeat(2_000) { made += maker.next() } } }.forEach { it.join() }
        assertEquals(16_000, made.toSet().size)
    }

    /** A DAO whose Room writes ([Insert]) only record what they were given, its own saves running as written. */
    private inline fun <reified T> recording(written: MutableList<Any>): T = Proxy.newProxyInstance(
        T::class.java.classLoader,
        arrayOf(T::class.java),
    ) { proxy, method, args ->
        if (method.isDefault) {
            // Java 16's InvocationHandler.invokeDefault, which the Android stubs tests compile against lack.
            INVOKE_DEFAULT.invoke(null, proxy, method, args.orEmpty())
        } else {
            val value = args!!.first()
            if (value is List<*>) written.addAll(value.filterNotNull()) else written += value
            if (method.returnType == Void.TYPE) null else 1L
        }
    } as T

    private companion object {
        val INVOKE_DEFAULT: Method =
            InvocationHandler::class.java.getMethod("invokeDefault", Any::class.java, Method::class.java, Array<Any>::class.java)
    }

    @Test
    fun everyNewRowThePhoneSavesTakesANewIdAndEveryRowWithOneKeepsIt() = runBlocking {
        val written = ArrayList<Any>()
        val dao = recording<AppDao>(written)
        val bill = Bill(ledgerId = 1, type = BillType.EXPENSE, amountCents = 100, currency = "AUD", atMillis = 0, offsetSeconds = 0)
        val newId = dao.put(bill)
        assertTrue(newId > IdMaker.FLOOR)
        assertEquals(newId, (written.last() as Bill).id)
        assertEquals(7L, dao.put(bill.copy(id = 7)))
        assertEquals(7L, (written.last() as Bill).id)
        dao.putCategories(listOf(Category(type = 0, name = "Food", icon = "x"), Category(id = 3, type = 0, name = "Rent", icon = "y")))
        val (made, kept) = written.takeLast(2).map { (it as Category).id }
        assertTrue(made > newId)
        assertEquals(3L, kept)
        dao.putAccount(Account(name = "Cash"), emptyList(), emptyList())
        assertTrue((written.last() as Account).id > made)

        val more = ArrayList<Any>()
        assertTrue(recording<HoldingDao>(more).put(Holding(name = "Shares")) > made)
        assertTrue(recording<HoldingDao>(more).put(Lot(holdingId = 1, epochDay = 0, units = "1", cents = 1)) > made)
        assertTrue(recording<SubscriptionDao>(more).put(Subscription(key = "k", name = "Music")) > made)
        assertTrue(recording<TaxDao>(more).put(TaxKind(name = "Work")) > made)
        assertTrue(recording<ViewDao>(more).put(SavedView(name = "By month")) > made)
        assertEquals(5, more.size)
    }

    /**
     * No way to write a row with an id bypasses [Ids]: every Room write of a table keyed by an id is
     * named insert, for the saves to write through, and none of those saves is left to Room.
     */
    @Test
    fun everySaveOfATableKeyedByAnIdGoesThroughTheIds() {
        val keyed = listOf(AppDao::class.java, HoldingDao::class.java, SubscriptionDao::class.java, TaxDao::class.java, ViewDao::class.java)
        val unkeyed = setOf("CurrencyRate", "BillTag", "Valuation", "Price", "BillPart", "BillShare")
        for (dao in keyed) {
            for (method in dao.methods.filter { it.isAnnotationPresent(Insert::class.java) }) {
                val row = method.genericParameterTypes.first().typeName.substringAfterLast('.').substringBefore('>').removeSuffix(">")
                if (row in unkeyed) continue
                assertTrue("${dao.simpleName}.${method.name}($row) is written by Room directly", method.name.startsWith("insert"))
            }
            for (method in dao.methods.filter { it.name.startsWith("put") }) {
                val row = method.genericParameterTypes.first().typeName.substringAfterLast('.').substringBefore('>').removeSuffix(">")
                if (row in unkeyed) continue
                assertTrue("${dao.simpleName}.${method.name}($row) is left to Room", !Modifier.isAbstract(method.modifiers))
            }
        }
    }
}
