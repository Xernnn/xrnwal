package com.xern.xrnwal.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Base64
import java.util.TreeMap
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow

// Each day's exchange rates, from the phone's own server (docs/next.md part 2). A rate is what one unit
// of a currency is worth in the wallet's base, as the copy's `rates` rows keep it. The server answers a
// day's rates (GET /rates: that day's, or the nearest earlier day's it keeps) and one currency's over a
// span of days (GET /rates/series). What it said is kept in a small cache, which then answers "the
// rate of [code] on [day]" ([Rates.rateOn]) without asking again. No other source is ever asked: with
// no login there are no server rates, and every rate is the copy's, as typed. The laptop page has the
// same rules in web/lib/rates.js.

/** GET /rates's answer: the rates of [from] (the nearest day on or before [day] the server keeps) in [base]. */
data class DayAnswer(val day: LocalDate, val from: LocalDate, val base: String, val rates: Map<String, Double>)

/** One kept day of a currency's rate. */
data class RatePoint(val day: LocalDate, val rate: Double)

/** GET /rates/series's answer: [code]'s rate in [base] on each day kept from [from] to [to]. */
data class SeriesAnswer(val code: String, val base: String, val from: LocalDate, val to: LocalDate, val points: List<RatePoint>)

/** A rate typed in the bill editor for its [currency]. */
data class TypedRate(val currency: String, val rate: Double)

/** Where rates come from: the phone's own server ([RateServer]), or a made-up one in tests. Every call blocks. */
interface RateSource {
    /** [day]'s rates of [codes] in [base], or null when the server keeps none for the base by then. Throws [ServerFailure]. */
    fun day(day: LocalDate, codes: Collection<String>, base: String): DayAnswer?

    /** [code]'s rates in [base] from [from] to [to]. Throws [ServerFailure]. */
    fun series(code: String, from: LocalDate, to: LocalDate, base: String): SeriesAnswer
}

private fun positive(value: Double?): Boolean = value != null && value.isFinite() && value > 0

/** GET /rates and /rates/series on server/xrnwal-sync.py, signed in as sync is ([HomeServer]). */
class RateServer(private val login: ServerLogin) : RateSource {
    private val auth = login.token?.let { "Bearer $it" }
        ?: ("Basic " + Base64.getEncoder().encodeToString("${login.user}:${login.password}".toByteArray()))

