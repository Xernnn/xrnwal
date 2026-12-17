package com.xern.xrnwal.data

import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.domain.PeriodRules
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate

// What each holding is worth (docs/next.md part 6), worked out as xrnhub works it out
// (hublib/wallet.py, Wallet.holding_value) and as the laptop page does (web/lib/holdings.js), so the
// three agree to the cent. The shared cases are docs/cases/holdings.json.

/** [x] to the nearest whole, a half away from zero (2.5 is 3, -2.5 is -3): xrnhub's half_away. */
fun halfAway(x: Double): Long = Math.copySign(Math.floor(Math.abs(x) + 0.5), x).toLong()

/** A symbol prices are fetched by ("VAS.AX", "BTC", "^GSPC", "EURUSD=X"). */
object Symbols {
    private val PATTERN = Regex("[A-Za-z0-9.\\-^=]{1,20}")

    /** As it is kept: trimmed and in capitals. */
    fun clean(text: String): String = text.trim().uppercase()

    /** Letters, digits and . - ^ =, at most 20 of them. */
    fun valid(symbol: String): Boolean = PATTERN.matches(symbol)
}

/** Units of a holding, kept as text ([Lot.units]) so no fraction of one is ever rounded. */
object Units {
    /** At most this many places after the point, as xrnhub rounds a sum of units to. */
    const val PLACES = 10
    private val TYPED = Regex("\\d{1,12}([.,]\\d{1,$PLACES})?")

    /** Units typed (a point or a comma before the fraction), above 0; null for anything else. */
    fun parse(text: String): BigDecimal? {
        val t = text.trim()
        if (!TYPED.matches(t)) return null
        return BigDecimal(t.replace(',', '.')).takeIf { it.signum() > 0 }?.stripTrailingZeros()
    }

    /** "12.5", "-3": as a [Lot] keeps them. */
    fun text(units: BigDecimal): String = units.stripTrailingZeros().toPlainString().let { if (it == "-0") "0" else it }

    /**
     * A sum of units as the number xrnhub multiplies by a price: its float sum rounded to [PLACES]
     * places. Read from the exact sum's text, which is the same number for every sum typed here.
     */
    fun toDouble(units: BigDecimal): Double =
        (if (units.scale() > PLACES) units.setScale(PLACES, RoundingMode.HALF_EVEN) else units).toPlainString().toDouble()
}

/**
 * What a holding was worth at the end of a day. A priced one: its [units] then, at the latest [price]
 * on or before the day, in that price's [currency]; with no price yet it is worth 0 ([unpriced]). A
 * valued one: the latest value entered on or before the day ([valuedOn]), in the holding's currency.
 * [costCents] is what its lots cost, in the holding's currency (a sale's proceeds taken off), and
 * null when it has none. Base figures are at the rate [HoldingBook] was given for the day.
 */
data class HoldingValue(
    val units: BigDecimal?,
    val price: Price?,
    val valuedOn: LocalDate?,
    val currency: String,
    val valueCents: Long,
    val valueBaseCents: Long,
    val costCents: Long?,
    val costBaseCents: Long?,
) {
    val unpriced: Boolean get() = units != null && price == null
    val gainBaseCents: Long? get() = costBaseCents?.let { valueBaseCents - it }

    /** The gain as a share of the cost, while the cost is above 0. */
    val gainPercent: Double? get() = costBaseCents?.takeIf { it > 0 }?.let { (valueBaseCents - it) * 100.0 / it }
}

/** A holding's figures for its page and row: now, and at the end of last accounting month. */
data class HoldingFigures(val now: HoldingValue, val lastMonth: HoldingValue) {
    val changeBaseCents: Long get() = now.valueBaseCents - lastMonth.valueBaseCents
}

/**
 * The holdings, their lots, values and prices, indexed for asking what any of them was worth on any
 * day. [rateOn] gives a currency's rate to the base on a day ([Snapshot.rateOn]).
 */
