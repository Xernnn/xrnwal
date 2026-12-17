package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.DayAnswer
import com.xern.xrnwal.data.Holding
import com.xern.xrnwal.data.HoldingKind
import com.xern.xrnwal.data.Lot
import com.xern.xrnwal.data.RateCache
import com.xern.xrnwal.data.RatePoint
import com.xern.xrnwal.data.RateRules
import com.xern.xrnwal.data.RateServer
import com.xern.xrnwal.data.RateSource
import com.xern.xrnwal.data.Rates
import com.xern.xrnwal.data.SeriesAnswer
import com.xern.xrnwal.data.ServerFailure
import com.xern.xrnwal.data.ServerLogin
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.TypedRate
import com.xern.xrnwal.data.Valuation
import com.xern.xrnwal.data.WorthKind
import com.xern.xrnwal.data.lotBill
import com.xern.xrnwal.data.netWorth
import com.xern.xrnwal.data.rateOn
import com.xern.xrnwal.data.worth
import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.ui.percentText
import com.xern.xrnwal.ui.rateTicks
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.ServerSocket
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.Collections
import kotlin.concurrent.thread

/**
 * Each day's exchange rate on the phone (docs/next.md part 2, data/Rates.kt): what the server said kept
 * and asked again only when needed, the editor's rate, the daily update leaving rates typed by hand
 * alone, net worth and lots at each day's rate, and a currency's chart. Nothing here reaches past a
 * made-up server on this machine.
 */
class RatesTest {
    private val today = LocalDate.of(2026, 12, 17)
    private fun day(back: Long) = today.minusDays(back)
    private var server: TinyServer? = null

    @After
    fun close() {
        server?.close()
    }

    // ---- what the server said ----

    @Test
    fun `a day's answer holds from the day it is from to the day asked, and no further`() {
        val cache = RateCache("AUD")
        assertTrue(cache.take(DayAnswer(day(0), day(2), "AUD", mapOf("USD" to 1.52, "VND" to 0.0000588, "AUD" to 1.0))))
        assertEquals(1.52, cache.rateOn("USD", day(0))!!, 0.0)
        assertEquals(1.52, cache.rateOn("USD", day(2))!!, 0.0)
        assertEquals(0.0000588, cache.rateOn("VND", day(1))!!, 0.0)
        assertNull(cache.rateOn("USD", day(3)))
        assertNull(cache.rateOn("USD", today.plusDays(1)))
        assertNull(cache.rateOn("EUR", day(0)))
        assertEquals(1.0, cache.rateOn("AUD", day(400))!!, 0.0)
        // Another base's answer isn't this one's.
        assertFalse(cache.take(DayAnswer(day(0), day(0), "USD", mapOf("AUD" to 0.66))))
        assertNull(cache.rateOn("AUD", day(0))?.takeIf { it != 1.0 })
    }

    @Test
    fun `a series covers its whole span, a day between two kept days taking the earlier one's rate`() {
        val cache = RateCache("AUD")
        val points = listOf(RatePoint(day(30), 1.4), RatePoint(day(20), 1.5), RatePoint(day(10), 1.6))
        assertTrue(cache.take(SeriesAnswer("USD", "AUD", day(30), day(0), points)))
        assertEquals(1.4, cache.rateOn("USD", day(25))!!, 0.0)
        assertEquals(1.5, cache.rateOn("USD", day(20))!!, 0.0)
        assertEquals(1.6, cache.rateOn("USD", day(0))!!, 0.0)
        assertNull(cache.rateOn("USD", day(31)))
        // A span starting before the first kept day doesn't know the days before it.
        cache.take(SeriesAnswer("EUR", "AUD", day(60), day(40), listOf(RatePoint(day(50), 1.7))))
        assertNull(cache.rateOn("EUR", day(55)))
        assertEquals(1.7, cache.rateOn("EUR", day(45))!!, 0.0)
        assertNull(cache.rateOn("EUR", day(39)))
        // Joined with a day's answer that touches it.
        cache.take(DayAnswer(day(39), day(40), "AUD", mapOf("EUR" to 1.71)))
        assertEquals(1.71, cache.rateOn("EUR", day(39))!!, 0.0)
        assertEquals(1.7, cache.rateOn("EUR", day(41))!!, 0.0)
    }

