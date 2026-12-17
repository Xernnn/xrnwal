package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.BACKUP_VERSION
import com.xern.xrnwal.data.Backup
import com.xern.xrnwal.data.BackupReader
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Holding
import com.xern.xrnwal.data.HoldingKind
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Lot
import com.xern.xrnwal.data.Price
import com.xern.xrnwal.data.SavedView
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Subscription
import com.xern.xrnwal.data.SubscriptionCadence
import com.xern.xrnwal.data.SubscriptionStatus
import com.xern.xrnwal.data.TaxKind
import com.xern.xrnwal.data.UnusableBackup
import com.xern.xrnwal.data.Valuation
import com.xern.xrnwal.data.ownAccounts
import com.xern.xrnwal.data.personAccounts
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/** Copy version 4 (docs/next.md, "New data"): every new table, column and setting, on the phone. */
class CopyVersion4Test {
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }
    private val day = LocalDate.of(2026, 12, 1).toEpochDay()

    private val bill = Bill(id = 10, ledgerId = 1, type = BillType.EXPENSE, categoryId = 4, accountId = 1, amountCents = 9000, currency = "AUD", atMillis = 0, offsetSeconds = 36000)
    private val people = listOf(Account(id = 101, name = "Sam", kind = AccountKind.PERSON, openingCents = 0))
    private val shares = Holding(id = 5_000_000_001, name = "Index fund", kind = HoldingKind.SHARES, symbol = "VAS.AX")
    private val house = Holding(id = 5_000_000_002, name = "Flat", kind = HoldingKind.PROPERTY)

    /** A copy as an app of copy version 4 wrote it. */
    private fun full(settings: Settings = Settings()) = Backup(
        version = 4,
        settings = json.encodeToString(settings),
        ledgers = listOf(Ledger(id = 1, name = "Daily")),
        accounts = listOf(Account(id = 1, name = "Everyday")) + people,
        categories = listOf(Category(id = 4, type = BillType.EXPENSE, name = "Dining", icon = "x", taxId = 7_000_000_001)),
        tags = emptyList(),
        bills = listOf(bill.copy(taxId = 7_000_000_001)),
        billTags = emptyList(),
        budgets = emptyList(),
        recurring = emptyList(),
        plans = emptyList(),
        deposits = emptyList(),
        checklists = emptyList(),
        checklistItems = emptyList(),
        reminders = emptyList(),
        rates = emptyList(),
        billParts = listOf(BillPart(10, 4, 6000), BillPart(10, 5, 3000, "Wine")),
        billShares = listOf(BillShare(10, 101, 3000)),
        holdings = listOf(shares, house),
        lots = listOf(Lot(id = 6_000_000_001, holdingId = shares.id, epochDay = day, units = "12.5", cents = 125_000), Lot(id = 6_000_000_002, holdingId = shares.id, epochDay = day + 30, units = "-2", cents = -21_000, billId = 10)),
        valuations = listOf(Valuation(house.id, day, 65_000_000)),
        prices = listOf(Price("VAS.AX", day, 101.25, "AUD"), Price("VAS.AX", day + 1, 102.5, "AUD")),
        subscriptions = listOf(Subscription(id = 8_000_000_001, key = "music|9", name = "Music", categoryId = 9, cadence = SubscriptionCadence.MONTHLY), Subscription(id = 8_000_000_002, key = "gym|9", name = "Gym", status = SubscriptionStatus.NOT_ONE)),
        taxKinds = listOf(TaxKind(id = 7_000_000_001, name = "Work")),
        views = listOf(SavedView(id = 9_000_000_001, name = "By month", spec = "{\"rows\":\"category\"}")),
    )

    private fun refusal(text: String): String? = try {
        BackupReader.read(text)
        null
    } catch (e: UnusableBackup) {
        e.message
    }

    private fun text(backup: Backup) = json.encodeToString(backup)

    @Test
    fun aVersion4CopyKeepsEveryNewTableColumnAndSetting() {
        assertTrue(BACKUP_VERSION >= 4)
        val settings = Settings(fyStartMonth = 1, ratesAuto = false, ratesManual = "USD,VND")
        val written = full(settings)
        val read = BackupReader.read(text(written))
        assertEquals(written, read)
        assertEquals(4, read.version)
        assertEquals(settings.copy(), json.decodeFromString<Settings>(read.settings))
        assertEquals(setOf("USD", "VND"), json.decodeFromString<Settings>(read.settings).manualRates)
        assertEquals(7_000_000_001, read.bills.single().taxId)
        assertEquals(7_000_000_001, read.categories.single().taxId)
        // Each new table has its key in the copy, under the name the page and the hub read.
        val keys = Json.parseToJsonElement(text(written)).jsonObject.keys
        assertTrue(keys.containsAll(listOf("billParts", "billShares", "holdings", "lots", "valuations", "prices", "subscriptions", "taxKinds", "views")))
    }

    @Test
    fun theNewSettingsStartAsTheSpecSays() {
        val s = Settings()
        assertEquals(7, s.fyStartMonth)
        assertTrue(s.ratesAuto)
        assertEquals("", s.ratesManual)
        assertEquals(emptySet<String>(), s.manualRates)
        // A copy from before them reads with the same.
        assertEquals(s, json.decodeFromString<Settings>("{\"nickname\":\"Me\"}"))
    }

    @Test
    fun aTaxLabelIsLeftOutOfTheCopyWhileThereIsNone() {
        val plain = Json.parseToJsonElement(text(full().copy(bills = listOf(bill), categories = listOf(Category(id = 4, type = 0, name = "Dining", icon = "x"))))).jsonObject
        assertFalse("taxId" in (plain["bills"] as JsonArray)[0].jsonObject)
        assertFalse("taxId" in (plain["categories"] as JsonArray)[0].jsonObject)
        val labelled = Json.parseToJsonElement(text(full())).jsonObject
        assertTrue("taxId" in labelled["bills"]!!.jsonArray[0].jsonObject)
    }

    @Test
    fun aTaxLabelWrittenAsNullReadsAsNoneAndGoesOutLeftOut() {
        // The laptop page writes a label taken off a bill or category as null: a change can't take a field out.
        val labelled = Json.parseToJsonElement(text(full())).jsonObject
        fun withTax(value: (JsonObject) -> JsonObject) = JsonObject(
            labelled + listOf("bills", "categories").associateWith { key -> JsonArray(labelled[key]!!.jsonArray.map { value(it.jsonObject) }) },
        ).toString()
        val nulled = BackupReader.read(withTax { JsonObject(it + ("taxId" to JsonNull)) })
        assertNull(nulled.bills.single().taxId)
        assertNull(nulled.categories.single().taxId)
        assertEquals(BackupReader.read(withTax { JsonObject(it - "taxId") }), nulled)
        val out = Json.parseToJsonElement(text(nulled)).jsonObject
        assertFalse("taxId" in out["bills"]!!.jsonArray[0].jsonObject)
        assertFalse("taxId" in out["categories"]!!.jsonArray[0].jsonObject)
    }

    @Test
    fun aVersion3CopyStillReadsWithNoneOfTheNewRows() {
        val older = Json.parseToJsonElement(text(full().copy(bills = listOf(bill), categories = emptyList()))).jsonObject
            .let { o -> JsonObject(o - setOf("billParts", "billShares", "holdings", "lots", "valuations", "prices", "subscriptions", "taxKinds", "views")) }
            .toString().replaceFirst("\"version\":4", "\"version\":3")
        assertTrue("\"version\":3" in older)
        val read = BackupReader.read(older)
        assertEquals(3, read.version)
        assertEquals(listOf(bill), read.bills)
        for (list in listOf(read.billParts, read.billShares, read.holdings, read.lots, read.valuations, read.prices, read.subscriptions, read.taxKinds, read.views)) {
            assertEquals(emptyList<Any>(), list)
        }
    }

    @Test
    fun aCopyFromANewerAppIsRefused() {
        val newer = text(full()).replaceFirst("\"version\":4", "\"version\":${BACKUP_VERSION + 1}")
        assertEquals("it was made by a newer version of the app", refusal(newer))
    }

    @Test
    fun aCopyWithNewRowsTheAppCouldNotWorkWithIsRefusedSayingWhy() {
        assertNull(refusal(text(full())))
        val f = full()
        assertEquals(
            listOf(
                "a holding is of the kind 6, which this app doesn't know",
                "a holding is of the kind -1, which this app doesn't know",
                "a holding was bought in units of \"1e5\", which isn't a number",
                "a holding was bought in units of \"\", which isn't a number",
                "a holding was bought in units of \"2.\", which isn't a number",
                "a holding was bought in units of \"ten\", which isn't a number",
                "a holding was bought on no date the calendar has",
                "a holding was valued on no date the calendar has",
                "VAS.AX has a price of 0.0",
                "VAS.AX has a price of -3.0",
                "VAS.AX is priced on no date the calendar has",
                "a subscription comes \"DAILY\", which this app doesn't know",
                "a subscription is marked 2, which this app doesn't know",
                "its financial year starts in month 0",
                "its financial year starts in month 13",
                "its hand-typed rates are \"usd\", which isn't a list of currencies",
                "its hand-typed rates are \"USD,,VND\", which isn't a list of currencies",
            ),
            listOf(
                f.copy(holdings = listOf(shares.copy(kind = 6))),
                f.copy(holdings = listOf(shares.copy(kind = -1))),
                f.copy(lots = listOf(f.lots[0].copy(units = "1e5"))),
                f.copy(lots = listOf(f.lots[0].copy(units = ""))),
                f.copy(lots = listOf(f.lots[0].copy(units = "2."))),
                f.copy(lots = listOf(f.lots[0].copy(units = "ten"))),
                f.copy(lots = listOf(f.lots[0].copy(epochDay = Long.MAX_VALUE))),
                f.copy(valuations = listOf(Valuation(house.id, Long.MIN_VALUE, 1))),
                f.copy(prices = listOf(Price("VAS.AX", day, 0.0, "AUD"))),
                f.copy(prices = listOf(Price("VAS.AX", day, -3.0, "AUD"))),
                f.copy(prices = listOf(Price("VAS.AX", Long.MAX_VALUE, 1.0, "AUD"))),
                f.copy(subscriptions = listOf(f.subscriptions[0].copy(cadence = "DAILY"))),
                f.copy(subscriptions = listOf(f.subscriptions[0].copy(status = 2))),
                full(Settings(fyStartMonth = 0)),
                full(Settings(fyStartMonth = 13)),
                full(Settings(ratesManual = "usd")),
                full(Settings(ratesManual = "USD,,VND")),
            ).map { refusal(text(it)) },
        )
    }

    @Test
    fun partsAndSharesAreKeptEvenWhenTheirBillIsNotInTheCopy() {
        val read = BackupReader.read(text(full().copy(bills = emptyList())))
        assertEquals(2, read.billParts.size)
        assertEquals(1, read.billShares.size)
        // Sold units and decimal places read; a lot from no bill too.
        assertEquals("-2", read.lots[1].units)
        assertEquals(java.math.BigDecimal("12.5"), read.lots[0].unitCount)
    }

    @Test
    fun theSameWalletAlwaysWritesTheSameCopy() {
        val f = full()
        val shuffled = f.copy(
            accounts = f.accounts.reversed(),
            billParts = f.billParts.reversed(),
            holdings = f.holdings.reversed(),
            lots = f.lots.reversed(),
            prices = f.prices.reversed(),
            subscriptions = f.subscriptions.reversed(),
            valuations = listOf(Valuation(house.id, day + 9, 1), Valuation(shares.id, day + 3, 2), Valuation(house.id, day, 3)),
        )
        val ordered = shuffled.inOrder()
        assertEquals(listOf(1L, 101L), ordered.accounts.map { it.id })
        assertEquals(listOf(4L, 5L), ordered.billParts.map { it.categoryId })
        assertEquals(listOf(shares.id, house.id), ordered.holdings.map { it.id })
        assertEquals(listOf(day, day + 1), ordered.prices.map { it.epochDay })
        assertEquals(listOf(shares.id to day + 3, house.id to day, house.id to day + 9), ordered.valuations.map { it.holdingId to it.epochDay })
        assertEquals(text(ordered), text(shuffled.copy(valuations = shuffled.valuations.reversed()).inOrder()))
    }

    @Test
    fun peopleAreKeptOutOfYourAccountsAndEveryFigureOfThem() {
        val everyday = Account(id = 1, name = "Everyday", openingCents = 50_000)
        val sam = people.single().copy(openingCents = 3_000)
        val all = listOf(everyday, sam)
        assertEquals(listOf(everyday), all.ownAccounts())
        assertEquals(listOf(sam), all.personAccounts())
        val s = Snapshot(accounts = all.ownAccounts(), people = all.personAccounts(), bills = listOf(bill))
        assertEquals(listOf(everyday), s.accounts)
        assertFalse(101L in s.accountById)
        // Net assets count people (docs/next.md part 3): Sam's 30.00 is owed to you, an asset.
        assertEquals(Snapshot(accounts = listOf(everyday), bills = listOf(bill)).netAssets().assets + 3_000, s.netAssets().assets)
        assertEquals(44_000, s.netAssets().net)
    }
}