class HoldingBook(
    lots: List<Lot>,
    valuations: List<Valuation>,
    prices: List<Price>,
    private val rateOn: (String, LocalDate) -> Double,
) {
    private val lotsOf = lots.groupBy { it.holdingId }.mapValues { (_, l) -> l.sortedWith(compareBy({ it.epochDay }, { it.id })) }
    private val valuesOf = valuations.groupBy { it.holdingId }.mapValues { (_, v) -> v.sortedBy { it.epochDay } }
    private val pricesOf = prices.groupBy { it.symbol }.mapValues { (_, p) -> p.sortedBy { it.epochDay } }

    fun lotsOf(holdingId: Long): List<Lot> = lotsOf[holdingId].orEmpty()
    fun valuesOf(holdingId: Long): List<Valuation> = valuesOf[holdingId].orEmpty()
    fun pricesOf(symbol: String): List<Price> = pricesOf[symbol].orEmpty()

    /** The latest price of [symbol] on or before [day], or null. */
    fun priceOn(symbol: String, day: LocalDate): Price? = latest(pricesOf[symbol].orEmpty(), day.toEpochDay()) { it.epochDay }

    /** The newest price of [symbol] there is, or null. */
    fun latestPrice(symbol: String): Price? = pricesOf[symbol]?.lastOrNull()

    /** The units of [holding] held at the end of [day]: what its lots bought, less what they sold. */
    fun unitsOn(holding: Holding, day: LocalDate): BigDecimal =
        lotsOf(holding.id).filter { it.epochDay <= day.toEpochDay() }.fold(BigDecimal.ZERO) { sum, lot -> sum + lot.unitCount }

    fun value(holding: Holding, day: LocalDate): HoldingValue {
        val upto = day.toEpochDay()
        val lots = lotsOf(holding.id).filter { it.epochDay <= upto }
        val cost = if (lots.isEmpty()) null else lots.sumOf { it.cents }
        val costBase = cost?.let { Money.convert(it, rateOn(holding.currency, day)) }
        if (HoldingKind.priced(holding.kind)) {
            val units = lots.fold(BigDecimal.ZERO) { sum, lot -> sum + lot.unitCount }
            val price = priceOn(holding.symbol, day)
            val currency = price?.currency ?: holding.currency
            // As xrnhub: units × price × 100 in floating point, then a half away from zero.
            val cents = if (price == null) 0L else halfAway(Units.toDouble(units) * price.price * 100)
            return HoldingValue(units, price, null, currency, cents, Money.convert(cents, rateOn(currency, day)), cost, costBase)
        }
        val value = latest(valuesOf(holding.id), upto) { it.epochDay }
        val cents = value?.valueCents ?: 0L
        return HoldingValue(
            null, null, value?.let { LocalDate.ofEpochDay(it.epochDay) }, holding.currency,
            cents, Money.convert(cents, rateOn(holding.currency, day)), cost, costBase,
        )
    }

    /** [holding] now and at the end of the accounting month before the one holding [today]. */
    fun figures(holding: Holding, today: LocalDate, rules: PeriodRules): HoldingFigures {
        val before = rules.monthRange(rules.monthOf(today).minusMonths(1)).endInclusive
        return HoldingFigures(value(holding, today), value(holding, before))
    }

    /** [holding]'s worth in the base at the end of each day from [from] to [to], for its chart. */
    fun series(holding: Holding, from: LocalDate, to: LocalDate): List<Pair<LocalDate, Long>> {
        val out = ArrayList<Pair<LocalDate, Long>>()
        var day = from
        while (day <= to) {
            out += day to value(holding, day).valueBaseCents
            day = day.plusDays(1)
        }
        return out
    }

    /** The first day [holding] has a lot or a value, or null. */
    fun firstDay(holding: Holding): LocalDate? =
        listOfNotNull(lotsOf(holding.id).firstOrNull()?.epochDay, valuesOf(holding.id).firstOrNull()?.epochDay).minOrNull()?.let(LocalDate::ofEpochDay)

    private companion object {
        /** The last of [sorted] (by [dayOf]) on or before [day]. */
        fun <T> latest(sorted: List<T>, day: Long, dayOf: (T) -> Long): T? {
            var low = 0
            var high = sorted.size - 1
            var found: T? = null
            while (low <= high) {
                val mid = (low + high) ushr 1
                if (dayOf(sorted[mid]) <= day) {
                    found = sorted[mid]
                    low = mid + 1
                } else {
                    high = mid - 1
                }
            }
            return found
        }
    }
}