    /** A made-up server: [days] answers GET /rates, [seriesOf] GET /rates/series; each call counted. */
    private class FakeSource(
        val days: (LocalDate, Collection<String>, String) -> DayAnswer? = { d, codes, base -> DayAnswer(d, d, base, codes.associateWith { 1.5 }) },
        val seriesOf: (String, LocalDate, LocalDate, String) -> SeriesAnswer = { code, from, to, base -> SeriesAnswer(code, base, from, to, listOf(RatePoint(from, 1.4), RatePoint(to, 1.6))) },
    ) : RateSource {
        val asked = Collections.synchronizedList(mutableListOf<String>())
        override fun day(day: LocalDate, codes: Collection<String>, base: String): DayAnswer? {
            asked += "day $day ${codes.joinToString(",")} $base"
            return days(day, codes, base)
        }

        override fun series(code: String, from: LocalDate, to: LocalDate, base: String): SeriesAnswer {
            asked += "series $code $from $to $base"
            return seriesOf(code, from, to, base)
        }
    }

    @Test
    fun `the phone asks its server once for what it lacks, and not again soon after finding nothing`() = runBlocking {
        var settings = Settings(baseCurrency = "AUD", ratesAuto = true, ratesManual = "VND")
        var clock = 1_000_000L
        val source = FakeSource(days = { d, codes, base ->
            when (d) {
                day(5) -> null
                day(6) -> throw ServerFailure(0)
                else -> DayAnswer(d, d, base, codes.associateWith { 1.5 })
            }
        })
        val rates = Rates({ settings }, { source }, now = { clock })
        val before = rates.version.value
        assertTrue(rates.ensureDay(day(1), listOf("USD"), listOf("USD", "VND", "EUR")))
        assertEquals(listOf("day ${day(1)} USD,VND,EUR AUD"), source.asked)
        assertEquals(1.5, rates.rateOn("USD", day(1))!!, 0.0)
        assertTrue(rates.version.value > before)
        // Known now: not asked again. The base and a currency kept by hand are never asked about.
        assertFalse(rates.ensureDay(day(1), listOf("USD", "EUR")))
        assertFalse(rates.ensureDay(day(2), listOf("AUD", "VND")))
        assertEquals(1, source.asked.size)
        // Nothing kept by then, or no answer: not again for five minutes.
        assertFalse(rates.ensureDay(day(5), listOf("USD")))
        assertFalse(rates.ensureDay(day(6), listOf("USD")))
        assertFalse(rates.ensureDay(day(5), listOf("USD")))
        assertEquals(3, source.asked.size)
        clock += Rates.MISS_WAIT_MILLIS
        rates.ensureDay(day(5), listOf("USD"))
        assertEquals(4, source.asked.size)
        // The server's rate of a day for a currency that follows it; none for one kept by hand.
        assertEquals(1.5, rates.serverRateOn("USD", day(1))!!, 0.0)
        assertNull(rates.serverRateOn("VND", day(1)))
        settings = settings.copy(ratesAuto = false)
        assertNull(rates.serverRateOn("USD", day(1)))
        assertFalse(rates.ensureDay(day(3), listOf("USD")))
        assertEquals(4, source.asked.size)
        // Another base starts afresh.
        settings = settings.copy(ratesAuto = true, baseCurrency = "USD")
        assertNull(rates.rateOn("USD", day(1))?.takeIf { it != 1.0 })
        assertNull(rates.rateOn("EUR", day(1)))
    }

    @Test
    fun `with no login nothing is asked and every rate is the copy's`() = runBlocking {
        var calls = 0
        val rates = Rates({ Settings(baseCurrency = "AUD") }, { calls++; null }, signedIn = { false })
        assertFalse(rates.connected)
        assertFalse(rates.ensureDay(day(1), listOf("USD")))
        assertNull(rates.today(today, listOf("USD"), "AUD"))
        assertNull(rates.series("USD", day(30), today))
        assertNull(rates.rateOn("USD", today))
        assertEquals(1.52, rates.billRate("USD", day(3), { 1.52 }), 0.0)
        assertEquals(3, calls)
    }

