package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.BalanceAdjustment
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Holding
import com.xern.xrnwal.data.HoldingKind
import com.xern.xrnwal.data.Lot
import com.xern.xrnwal.data.Price
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Symbols
import com.xern.xrnwal.data.Units
import com.xern.xrnwal.data.Valuation
import com.xern.xrnwal.data.WorthKind
import com.xern.xrnwal.data.halfAway
import com.xern.xrnwal.data.holdingBook
import com.xern.xrnwal.data.lotAccountId
import com.xern.xrnwal.data.lotBill
import com.xern.xrnwal.data.lotOfBill
import com.xern.xrnwal.data.netWorth
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.data.worth
import com.xern.xrnwal.domain.PeriodRules
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

/** Holdings (docs/next.md part 6): what each is worth, net worth by kind, and recording a purchase. */
class HoldingsTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val cases: JsonObject = json.parseToJsonElement(File("../docs/cases/holdings.json").readText()).jsonObject
    private val doc = cases.getValue("wallet").jsonObject
    private inline fun <reified T> rows(key: String): List<T> = json.decodeFromJsonElement(doc.getValue(key))

    /** The case file's wallet, as the phone reads it. */
    private val caseWallet = Snapshot(
        holdings = rows<Holding>("holdings"),
        lots = rows<Lot>("lots"),
        valuations = rows<Valuation>("valuations"),
        prices = rows<Price>("prices"),
        rates = rows<CurrencyRate>("rates"),
        baseCurrency = "AUD",
    )

    private fun JsonObject.text(key: String): String? = (get(key) as? JsonPrimitive)?.takeUnless { it is JsonNull }?.content
    private fun JsonObject.number(key: String): Long? = (get(key) as? JsonPrimitive)?.takeUnless { it is JsonNull }?.long

    @Test
    fun everyHoldingIsWorthWhatTheSharedCasesSay() {
        val book = caseWallet.holdingBook()
        val byId = caseWallet.holdings.associateBy { it.id }
        val values = cases.getValue("values").jsonArray
        assertEquals(56, values.size)
        values.forEach { element ->
            val case = element.jsonObject
            val holding = byId.getValue(case.number("holdingId")!!)
            val day = LocalDate.parse(case.text("day"))
            val v = book.value(holding, day)
            val what = "${holding.name} on $day"
            assertEquals(what, case.text("units"), v.units?.let(Units::text))
            assertEquals(what, (case["price"] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.double, v.price?.price)
            assertEquals(what, case.text("priceDay"), v.price?.let { LocalDate.ofEpochDay(it.epochDay).toString() })
            assertEquals(what, case.text("valuedOn"), v.valuedOn?.toString())
            assertEquals(what, case.text("currency"), v.currency)
            assertEquals(what, case.number("valueCents"), v.valueCents)
            assertEquals(what, case.number("valueBaseCents"), v.valueBaseCents)
            assertEquals(what, case.number("costCents"), v.costCents)
            assertEquals(what, case.number("gainBaseCents"), v.gainBaseCents)
        }
    }

    @Test
    fun netWorthByKindIsWhatTheSharedCasesSay() {
        cases.getValue("worth").jsonArray.forEach { element ->
            val case = element.jsonObject
            val day = LocalDate.parse(case.text("day"))
            val kinds = case.getValue("byKind").jsonObject
            val expected = listOf("accounts", "people", "shares", "crypto", "super", "property", "vehicle", "other").map { kinds.getValue(it).jsonPrimitive.long }
            val worth = caseWallet.worth(day)
            assertEquals("on $day", expected, worth.byKind)
            assertEquals(expected.sum(), worth.net)
        }
    }

    @Test
    fun aValueIsRoundedAsXrnhubRoundsIt() {
        // 11.25 × 90.02 × 100 is 101272.5 written out, but 101272.4999… in floating point.
        assertEquals(101_272L, halfAway(11.25 * 90.02 * 100))
        assertEquals(3L, halfAway(2.5))
        assertEquals(-3L, halfAway(-2.5))
        assertEquals(0L, halfAway(-0.4))
    }

    @Test
    fun unitsAddUpExactlyWithSalesTakenOff() {
        val fund = Holding(id = 1, name = "Fund", symbol = "ABC")
        val s = Snapshot(
            holdings = listOf(fund),
            lots = listOf(
                Lot(id = 1, holdingId = 1, epochDay = 100, units = "0.1", cents = 10),
                Lot(id = 2, holdingId = 1, epochDay = 101, units = "0.2", cents = 20),
                Lot(id = 3, holdingId = 1, epochDay = 102, units = "-0.3", cents = -33),
            ),
            prices = listOf(Price("ABC", 100, 2.0, "AUD")),
        )
        val book = s.holdingBook()
        assertEquals(BigDecimal("0.3"), book.unitsOn(fund, LocalDate.ofEpochDay(101)))
        // Sold out: nothing left, not a float's 0.0000000000000001, and the cost is what it made or lost.
        val gone = book.value(fund, LocalDate.ofEpochDay(102))
        assertEquals(0, gone.units!!.signum())
        assertEquals(0L, gone.valueCents)
        assertEquals(-3L, gone.costCents)
        assertEquals(3L, gone.gainBaseCents)
        // Before the first lot nothing is held, and nothing has cost anything.
        assertNull(book.value(fund, LocalDate.ofEpochDay(99)).costCents)
    }

    @Test
    fun aValueHoldsUntilTheNextOneEntered() {
        val house = Holding(id = 2, name = "House", kind = HoldingKind.PROPERTY)
        val s = Snapshot(
            holdings = listOf(house),
            valuations = listOf(Valuation(2, 200, 500_000_00), Valuation(2, 100, 400_000_00)),
        )
        val book = s.holdingBook()
        assertEquals(0L, book.value(house, LocalDate.ofEpochDay(99)).valueCents)
        assertNull(book.value(house, LocalDate.ofEpochDay(99)).valuedOn)
        assertEquals(400_000_00L, book.value(house, LocalDate.ofEpochDay(100)).valueCents)
        assertEquals(400_000_00L, book.value(house, LocalDate.ofEpochDay(199)).valueCents)
        assertEquals(LocalDate.ofEpochDay(100), book.value(house, LocalDate.ofEpochDay(199)).valuedOn)
        assertEquals(500_000_00L, book.value(house, LocalDate.ofEpochDay(5000)).valueCents)
        // A valued holding has no units, no price and no cost.
        val v = book.value(house, LocalDate.ofEpochDay(300))
        assertNull(v.units)
        assertFalse(v.unpriced)
        assertNull(v.gainBaseCents)
    }

    @Test
    fun withNoPriceAHoldingIsWorthNothingAndMarked() {
        val book = caseWallet.holdingBook()
        val fresh = caseWallet.holdings.first { it.name == "New fund" }
        val v = book.value(fresh, LocalDate.of(2026, 12, 17))
        assertTrue(v.unpriced)
        assertEquals(0L, v.valueCents)
        // As xrnhub counts it; the pages show "No price" in place of a gain.
        assertEquals(-40_000L, v.gainBaseCents)
        assertFalse(book.value(caseWallet.holdings.first { it.name == "Index fund" }, LocalDate.of(2026, 12, 17)).unpriced)
    }

    @Test
    fun gainAndChangeSinceLastMonth() {
        val book = caseWallet.holdingBook()
        val fund = caseWallet.holdings.first { it.name == "Index fund" }
        val f = book.figures(fund, LocalDate.of(2026, 12, 17), PeriodRules())
        assertEquals(114_041L, f.now.valueBaseCents)
        // November ended at 90.02 a unit, 11.25 units.
        assertEquals(101_272L, f.lastMonth.valueBaseCents)
        assertEquals(114_041L - 101_272, f.changeBaseCents)
        assertEquals(7_041 * 100.0 / 107_000, f.now.gainPercent!!, 1e-9)
        // With months starting on the 25th, last month ended on November 24th, at October's last price.
        val late = book.figures(fund, LocalDate.of(2026, 12, 17), PeriodRules(startDay = 25))
        assertEquals(halfAway(11.25 * 98.1 * 100), late.lastMonth.valueBaseCents)
    }

    @Test
    fun symbolsAndUnitsAreCheckedAsTyped() {
        listOf("VAS.AX", "BTC", "^GSPC", "EURUSD=X", "BTC-USD", "ABCDEFGHIJKLMNOPQRST").forEach { assertTrue(it, Symbols.valid(it)) }
        listOf("", "VAS AX", "A/B", "ABCDEFGHIJKLMNOPQRSTU", "VAS.AX;", "€").forEach { assertFalse(it, Symbols.valid(it)) }
        assertEquals("VAS.AX", Symbols.clean("  vas.ax "))
        assertEquals(BigDecimal("12.5"), Units.parse("12.50"))
        assertEquals(BigDecimal("0.015"), Units.parse("0,015"))
        assertEquals(BigDecimal("3"), Units.parse("3"))
        listOf("", "0", "0.0", "-1", "1.2.3", "1e5", "0.12345678901", "abc").forEach { assertNull(it, Units.parse(it)) }
        assertEquals("1000", Units.text(BigDecimal("1E+3")))
    }

    // ---- recording a purchase or a sale -----------------------------------------------------------

    private val zone = ZoneId.systemDefault()
    private val today = LocalDate.of(2026, 12, 10)
    private fun millis(date: LocalDate, hour: Int = 12) = date.atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()

    private val everyday = Account(id = 1, name = "Everyday", openingCents = 1_000_000)
    private val dollars = Account(id = 2, name = "Dollars", currency = "USD", openingCents = 100_000)
    private val fund = Holding(id = 7, name = "Index fund", symbol = "VAS.AX")
    private val wallet = Snapshot(
        accounts = listOf(everyday, dollars),
        rates = listOf(CurrencyRate("USD", 1.5)),
        holdings = listOf(fund),
        prices = listOf(Price("VAS.AX", LocalDate.of(2026, 11, 1).toEpochDay(), 100.0, "AUD"), Price("VAS.AX", today.toEpochDay(), 105.0, "AUD")),
    )

    @Test
    fun aPurchaseIsATransferOutOfTheAccountThatCountsAsNoSpending() {
        val lot = Lot(id = 30, holdingId = 7, epochDay = LocalDate.of(2026, 11, 3).toEpochDay(), units = "10", cents = 95_000)
        val bill = wallet.lotBill(lot, fund, everyday.id, ledgerId = 1, atMillis = millis(LocalDate.of(2026, 11, 3)))!!
        assertEquals(BillType.TRANSFER, bill.type)
        assertEquals(everyday.id, bill.accountId)
        assertNull(bill.toAccountId)
        assertEquals(95_000L, bill.amountCents)
        assertEquals("10 VAS.AX", bill.note)
        assertEquals(everyday.id, lotAccountId(bill))
        val after = wallet.copy(bills = listOf(bill.copy(id = 40)), lots = listOf(lot.copy(billId = 40)))
        assertEquals(1_000_000L - 95_000, after.balance(everyday))
        assertEquals(0L, after.balance(dollars) - 100_000)
        // Not spending, not income, in no budget.
        assertEquals(0L, after.bills.totals(after.allocations).expense)
        assertEquals(0L, after.bills.totals(after.allocations).income)
        // Net worth swaps the cash for the units, now worth 10 × 105.
        val worth = after.worth(today)
        assertEquals(1_000_000L - 95_000 + 150_000, worth.byKind[WorthKind.ACCOUNTS])
        assertEquals(105_000L, worth.byKind[WorthKind.ofHolding(HoldingKind.SHARES)])
        assertEquals(wallet.worth(today).net - 95_000 + 105_000, worth.net)
        assertEquals(fund to lot.copy(billId = 40), after.lotOfBill(40))
        assertNull(after.lotOfBill(41))
    }

    @Test
    fun aSaleIsATransferIntoTheAccountInItsOwnCurrency() {
        val sale = Lot(id = 31, holdingId = 7, epochDay = LocalDate.of(2026, 12, 1).toEpochDay(), units = "-4", cents = -42_000)
        val bill = wallet.lotBill(sale, fund, dollars.id, ledgerId = 1, atMillis = millis(LocalDate.of(2026, 12, 1)))!!
        assertNull(bill.accountId)
        assertEquals(dollars.id, bill.toAccountId)
        assertEquals(42_000L, bill.amountCents)
        assertEquals("AUD", bill.currency)
        assertEquals("-4 VAS.AX", bill.note)
        // A$420 lands as US$280, fixed as it is saved, as any transfer into another currency is.
        assertEquals(28_000L, bill.toAmountCents)
        val after = wallet.copy(bills = listOf(bill.copy(id = 41)))
        assertEquals(100_000L + 28_000, after.balance(dollars))
        assertEquals(1_000_000L, after.balance(everyday))
    }

    @Test
    fun aLotThatCostNothingMovesNoMoneyAndAnEditKeepsTheBill() {
        assertNull(wallet.lotBill(Lot(holdingId = 7, epochDay = 1, units = "1", cents = 0), fund, everyday.id, 1, 0))
        val lot = Lot(id = 30, holdingId = 7, epochDay = LocalDate.of(2026, 11, 3).toEpochDay(), units = "10", cents = 95_000, billId = 40)
        val before = wallet.lotBill(lot, fund, everyday.id, ledgerId = 3, atMillis = millis(LocalDate.of(2026, 11, 3)))!!.copy(id = 40, rate = 1.0)
        val changed = wallet.lotBill(lot.copy(units = "12", cents = 114_000), fund, everyday.id, ledgerId = 1, atMillis = millis(LocalDate.of(2026, 11, 4)), before = before)!!
        assertEquals(40L, changed.id)
        assertEquals(3L, changed.ledgerId)
        assertEquals(114_000L, changed.amountCents)
        assertEquals("12 VAS.AX", changed.note)
    }

    // ---- net worth by kind, month by month ----------------------------------------------------------

    @Test
    fun eachMonthIsValuedAtThatMonthsPricesAndValues() {
        val house = Holding(id = 8, name = "Flat", kind = HoldingKind.PROPERTY)
        val coin = Holding(id = 9, name = "Coins", kind = HoldingKind.CRYPTO, symbol = "BTC", includeInTotal = false)
        val lot = Lot(id = 30, holdingId = 7, epochDay = LocalDate.of(2026, 11, 3).toEpochDay(), units = "10", cents = 95_000)
        val bill = wallet.lotBill(lot, fund, everyday.id, 1, millis(LocalDate.of(2026, 11, 3)))!!.copy(id = 40)
        val s = wallet.copy(
            holdings = listOf(fund, house, coin),
            bills = listOf(Bill(id = 39, ledgerId = 1, type = BillType.EXPENSE, accountId = everyday.id, amountCents = 5_000, currency = "AUD", atMillis = millis(LocalDate.of(2026, 10, 9))), bill),
            lots = listOf(lot.copy(billId = 40), Lot(id = 32, holdingId = 9, epochDay = LocalDate.of(2026, 10, 1).toEpochDay(), units = "1", cents = 1)),
            valuations = listOf(Valuation(8, LocalDate.of(2026, 9, 20).toEpochDay(), 400_000_00), Valuation(8, LocalDate.of(2026, 12, 2).toEpochDay(), 410_000_00)),
            prices = wallet.prices + Price("BTC", 1, 99_999.0, "AUD"),
        )
        val points = s.netWorth(PeriodRules(), today)
        assertEquals(listOf(YearMonth.of(2026, 9), YearMonth.of(2026, 10), YearMonth.of(2026, 11), YearMonth.of(2026, 12)), points.map { it.month })
        val cash = 1_000_000L + 150_000
        val shares = WorthKind.ofHolding(HoldingKind.SHARES)
        val property = WorthKind.ofHolding(HoldingKind.PROPERTY)
        assertEquals(listOf(cash, 0L, 0L, 0L, 0L, 400_000_00L, 0L, 0L), points[0].kinds)
        assertEquals(cash - 5_000, points[1].kinds[WorthKind.ACCOUNTS])
        // November: the units bought, at November's price; the cash they cost gone.
        assertEquals(cash - 5_000 - 95_000, points[2].kinds[WorthKind.ACCOUNTS])
        assertEquals(100_000L, points[2].kinds[shares])
        assertEquals(400_000_00L, points[2].kinds[property])
        // Now: today's price and the flat's newest value. The coins aren't in the total.
        assertEquals(105_000L, points[3].kinds[shares])
        assertEquals(410_000_00L, points[3].kinds[property])
        assertEquals(0L, points[3].kinds[WorthKind.ofHolding(HoldingKind.CRYPTO)])
        points.forEach { assertEquals(it.kinds.sum(), it.cents) }
        assertEquals(s.worth(today).net, points.last().cents)
    }

    @Test
    fun aHoldingWorthLessThanNothingIsADebtAndArchivedOnesDontCount() {
        val loan = Holding(id = 10, name = "Margin loan", kind = HoldingKind.OTHER)
        val old = Holding(id = 11, name = "Old car", kind = HoldingKind.VEHICLE, archived = true)
        val s = Snapshot(
            accounts = listOf(everyday),
            holdings = listOf(loan, old),
            valuations = listOf(Valuation(10, 1, -20_000), Valuation(11, 1, 900_000)),
        )
        val worth = s.worth(today)
        assertEquals(1_000_000L, worth.assets)
        assertEquals(-20_000L, worth.debts)
        assertEquals(-20_000L, worth.byKind[WorthKind.ofHolding(HoldingKind.OTHER)])
        assertEquals(0L, worth.byKind[WorthKind.ofHolding(HoldingKind.VEHICLE)])
    }

    @Test
    fun peopleAreWhatNetAssetsCountsBeyondYourOwnAccounts() {
        // However net assets comes to count people, Accounts' figure and the chart's kinds agree with it.
        val corrected = Snapshot(
            accounts = listOf(everyday),
            adjustments = listOf(BalanceAdjustment(id = 1, accountId = everyday.id, atMillis = millis(LocalDate.of(2026, 11, 20)), beforeCents = 1_000_000, afterCents = 700_000)),
        )
        val worth = corrected.worth(today)
        assertEquals(corrected.netAssets().net, worth.byKind[WorthKind.ACCOUNTS] + worth.byKind[WorthKind.PEOPLE])
        assertEquals(700_000L, worth.net)
    }
}