// One book per wallet read: the snapshot's lists don't change, so the last one is kept for them.
// (and the server's rates by day, Snapshot.dayRates, which change as the phone hears more of them).
private class BookKey(val lots: List<Lot>, val valuations: List<Valuation>, val prices: List<Price>, val rates: List<CurrencyRate>, val base: String, val dayRates: (String, java.time.LocalDate) -> Double?) {
    fun same(s: Snapshot) = lots === s.lots && valuations === s.valuations && prices === s.prices && rates === s.rates && base == s.baseCurrency && dayRates === s.dayRates
}

@Volatile private var lastBook: Pair<BookKey, HoldingBook>? = null

/** The [HoldingBook] of this wallet, at [Snapshot.rateOn]'s rates. */
fun Snapshot.holdingBook(): HoldingBook {
    lastBook?.let { (key, book) -> if (key.same(this)) return book }
    val book = HoldingBook(lots, valuations, prices) { code, day -> rateOn(code, day) }
    lastBook = BookKey(lots, valuations, prices, rates, baseCurrency, dayRates) to book
    return book
}

/** The holding [billId] bought or sold units for ([Lot.billId]), with that lot, or null. */
fun Snapshot.lotOfBill(billId: Long): Pair<Holding, Lot>? {
    val lot = lots.firstOrNull { it.billId == billId } ?: return null
    val holding = holdings.firstOrNull { it.id == lot.holdingId } ?: return null
    return holding to lot
}

// ---- recording a purchase or a sale ------------------------------------------------------------
//
// A holding isn't an account, so the money of a purchase can't land in it. It leaves your account as a
// transfer to no account (accountId the account, toAccountId null), and a sale's proceeds arrive as a
// transfer from no account (accountId null, toAccountId the account), linked from the lot by
// [Lot.billId]. Every balance rule stays as it was: Snapshot.effectOn already takes a transfer out of
// its paying account and puts it into its receiving one, whichever is there; a transfer counts in no
// spending, income or budget; and net worth only swaps cash for units. xrnhub reads such a transfer
// the same way (its money API lists one with no toAccount). Saving or deleting the lot saves or
// deletes its bill with it (Repository.saveLot, deleteLot), and opening the bill opens the lot.

/**
 * The transfer [lot] moves through [accountId], as [holding]'s units come in or go out: out of the
 * account for a purchase, into it for a sale; or null when no money moved (a cost of 0). [before]
 * is the bill it had, whose id, ledger, rate and time of day it keeps. [atMillis] is when a new one
 * is dated, on the lot's day. [rate], when given, is the bill's rate instead: the lot day's, as the
 * lot's page works it out (Rates.billRate).
 */
fun Snapshot.lotBill(lot: Lot, holding: Holding, accountId: Long, ledgerId: Long, atMillis: Long, before: Bill? = null, rate: Double? = null): Bill? {
    if (lot.cents == 0L) return null
    val sale = lot.unitCount.signum() < 0
    val currency = holding.currency
    val bill = Bill(
        id = before?.id ?: 0,
        ledgerId = before?.ledgerId ?: ledgerId,
        type = BillType.TRANSFER,
        accountId = if (sale) null else accountId,
        toAccountId = if (sale) accountId else null,
        amountCents = Math.abs(lot.cents),
        currency = currency,
        rate = rate ?: before?.takeIf { it.currency == currency }?.rate ?: rate(currency),
        note = lotNote(lot, holding),
        atMillis = atMillis,
        inBudget = before?.inBudget ?: true,
        photo = before?.photo,
    )
    return bill.copy(toAmountCents = fixedAmount(bill, before))
}

/** What a lot's bill says: "10 VAS.AX", "-5 VAS.AX", or the holding's name without a symbol. */
fun lotNote(lot: Lot, holding: Holding): String =
    "${Units.text(lot.unitCount)} ${holding.symbol.ifBlank { holding.name.trim() }}".trim()

/** The account [bill] moves a lot's money through: the paying side of a purchase, the receiving side of a sale. */
fun lotAccountId(bill: Bill?): Long? = bill?.let { it.accountId ?: it.toAccountId }