    @Test
    fun `a currency's series is kept for its days, and holdings ask once for theirs`() = runBlocking {
        val source = FakeSource()
        val rates = Rates({ Settings(baseCurrency = "AUD", ratesManual = "VND") }, { source })
        val points = rates.series("USD", day(30), today)!!
        assertEquals(listOf(RatePoint(day(30), 1.4), RatePoint(today, 1.6)), points)
        assertEquals(1.4, rates.rateOn("USD", day(1))!!, 0.0)
        val s = Snapshot(
            holdings = listOf(
                Holding(id = 1, name = "House", kind = HoldingKind.PROPERTY, currency = "EUR"),
                Holding(id = 2, name = "Fund", currency = "AUD"),
                Holding(id = 3, name = "Land", kind = HoldingKind.PROPERTY, currency = "VND"),
                Holding(id = 4, name = "Empty", currency = "JPY"),
            ),
            valuations = listOf(Valuation(1, day(100).toEpochDay(), 100), Valuation(3, day(100).toEpochDay(), 100)),
            lots = listOf(Lot(holdingId = 2, epochDay = day(50).toEpochDay(), units = "1", cents = 100)),
        )
        source.asked.clear()
        assertTrue(rates.ensureHoldings(s, today))
        // Only the euro: the fund is in the base, the land kept by hand, and nothing is held in yen yet.
        assertEquals(listOf("series EUR ${day(100)} $today AUD"), source.asked)
        assertFalse(rates.ensureHoldings(s, today))
        assertEquals(1, source.asked.size)
    }

    // ---- the server ----

    @Test
    fun `an answer's rate that is not a number above 0 is left out, and a broken answer is none`() {
        val day = RateServer.parseDay(
            """{"day":"2026-12-17","from":"2026-12-16","base":"AUD","rates":{"USD":1.52,"VND":0.0000588,"ZERO":0,"BELOW":-2,"TEXT":"1.5","HUGE":1e400}}""",
        )!!
        assertEquals(DayAnswer(day(0), day(1), "AUD", mapOf("USD" to 1.52, "VND" to 0.0000588)), day)
        assertNull(RateServer.parseDay("""{"error":"no rates for AUD kept on or before that day"}"""))
        assertNull(RateServer.parseDay("""{"day":"2026-12-15","from":"2026-12-16","base":"AUD","rates":{}}"""))
        assertNull(RateServer.parseDay("not json"))
        val series = RateServer.parseSeries(
            """{"code":"USD","base":"AUD","from":"2026-12-01","to":"2026-12-17","rates":[{"day":"2026-12-02","rate":1.5},{"day":"2026-11-30","rate":1.4},{"day":"2026-12-03","rate":0},{"day":"x","rate":1}]}""",
        )!!
        assertEquals(SeriesAnswer("USD", "AUD", LocalDate.of(2026, 12, 1), today, listOf(RatePoint(LocalDate.of(2026, 12, 2), 1.5))), series)
    }

    @Test
    fun `the phone asks only its own server, signed in as sync is, and a missing day is none`() {
        val body = """{"day":"2026-12-17","from":"2026-12-17","base":"AUD","rates":{"USD":1.52}}"""
        val series = """{"code":"USD","base":"AUD","from":"2026-12-16","to":"2026-12-17","rates":[{"day":"2026-12-16","rate":1.5}]}"""
        val at = TinyServer { path ->
            when {
                path.startsWith("/rates/series") -> "200 OK" to series
                path.contains("day=2026-12-01") -> "404 Not Found" to """{"error":"none"}"""
                path.contains("day=2026-12-02") -> "401 Unauthorized" to ""
                else -> "200 OK" to body
            }
        }.also { server = it }
        val phone = RateServer(ServerLogin(at.address, "alex", "pw"))
        assertEquals(1.52, phone.day(today, listOf("USD", "VND"), "AUD")!!.rates["USD"]!!, 0.0)
        assertNull(phone.day(LocalDate.of(2026, 12, 1), listOf("USD"), "AUD"))
        assertEquals(401, assertThrows(ServerFailure::class.java) { phone.day(LocalDate.of(2026, 12, 2), listOf("USD"), "AUD") }.status)
        assertEquals(1, phone.series("USD", day(1), today, "AUD").points.size)
        assertEquals(
            listOf(
                "/rates?day=2026-12-17&codes=USD%2CVND&base=AUD",
                "/rates?day=2026-12-01&codes=USD&base=AUD",
                "/rates?day=2026-12-02&codes=USD&base=AUD",
                "/rates/series?code=USD&from=2026-12-16&to=2026-12-17&base=AUD",
            ),
            at.requests.map { it.path },
        )
        assertTrue(at.requests.all { it.headers["authorization"] == "Basic YWxleDpwdw==" })
        // A device login goes as a bearer token.
        val token = "xrndev_0a1b2c3d_" + "A".repeat(40) + "b-_"
        RateServer(ServerLogin(at.address, "", token)).day(today, listOf("USD"), "AUD")
        assertEquals("Bearer $token", at.requests.last().headers["authorization"])
    }