    private fun get(path: String): Pair<Int, String> {
        val connection = URL(login.address + path).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false // a login isn't for wherever a redirect points
            connection.useCaches = false
            connection.connectTimeout = CONNECT_TIMEOUT
            connection.readTimeout = TIMEOUT
            connection.setRequestProperty("Authorization", auth)
            val status = connection.responseCode
            val body = (if (status in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader()?.use { it.readText() }.orEmpty()
            return status to body
        } catch (_: IOException) {
            throw ServerFailure(0)
        } finally {
            connection.disconnect()
        }
    }

    private fun q(value: String) = URLEncoder.encode(value, "UTF-8")

    override fun day(day: LocalDate, codes: Collection<String>, base: String): DayAnswer? {
        val (status, body) = get("/rates?day=$day&codes=${q(codes.joinToString(","))}&base=${q(base)}")
        return when (status) {
            200 -> parseDay(body) ?: throw ServerFailure(status)
            404 -> null
            else -> throw ServerFailure(status)
        }
    }

    override fun series(code: String, from: LocalDate, to: LocalDate, base: String): SeriesAnswer {
        val (status, body) = get("/rates/series?code=${q(code)}&from=$from&to=$to&base=${q(base)}")
        if (status != 200) throw ServerFailure(status)
        return parseSeries(body) ?: throw ServerFailure(status)
    }

    companion object {
        private const val CONNECT_TIMEOUT = 15_000 // HomeServer's
        private const val TIMEOUT = 20_000
        private val json = Json { ignoreUnknownKeys = true }

        private fun JsonObject.text(key: String): String? = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
        private fun JsonObject.date(key: String): LocalDate? = text(key)?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        private fun number(value: Any?): Double? = (value as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull

        /** A /rates answer, its rates only those that are numbers above 0; null when it isn't one. */
        fun parseDay(body: String): DayAnswer? {
            val o = runCatching { json.parseToJsonElement(body) }.getOrNull() as? JsonObject ?: return null
            val day = o.date("day") ?: return null
            val from = o.date("from") ?: return null
            val base = o.text("base") ?: return null
            val rates = o["rates"] as? JsonObject ?: return null
            if (from > day) return null
            return DayAnswer(day, from, base, rates.mapNotNull { (code, v) -> number(v)?.takeIf(::positive)?.let { code to it } }.toMap())
        }

        /** A /rates/series answer, its points those on days in its span with a rate above 0; null when it isn't one. */
        fun parseSeries(body: String): SeriesAnswer? {
            val o = runCatching { json.parseToJsonElement(body) }.getOrNull() as? JsonObject ?: return null
            val code = o.text("code") ?: return null
            val base = o.text("base") ?: return null
            val from = o.date("from") ?: return null
            val to = o.date("to") ?: return null
            val rates = o["rates"] as? JsonArray ?: return null
            if (from > to) return null
            val points = rates.mapNotNull { p ->
                val point = p as? JsonObject ?: return@mapNotNull null
                val day = point.date("day")?.takeIf { it in from..to } ?: return@mapNotNull null
                number(point["rate"])?.takeIf(::positive)?.let { RatePoint(day, it) }
            }
            return SeriesAnswer(code, base, from, to, points)
        }
    }
}

/**
 * The server's answers in one [base] (web/lib/rates.js RateCache): per currency, the rates of the days
 * the server keeps and the spans of days over which every one of them is known. A day's answer says
 * its rate holds from the day it is from to the day asked; a series says it has every day kept in its
 * span. A day's rate is then the latest kept day on or before it within one known span, as the server
 * itself answers a day it has no rates for; outside the spans it is not known (null), and asking again
 * fills it.
 */
class RateCache(val base: String) {
    private class Entry {
        val points = TreeMap<Long, Double>()
        var spans: List<LongRange> = emptyList()
    }

    private val byCode = HashMap<String, Entry>()

    private fun entry(code: String) = byCode.getOrPut(code) { Entry() }

    /** [spans] with [from]..[to] added, overlapping or touching ones joined, in order. */
    private fun added(spans: List<LongRange>, from: Long, to: Long): List<LongRange> {
        val out = ArrayList<LongRange>()
        for (s in (spans + listOf(from..to)).sortedBy { it.first }) {
            val last = out.lastOrNull()
            if (last != null && s.first <= last.last + 1) out[out.lastIndex] = last.first..maxOf(last.last, s.last)
            else out += s
        }
        return out
    }

    /** A day's answer; false when it isn't one for this base. */
    @Synchronized
    fun take(answer: DayAnswer): Boolean {
        if (answer.base != base || answer.from > answer.day) return false
        answer.rates.forEach { (code, rate) ->
            if (code == base || !positive(rate)) return@forEach
            val e = entry(code)
            e.points[answer.from.toEpochDay()] = rate
            e.spans = added(e.spans, answer.from.toEpochDay(), answer.day.toEpochDay())
        }
        return true
    }

    /** A series; false when it isn't one for this base. */
    @Synchronized
    fun take(answer: SeriesAnswer): Boolean {
        if (answer.base != base || answer.from > answer.to || answer.code == base) return false
        val e = entry(answer.code)
        answer.points.forEach { if (it.day in answer.from..answer.to && positive(it.rate)) e.points[it.day.toEpochDay()] = it.rate }
        e.spans = added(e.spans, answer.from.toEpochDay(), answer.to.toEpochDay())
        return true
    }

    /** What one unit of [code] was worth in the base on [day], or null when not known. */
    @Synchronized
    fun rateOn(code: String, day: LocalDate): Double? {
        if (code == base) return 1.0
        val e = byCode[code] ?: return null
        val d = day.toEpochDay()
        val span = e.spans.firstOrNull { d in it } ?: return null
        val found = e.points.floorEntry(d) ?: return null
        return if (found.key >= span.first) found.value else null
    }
}

/** The rules, as the page's web/lib/rates.js has them, with nothing to do with where rates come from. */
object RateRules {
    /** Whether [code]'s rate follows the server's: rates update by themselves and it isn't kept by hand. */
    fun automatic(settings: Settings, code: String): Boolean = settings.ratesAuto && code !in settings.manualRates

    /**
     * The phone's turn at the daily update: rates update by themselves, and none were written on this
     * day here (in [zone]). The page writes only when none were for a day (pageUpdateDue), so on a day
     * the phone is used it is the phone that writes, and the two don't both write each morning.
     */
    fun dueOnPhone(settings: Settings, now: Long, zone: ZoneId): Boolean {
        if (!settings.ratesAuto) return false
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        return settings.ratesUpdatedAt <= 0 || Instant.ofEpochMilli(settings.ratesUpdatedAt).atZone(zone).toLocalDate() < today
    }

    /** The rows of [rows] whose rate the server's [answer] changes, but none of [manual], which stay as typed. */
    fun updated(rows: List<CurrencyRate>, answer: Map<String, Double>, manual: Set<String>): List<CurrencyRate> =
        rows.mapNotNull { row ->
            val rate = answer[row.code]
            if (row.code in manual || !positive(rate) || rate == row.rate) null else row.copy(rate = rate!!)
        }

    /** [ratesManual] with [code] kept by hand ([on]) or not: the codes sorted, comma separated. */
    fun withManual(ratesManual: String, code: String, on: Boolean): String {
        val codes = ratesManual.split(',').map { it.trim() }.filter { it.isNotEmpty() }.toSortedSet()
        if (on) codes += code else codes -= code
        return codes.joinToString(",")
    }

    /**
     * The rate the editor saves a bill at (docs/next.md part 2, "The editor's rate"): a rate [typed] in
     * this editor while the bill is still in that currency; else the stored bill's own ([basis], or what
     * a swap of a transfer's accounts left) while it is in its currency on its own day ([basisDay]);
     * else the server's rate of the day ([serverRateOf], null for a currency kept by hand or a day not
     * known); else the stored bill's own still, or for a new bill or another currency the copy's
     * ([copyRateOf]). So a new bill starts at its day's rate, a bill moved to another day takes that
     * day's, a typed rate stays through a change of day and goes with a change of currency, and a rate
     * the server can't give is never put over a saved bill's own.
     */
    fun editorRate(
        currency: String,
        day: LocalDate,
        base: String,
        typed: TypedRate?,
        basis: Bill?,
        basisDay: LocalDate?,
        serverRateOf: (String, LocalDate) -> Double?,
        copyRateOf: (String) -> Double,
    ): Double {
        if (currency == base) return 1.0
        if (typed != null && typed.currency == currency) return typed.rate
        val own = basis?.takeIf { it.currency == currency }?.rate
        if (own != null && basisDay == day) return own
        return serverRateOf(currency, day) ?: own ?: copyRateOf(currency)
    }

    // ---- a currency's chart ----

    /** The spans a currency's page offers: 30 days, a year, or every day the server has. */
    val SPANS = listOf("month" to "30 days", "year" to "1 year", "all" to "All")

    /** The first day the server has rates for (its RATES_FROM): "All" starts here. */
    val FIRST_DAY: LocalDate = LocalDate.of(2024, 3, 2)

    /** The days [span] covers up to [today]. */
    fun chartRange(span: String, today: LocalDate): ClosedRange<LocalDate> = when (span) {
        "month" -> today.minusDays(29)..today
        "all" -> minOf(FIRST_DAY, today)..today
        else -> today.minusDays(364)..today
    }

    /** The change from the first point to the last, as a fraction (0.012 is 1.2% up), or null. */
    fun change(points: List<RatePoint>): Double? =
        if (points.size < 2) null else points.maxBy { it.day }.rate / points.minBy { it.day }.rate - 1

    /** A scale from [low] to [high]: bottom, top and step on round steps (1, 2, 2.5 or 5 of a power of ten), about four. */
    fun scale(low: Double, high: Double): Triple<Double, Double, Double> {
        var lo = low
        var hi = high
        if (!(hi - lo > 0)) {
            val pad = (abs(hi) / 100).takeIf { it > 0 } ?: 0.5
            lo -= pad
            hi += pad
        }
        val rough = (hi - lo) / 4
        val magnitude = 10.0.pow(floor(log10(rough)))
        val step = listOf(1.0, 2.0, 2.5, 5.0, 10.0).map { it * magnitude }.first { it >= rough * 0.999 }
        val bottom = floor(lo / step + 1e-9) * step
        var top = ceil(hi / step - 1e-9) * step
        if (top <= bottom) top = bottom + step
        return Triple(bottom, top, step)
    }

    /** A level of that scale as the axis writes it, with as many decimals as the step needs. */
    fun scaleLabel(value: Double, step: Double): String {
        val power = floor(log10(step) + 1e-9)
        val quarter = abs(step / 10.0.pow(power) - 2.5) < 1e-9
        val decimals = (maxOf(0, -power.toInt() + if (quarter) 1 else 0)).coerceAtMost(10)
        return "%.${decimals}f".format(java.util.Locale.ROOT, value)
    }
}

/**
 * The phone's one place for "the rate of [code] on [day]": what its server said, kept in a [RateCache]
 * per base, asked for only when missing. [source] gives the server, or null with no login (or while a
 * refused login holds sync back), and then nothing is asked and nothing is known; [signedIn] says
 * whether there is a login at all, for what a page offers. [version] moves on
 * each time something new is known, so what is drawn from it can be drawn again.
 */
class Rates(
    private val settings: () -> Settings,
    private val source: () -> RateSource?,
    private val signedIn: () -> Boolean = { source() != null },
    private val now: () -> Long = System::currentTimeMillis,
) {
    @Volatile private var cache = RateCache(settings().baseCurrency)
    private val missed = ConcurrentHashMap<String, Long>()
    private val versions = MutableStateFlow(0)

    /** Moves on each time a new rate is known. */
    val version: StateFlow<Int> = versions

    /** Whether there is a server to ask: the phone has a sync login. Cheap: it doesn't open the login. */
    val connected: Boolean get() = signedIn()

    @Synchronized
    private fun cacheFor(base: String): RateCache {
        if (cache.base != base) {
            cache = RateCache(base)
            missed.clear()
        }
        return cache
    }

    /** What one unit of [code] was worth in [base] on [day], as the server said, or null when not known. */
    fun rateOn(code: String, day: LocalDate, base: String = settings().baseCurrency): Double? =
        if (code == base) 1.0 else cache.takeIf { it.base == base }?.rateOn(code, day)

    /** The server's rate of [code] on [day] for a currency that follows it ([RateRules.automatic]), else null. */
    fun serverRateOn(code: String, day: LocalDate, base: String = settings().baseCurrency): Double? =
        if (RateRules.automatic(settings(), code)) rateOn(code, day, base) else null

    /** What each holding's figure values a currency at on a day (Snapshot.dayRates), in [base]. */
    fun dayRates(base: String): (String, LocalDate) -> Double? = { code, day -> serverRateOn(code, day, base) }

    private fun noted(found: Boolean): Boolean {
        if (found) versions.value += 1
        return found
    }

    /**
     * Asks the server for [day]'s rates when one of [codes] follows it and isn't known yet, the other
     * [also] with them. Not again for five minutes after the server had none or couldn't be reached.
     * True when one of [codes] became known.
     */
    suspend fun ensureDay(day: LocalDate, codes: Collection<String>, also: Collection<String> = emptyList()): Boolean = withContext(Dispatchers.IO) {
        val base = settings().baseCurrency
        val wanted = codes.filter { it != base && RateRules.automatic(settings(), it) && rateOn(it, day, base) == null }
        if (wanted.isEmpty()) return@withContext false
        val server = source() ?: return@withContext false
        val key = "$base|$day"
        missed[key]?.let { if (now() - it < MISS_WAIT_MILLIS) return@withContext false }
        val answer = runCatching { server.day(day, (also + wanted).filter { it != base }.distinct(), base) }.getOrNull()
        if (answer == null || !cacheFor(base).take(answer)) {
            missed[key] = now()
            return@withContext false
        }
        missed.remove(key)
        noted(wanted.any { rateOn(it, day, base) != null })
    }

    /** Today's rates of [codes] in [base], asked for now (the daily update and the refresh), or null. */
    suspend fun today(day: LocalDate, codes: Collection<String>, base: String): DayAnswer? = withContext(Dispatchers.IO) {
        val server = source() ?: return@withContext null
        val answer = runCatching { server.day(day, codes, base) }.getOrNull() ?: return@withContext null
        if (cacheFor(base).take(answer)) versions.value += 1
        answer
    }

    /** [code]'s kept days from [from] to [to] in the wallet's base, or null when the server can't be asked or answer. */
    suspend fun series(code: String, from: LocalDate, to: LocalDate): List<RatePoint>? = withContext(Dispatchers.IO) {
        val base = settings().baseCurrency
        val server = source() ?: return@withContext null
        val answer = runCatching { server.series(code, from, to, base) }.getOrNull() ?: return@withContext null
        if (cacheFor(base).take(answer)) versions.value += 1
        answer.points.sortedBy { it.day }
    }

    private val seriesAsked: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /**
     * Asks once for the days the holdings' figures need: each currency a holding is kept in that follows
     * the server, from its first lot or value (at most ten years back) to [today]. Net worth month by
     * month then values each month at its rates. True when something new came.
     */
    suspend fun ensureHoldings(s: Snapshot, today: LocalDate): Boolean {
        val base = settings().baseCurrency
        val firsts = HashMap<Long, Long>()
        s.lots.forEach { firsts.merge(it.holdingId, it.epochDay, ::minOf) }
        s.valuations.forEach { firsts.merge(it.holdingId, it.epochDay, ::minOf) }
        val earliest = maxOf(RateRules.FIRST_DAY, today.minusDays(3650))
        val wanted = HashMap<String, LocalDate>()
        s.holdings.forEach { h ->
            val first = firsts[h.id] ?: return@forEach
            if (h.currency == base || !RateRules.automatic(settings(), h.currency)) return@forEach
            wanted.merge(h.currency, maxOf(earliest, LocalDate.ofEpochDay(first)), ::minOf)
        }
        var found = false
        wanted.forEach { (code, from) ->
            if (rateOn(code, from, base) != null && rateOn(code, today, base) != null) return@forEach
            if (!seriesAsked.add("$base|$code|$from|$today")) return@forEach
            if (series(code, from, today) != null) found = true
        }
        return found
    }

    /**
     * The rate a bill (or a lot's bill) in [currency] on [day] is saved at ([RateRules.editorRate]):
     * [typed], else [basis]'s own on its own day, else the day's from the server, else its own or the
     * copy's ([copyRateOf]).
     */
    fun billRate(
        currency: String,
        day: LocalDate,
        copyRateOf: (String) -> Double,
        typed: TypedRate? = null,
        basis: Bill? = null,
        basisDay: LocalDate? = basis?.date,
    ): Double {
        val base = settings().baseCurrency
        return RateRules.editorRate(currency, day, base, typed, basis, basisDay, { c, d -> serverRateOn(c, d, base) }, copyRateOf)
    }

    companion object {
        /** A day the server had nothing for, or couldn't be reached about, isn't asked about again this soon. */
        const val MISS_WAIT_MILLIS = 5 * 60_000L
    }
}