    @Test
    fun `a server that can't be reached is a failure, not an answer`() {
        val closed = ServerSocket(0).let { val port = it.localPort; it.close(); port }
        val phone = RateServer(ServerLogin("http://127.0.0.1:$closed", "alex", "pw"))
        assertEquals(0, assertThrows(ServerFailure::class.java) { phone.day(today, listOf("USD"), "AUD") }.status)
    }

    // ---- the rules ----

    @Test
    fun `the phone updates once on each day it is used, and never while Automatic is off`() {
        val zone = ZoneId.of("Pacific/Guam")
        val now = today.atTime(9, 0).atZone(zone).toInstant().toEpochMilli()
        val settings = Settings(ratesAuto = true)
        assertTrue(RateRules.dueOnPhone(settings, now, zone))
        assertTrue(RateRules.dueOnPhone(settings.copy(ratesUpdatedAt = now - 10 * 3600_000), now, zone), "yesterday evening")
        assertFalse(RateRules.dueOnPhone(settings.copy(ratesUpdatedAt = now - 8 * 3600_000), now, zone), "after midnight here")
        assertFalse(RateRules.dueOnPhone(settings.copy(ratesAuto = false), now, zone))
        // Days are the phone's own: in UTC both times are on the 16th.
        assertFalse(RateRules.dueOnPhone(settings.copy(ratesUpdatedAt = now - 10 * 3600_000), now, ZoneOffset.UTC), "the same day in UTC")
    }

    private fun assertTrue(value: Boolean, why: String) = assertTrue(why, value)
    private fun assertFalse(value: Boolean, why: String) = assertFalse(why, value)

    @Test
    fun `the daily update leaves the rates typed by hand as they are`() {
        val rows = listOf(CurrencyRate("USD", 1.52, 0), CurrencyRate("VND", 0.0000588, 1), CurrencyRate("EUR", 1.65, 2), CurrencyRate("JPY", 0.01, 3))
        val answer = mapOf("USD" to 1.53, "VND" to 0.00006, "EUR" to 1.65, "JPY" to 0.0)
        assertEquals(listOf(CurrencyRate("USD", 1.53, 0)), RateRules.updated(rows, answer, setOf("VND")))
        assertEquals(emptyList<CurrencyRate>(), RateRules.updated(rows, answer, setOf("USD", "VND")))
        assertEquals("EUR,USD,VND", RateRules.withManual("VND,USD", "EUR", true))
        assertEquals("VND", RateRules.withManual("VND,USD", "USD", false))
        assertEquals("", RateRules.withManual("USD", "USD", false))
        assertEquals("USD", RateRules.withManual("", "USD", true))
        assertTrue(RateRules.automatic(Settings(ratesManual = "VND"), "USD"))
        assertFalse(RateRules.automatic(Settings(ratesManual = "VND"), "VND"))
        assertFalse(RateRules.automatic(Settings(ratesAuto = false), "USD"))
    }

    @Test
    fun `the editor's rate - the day's, a typed one through a change of day, a saved bill's own on its day`() {
        val server = mapOf("USD" to 1.5, "EUR" to 1.7)
        val serverRateOf = { code: String, d: LocalDate ->
            server[code]?.takeIf { d > day(30) }?.let { it + (d.toEpochDay() - today.toEpochDay()) / 100.0 }
        }
        val copy = mapOf("USD" to 1.52, "EUR" to 1.66, "VND" to 0.0000588)
        fun rate(currency: String, d: LocalDate, typed: TypedRate? = null, basis: Bill? = null, basisDay: LocalDate? = null) =
            RateRules.editorRate(currency, d, "AUD", typed, basis, basisDay, serverRateOf) { copy.getValue(it) }
        // A new bill takes its day's rate, and another day's when moved; the copy's where the server has none.
        assertEquals(1.5, rate("USD", today), 1e-12)
        assertEquals(1.4, rate("USD", day(10)), 1e-12)
        assertEquals(1.52, rate("USD", day(40)), 0.0)
        assertEquals(0.0000588, rate("VND", today), 0.0)
        assertEquals(1.0, rate("AUD", day(10)), 0.0)
        // A typed rate stays through a change of day, and goes with a change of currency.
        val typed = TypedRate("USD", 1.45)
        assertEquals(1.45, rate("USD", today, typed), 0.0)
        assertEquals(1.45, rate("USD", day(10), typed), 0.0)
        assertEquals(1.7, rate("EUR", today, typed), 1e-12)
        // A saved bill keeps its own while on its day and in its currency; moved, it takes the new day's.
        val basis = Bill(ledgerId = 1, type = BillType.EXPENSE, amountCents = 100, currency = "USD", rate = 1.33, atMillis = 0)
        assertEquals(1.33, rate("USD", day(3), basis = basis, basisDay = day(3)), 0.0)
        assertEquals(1.48, rate("USD", day(2), basis = basis, basisDay = day(3)), 1e-12)
        assertEquals(1.67, rate("EUR", day(3), basis = basis, basisDay = day(3)), 1e-12)
        assertEquals(1.45, rate("USD", day(2), typed, basis, day(3)), 0.0)
        // Moved to a day the server can't give, or in a currency kept by hand, it keeps its own.
        assertEquals(1.33, rate("USD", day(50), basis = basis, basisDay = day(3)), 0.0)
        val dong = basis.copy(currency = "VND", rate = 0.00006)
        assertEquals(0.00006, rate("VND", day(1), basis = dong, basisDay = day(3)), 0.0)
    }

    @Test
    fun `a bill's rate on the phone comes from what the server said, for a currency that follows it`() = runBlocking {
        var settings = Settings(baseCurrency = "AUD", ratesManual = "VND")
        val source = FakeSource(days = { d, codes, base -> DayAnswer(d, d, base, codes.associateWith { if (it == "USD") 1.49 else 0.00006 }) })
        val rates = Rates({ settings }, { source })
        val rates0 = mapOf("USD" to 1.52, "VND" to 0.0000588)
        val copy = { code: String -> rates0.getValue(code) }
        assertEquals(1.52, rates.billRate("USD", day(4), copy), 0.0)
        rates.ensureDay(day(4), listOf("USD", "VND"))
        assertEquals(1.49, rates.billRate("USD", day(4), copy), 0.0)
        assertEquals(0.0000588, rates.billRate("VND", day(4), copy), 0.0)
        settings = settings.copy(ratesAuto = false)
        assertEquals(1.52, rates.billRate("USD", day(4), copy), 0.0)
    }

    // ---- net worth and lots at each day's rate ----

    private val zone = ZoneId.systemDefault()

    @Test
    fun `net worth values each past month's holdings at that month's rate, and the copy's without one`() {
        val house = Holding(id = 1, name = "House", kind = HoldingKind.PROPERTY, currency = "USD")
        val plain = Snapshot(
            accounts = listOf(Account(id = 1, name = "Everyday", openingCents = 100_000)),
            rates = listOf(CurrencyRate("USD", 1.52)),
            holdings = listOf(house),
            valuations = listOf(Valuation(1, day(180).toEpochDay(), 50_000_000), Valuation(1, day(10).toEpochDay(), 52_000_000)),
        )
        val property = WorthKind.ofHolding(HoldingKind.PROPERTY)
        assertEquals(1.52, plain.rateOn("USD", day(100)), 0.0)
        assertEquals(Money.convert(50_000_000, 1.52), plain.worth(day(100)).byKind[property])
        // The dollar at A$1.40 until two months ago, A$1.60 since.
        val byDay = { code: String, d: LocalDate -> if (code != "USD") null else if (d < day(60)) 1.4 else 1.6 }
        val s = plain.copy(dayRates = byDay)
        assertEquals(1.4, s.rateOn("USD", day(100)), 0.0)
        assertEquals(1.0, s.rateOn("AUD", day(100)), 0.0)
        assertEquals(Money.convert(50_000_000, 1.4), s.worth(day(100)).byKind[property])
        assertEquals(Money.convert(52_000_000, 1.6), s.worth(today).byKind[property])
        val rules = PeriodRules()
        val points = s.netWorth(rules, today)
        val old = points.first { rules.monthRange(it.month).endInclusive < day(60) }
        assertEquals(Money.convert(50_000_000, 1.4), old.kinds[property])
        assertEquals(Money.convert(52_000_000, 1.6), points.last().kinds[property])
        // The holding book of one snapshot isn't kept for another with other rates by day.
        assertEquals(Money.convert(50_000_000, 1.52), plain.worth(day(100)).byKind[property])
    }

    @Test
    fun `a lot's bill takes the rate given for the lot day, and without one keeps its own or the copy's`() {
        val fund = Holding(id = 7, name = "US fund", symbol = "VTI", currency = "USD")
        val s = Snapshot(accounts = listOf(Account(id = 1, name = "Everyday")), rates = listOf(CurrencyRate("USD", 1.52)), holdings = listOf(fund))
        val lot = Lot(holdingId = 7, epochDay = day(40).toEpochDay(), units = "10", cents = 250_000)
        val at = day(40).atTime(12, 0).atZone(zone).toInstant().toEpochMilli()
        assertEquals(1.47, s.lotBill(lot, fund, 1, 1, at, rate = 1.47)!!.rate, 0.0)
        assertEquals(1.52, s.lotBill(lot, fund, 1, 1, at)!!.rate, 0.0)
        val before = s.lotBill(lot, fund, 1, 1, at, rate = 1.47)!!.copy(id = 40)
        assertEquals(1.47, s.lotBill(lot, fund, 1, 1, at, before)!!.rate, 0.0)
        assertEquals(1.55, s.lotBill(lot, fund, 1, 1, at, before, rate = 1.55)!!.rate, 0.0)
    }

    // ---- a currency's chart ----

    @Test
    fun `a currency's chart - its spans, scale, labels and change`() {
        assertEquals(day(29)..today, RateRules.chartRange("month", today))
        assertEquals(day(364)..today, RateRules.chartRange("year", today))
        assertEquals(LocalDate.of(2024, 3, 2)..today, RateRules.chartRange("all", today))
        assertEquals(Triple(1.45, 1.6, 0.05), RateRules.scale(1.4612, 1.5734).let { (a, b, c) -> Triple(round(a), round(b), round(c)) })
        assertEquals("1.50", RateRules.scaleLabel(1.5, 0.05))
        assertEquals("1.25", RateRules.scaleLabel(1.25, 0.25))
        assertEquals("16500", RateRules.scaleLabel(16500.0, 500.0))
        // A flat line sits in the middle of a scale of its own.
        val (bottom, top) = RateRules.scale(1.5, 1.5)
        assertTrue(bottom < 1.5 && top > 1.5)
        assertEquals(0.02, RateRules.change(listOf(RatePoint(day(2), 1.5), RatePoint(day(0), 1.53)))!!, 1e-9)
        assertNull(RateRules.change(listOf(RatePoint(day(0), 1.5))))
        assertEquals("+2.9%" to 1, percentText(0.0291))
        assertEquals("−0.4%" to -1, percentText(-0.004))
        assertEquals("0.0%" to 0, percentText(0.0004))
        val month = (29L downTo 0).map(::day)
        assertEquals(listOf(1 to "Nov 19", 8 to "Nov 26", 15 to "Dec 3", 22 to "Dec 10", 29 to "Dec 17"), rateTicks(month, "month"))
        val year = (364L downTo 0).map(::day)
        assertEquals(listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"), rateTicks(year, "year").map { it.second })
        val all = (LocalDate.of(2024, 3, 2).toEpochDay()..today.toEpochDay()).map(LocalDate::ofEpochDay)
        assertEquals(listOf("Jul", "2025", "Jul", "2026", "Jul"), rateTicks(all, "all").map { it.second })
    }

    private fun round(v: Double) = Math.round(v * 1e9) / 1e9
}

/** A one-request-at-a-time HTTP server on this machine that keeps each request and answers from [answers]. */
private class TinyServer(private val answers: (String) -> Pair<String, String>) {
    class Request(val path: String, val headers: Map<String, String>)

    val requests: MutableList<Request> = Collections.synchronizedList(mutableListOf())
    private val socket = ServerSocket(0)
    val address = "http://127.0.0.1:${socket.localPort}"

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) {
                val client = runCatching { socket.accept() }.getOrNull() ?: break
                client.use {
                    val input = it.getInputStream()
                    val head = generateSequence { line(input) }.takeWhile { line -> line.isNotEmpty() }.toList()
                    val path = head.firstOrNull()?.split(' ')?.getOrNull(1).orEmpty()
                    val headers = head.drop(1).associate { line -> line.substringBefore(':').trim().lowercase() to line.substringAfter(':').trim() }
                    requests += Request(path, headers)
                    val (status, body) = answers(path)
                    val bytes = body.toByteArray()
                    it.getOutputStream().write(
                        ("HTTP/1.1 $status\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n").toByteArray() + bytes,
                    )
                }
            }
        }
    }

    private fun line(input: InputStream): String? {
        val out = ByteArrayOutputStream()
        while (true) {
            val b = input.read()
            if (b < 0) return if (out.size() == 0) null else out.toString()
            if (b == '\n'.code) return out.toString().trimEnd('\r')
            out.write(b)
        }
    }

    fun close() = socket.close()
}
