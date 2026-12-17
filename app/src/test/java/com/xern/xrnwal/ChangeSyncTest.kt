package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.HomeServer
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.ServerFailure
import com.xern.xrnwal.data.SyncMeta
import com.xern.xrnwal.data.SyncOutcome
import com.xern.xrnwal.data.Tag
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.concurrent.thread
import kotlin.random.Random

/**
 * Phones syncing a change at a time (ChangeSync) with the real server, server/xrnwal-sync.py: each
 * phone a SQLite database with the app's triggers, written as the app writes, and made-up wallets.
 */
class ChangeSyncTest {
    private val server = PythonServer()
    private val phones = mutableListOf<TestPhone>()

    @After
    fun close() {
        phones.forEach { it.close() }
        server.close()
    }

    private fun phone(name: String, photos: Boolean = false, on: PythonServer = server) = TestPhone(on, name, photos).also { phones += it }

    private val ledger = 4_300_000_001L
    private val cash = 4_300_000_002L
    private val food = 4_300_000_003L
    private var at = 1_797_000_000_000L

    private fun seed(phone: TestPhone) = phone.edit { sql ->
        phone.put(sql, "ledgers", Ledger(id = ledger, name = "General"))
        phone.put(sql, "accounts", Account(id = cash, name = "Cash"))
        phone.put(sql, "categories", Category(id = food, type = BillType.EXPENSE, name = "Food", icon = "🍜"))
    }

    private fun bill(id: Long, note: String = "Lunch", cents: Long = 1250) =
        Bill(id = id, ledgerId = ledger, type = BillType.EXPENSE, categoryId = food, accountId = cash, amountCents = cents, currency = "AUD", note = note, atMillis = at++, offsetSeconds = 36000)

    /** Two phones in step: A filled the server, B took its copy. */
    private fun twoPhones(vararg bills: Bill, on: PythonServer = server): Pair<TestPhone, TestPhone> {
        val a = phone("Phone A", on = on)
        seed(a)
        bills.forEach { a.saveBill(it) }
        assertEquals(SyncOutcome.Uploaded, a.sync())
        val b = phone("Phone B", on = on)
        assertEquals(SyncOutcome.Downloaded, b.sync())
        assertSame(a, b, on = on)
        return a to b
    }

    /** Each phone's wallet is the server's. */
    private fun assertSame(vararg phones: TestPhone, on: PythonServer = server) {
        val there = walletOf(on.copy().body)
        phones.forEach { assertEquals(there, walletOf(it.document())) }
    }

    /** A moment later, so two changes made one after the other aren't made in the same millisecond. */
    private fun later() = Thread.sleep(5)

    private fun posted(phone: TestPhone): List<JsonObject> = phone.line.posted.last()["changes"]!!.jsonArray.map { it.jsonObject }

    @Test
    fun anEmptyServerTakesTheFirstPhonesCopyAndANewPhoneTakesTheServers() {
        val a = phone("Phone A")
        seed(a)
        a.saveBill(bill(4_300_000_010))
        assertEquals(SyncOutcome.Uploaded, a.sync())
        assertEquals(1L, a.meta.load().version)
        assertEquals(emptyList<Any>(), a.waiting())
        // A new phone has only its own starting wallet, and nothing of it goes up.
        val b = phone("Phone B")
        b.edit { sql -> b.put(sql, "ledgers", Ledger(id = 7, name = "General")) }
        assertEquals(SyncOutcome.Downloaded, b.sync())
        assertSame(a, b)
        assertEquals(1L, server.copy().version)
        assertEquals(emptyList<Any>(), b.waiting())
        assertEquals(0, b.line.puts)
    }

    @Test
    fun aPhoneWithBillsOfItsOwnFilesThemOnTheServerBeforeTakingItsCopy() {
        val a = phone("Phone A")
        seed(a)
        a.saveBill(bill(4_300_000_010, "From A"))
        a.sync()
        val b = phone("Phone B")
        seed(b)
        b.saveBill(bill(4_300_000_020, "Only on B"))
        assertEquals(SyncOutcome.Downloaded, b.sync())
        assertSame(a, b)
        assertEquals(listOf("From A"), b.bills().map { it.note })
        // B's own copy is under Earlier copies, to be brought back from there.
        val filed = server.earlier().map { HomeServer(server.login, "test").earlierCopy(it.id) }
        assertTrue(filed.any { "Only on B" in it })
    }

    @Test
    fun onlyTheFieldsChangedGoUp() {
        val (a, b) = twoPhones(bill(4_300_000_010))
        a.saveBill(bill(4_300_000_010, note = "Dinner").copy(atMillis = a.bills().single().atMillis))
        a.sync()
        val sent = posted(a).single()
        assertEquals("bills", sent["table"]!!.jsonPrimitive.content)
        assertEquals(setOf("note"), sent["set"]!!.jsonObject.keys)
        assertNotNull(sent["at"])
        assertEquals(SyncOutcome.Downloaded, b.listen())
        assertEquals("Dinner", b.bills().single().note)
        assertSame(a, b)
    }

    @Test
    fun whatComesFromTheServerIsNotSentBack() {
        val (a, b) = twoPhones()
        a.saveBill(bill(4_300_000_010), tags = emptyList())
        a.sync()
        b.listen()
        assertEquals(1, b.bills().size)
        assertEquals(emptyList<Any>(), b.waiting())
        b.sync()
        assertEquals(emptyList<Any>(), b.line.posted)
    }

    @Test
    fun theLaterOfTwoEditsToOneFieldStaysAndEditsToOtherFieldsBothDo() {
        val id = 4_300_000_010L
        val (a, b) = twoPhones(bill(id))
        val start = a.bills().single()
        a.saveBill(start.copy(note = "A's note", amountCents = 999))
        later()
        b.saveBill(start.copy(note = "B's note"))
        // B goes first, then A, whose note is the older one; its amount is nobody else's.
        b.sync()
        a.sync()
        b.listen()
        assertSame(a, b)
        assertEquals("B's note", a.bills().single().note)
        assertEquals(999L, b.bills().single().amountCents)
    }

    @Test
    fun theLaterEditStaysWhicheverPhoneSendsFirst() {
        val id = 4_300_000_010L
        val (a, b) = twoPhones(bill(id))
        val start = a.bills().single()
        b.saveBill(start.copy(note = "B's note"))
        later()
        a.saveBill(start.copy(note = "A's note"))
        // B's older note waits on B while A's comes in: B shows its own until the server answers.
        a.sync()
        b.listen()
        assertEquals("B's note", b.bills().single().note)
        b.sync()
        assertSame(a, b)
        assertEquals("A's note", b.bills().single().note)
    }

    @Test
    fun aBillDeletedOnOnePhoneAndEditedOnTheOtherStaysDeleted() {
        val id = 4_300_000_010L
        val a = phone("Phone A")
        seed(a)
        a.edit { sql -> a.put(sql, "tags", Tag(id = 4_300_000_030, name = "Trip")) }
        a.saveBill(bill(id), tags = listOf(4_300_000_030), parts = listOf(BillPart(id, food, 1250)))
        a.sync()
        val b = phone("Phone B")
        b.sync()
        a.deleteBill(id)
        b.saveBill(b.bills().single().copy(note = "Edited on B"), tags = listOf(4_300_000_030), parts = listOf(BillPart(id, food, 1250)))
        a.sync()
        b.sync()
        assertEquals(emptyList<Bill>(), b.bills())
        assertEquals(emptyList<Any>(), b.waiting())
        a.listen()
        assertSame(a, b)
        assertTrue(walletOf(server.copy().body).billTags.isEmpty())
        assertTrue(walletOf(server.copy().body).billParts.isEmpty())
    }

    @Test
    fun aBillDeletedAndBroughtBackByUndoComesBackWithItsPartsAndShares() {
        val id = 4_300_000_010L
        val sam = 4_300_000_040L
        val a = phone("Phone A")
        seed(a)
        a.put("accounts", Account(id = sam, name = "Sam", kind = AccountKind.PERSON))
        val lunch = bill(id)
        val parts = listOf(BillPart(id, food, 1250, "Noodles"))
        val shares = listOf(BillShare(id, sam, 600))
        a.saveBill(lunch, parts = parts, shares = shares)
        a.sync()
        val b = phone("Phone B")
        b.sync()
        // Undone after the delete went up, and undone before it did.
        a.deleteBill(id)
        a.sync()
        b.listen()
        assertEquals(emptyList<Bill>(), b.bills())
        later()
        a.saveBill(lunch, parts = parts, shares = shares)
        a.sync()
        b.listen()
        assertSame(a, b)
        assertEquals(parts, b.wallet().billParts)
        assertEquals(shares, b.wallet().billShares)
        a.deleteBill(id)
        a.saveBill(lunch.copy(note = "Back"), parts = parts, shares = shares)
        a.sync()
        b.listen()
        assertSame(a, b)
        assertEquals("Back", b.bills().single().note)
        assertEquals(shares, b.wallet().billShares)
    }

    @Test
    fun aTagPutOnAndTakenOffBeforeItWentStillTakesOffTheSameTagFromAnotherDevice() {
        // A bill's tag is keyed by bill and tag, so two devices can make the same one.
        val id = 4_300_000_010L
        val trip = 4_300_000_030L
        val a = phone("Phone A")
        seed(a)
        a.put("tags", Tag(id = trip, name = "Trip"))
        a.saveBill(bill(id))
        a.sync()
        val b = phone("Phone B")
        b.sync()
        b.saveBill(b.bills().single(), tags = listOf(trip))
        b.sync()
        a.saveBill(a.bills().single(), tags = listOf(trip))
        later()
        a.saveBill(a.bills().single(), tags = emptyList())
        a.sync()
        b.listen()
        assertSame(a, b)
        assertTrue(b.wallet().billTags.isEmpty())
    }

    @Test
    fun aPersonDeletedTakesTheirSharesAndUnlinksTheirBillsEverywhere() {
        val id = 4_300_000_010L
        val sam = 4_300_000_040L
        val a = phone("Phone A")
        seed(a)
        a.put("accounts", Account(id = sam, name = "Sam", kind = AccountKind.PERSON))
        a.saveBill(bill(id), shares = listOf(BillShare(id, sam, 600)))
        a.saveBill(bill(4_300_000_011).copy(accountId = sam))
        a.sync()
        val b = phone("Phone B")
        b.sync()
        b.deletePerson(sam)
        b.sync()
        a.listen()
        assertSame(a, b)
        assertTrue(a.wallet().billShares.isEmpty())
        assertNull(a.bills().single { it.id == 4_300_000_011 }.accountId)
    }

    @Test
    fun aPhoneTheServerCantTellWhatCameAfterReadsItsCopyAndSendsItsChangesAgain() {
        val id = 4_300_000_010L
        val (a, b) = twoPhones(bill(id), bill(4_300_000_011))
        a.saveBill(a.bills().first { it.id == 4_300_000_011 }.copy(note = "A's edit"))
        a.sync()
        b.saveBill(b.bills().first { it.id == id }.copy(note = "B's edit"))
        // As after the server was put back from a backup: the tag B has names no copy there (410).
        b.meta.save(b.meta.load().copy(tag = "0123456789abcdef"))
        b.sync()
        assertSame(b)
        a.listen()
        assertSame(a, b)
        assertEquals(setOf("A's edit", "B's edit"), a.bills().map { it.note }.toSet())
        assertEquals(emptyList<Any>(), b.waiting())
        // Turned away once (410), then sent from the server's version.
        assertEquals(2, b.line.posted.size)
    }

    @Test
    fun aServerWithoutACopyIsFilledFromThePhoneWhole() {
        // As a server whose data was lost: the phone's version names a copy that isn't there (409).
        val a = phone("Phone A")
        seed(a)
        a.saveBill(bill(4_300_000_010))
        a.meta.save(SyncMeta(version = 3, hash = "", tag = "0123456789abcdef"))
        a.sync()
        assertEquals(1, a.line.posted.size)
        assertEquals(1, a.line.puts)
        assertEquals(emptyList<Any>(), a.waiting())
        assertEquals(1L, a.meta.load().version)
        assertSame(a)
    }

    @Test
    fun changesMadeOfflineGoUpLaterInTheOrderTheyWereMade() {
        val (a, b) = twoPhones()
        a.line.offline = true
        val trip = 4_300_000_031L
        val travel = 4_300_000_032L
        val id = 4_300_000_010L
        a.put("categories", Category(id = travel, type = BillType.EXPENSE, name = "Travel", icon = "✈️"))
        a.put("tags", Tag(id = trip, name = "Trip"))
        a.saveBill(bill(id).copy(categoryId = travel), tags = listOf(trip))
        a.saveBill(a.bills().single().copy(note = "Train"), tags = listOf(trip))
        assertThrows(ServerFailure::class.java) { a.sync() }
        assertEquals(5, a.waiting().size)
        a.line.offline = false
        a.sync()
        val sent = posted(a).map { it["table"]!!.jsonPrimitive.content }
        assertEquals(listOf("categories", "tags", "bills", "billTags"), sent)
        assertTrue(posted(a)[2]["new"]!!.jsonPrimitive.content.toBoolean())
        assertEquals("Train", posted(a)[2]["set"]!!.jsonObject["note"]!!.jsonPrimitive.content)
        b.listen()
        assertSame(a, b)
    }

    @Test
    fun settingsGoUpKeyByKeyAndAPhoneKeepsItsLockAndView() {
        val (a, b) = twoPhones()
        b.settings.update { it.copy(activeLedger = ledger, pinHash = "pin") }
        a.settings.update { it.copy(accent = 3, rolloverFrom = "2026-11") }
        a.sync()
        val sent = posted(a).single()
        assertEquals(setOf("accent", "rolloverFrom"), sent["settings"]!!.jsonObject.keys)
        b.listen()
        assertEquals(3, b.settings.settings.value.accent)
        assertEquals("2026-11", b.settings.settings.value.rolloverFrom)
        assertEquals(ledger, b.settings.settings.value.activeLedger)
        assertEquals("pin", b.settings.settings.value.pinHash)
        assertTrue(b.settings.waiting().isEmpty())
        // Rollover switched off goes up as the key taken out.
        a.settings.update { it.copy(rolloverFrom = null) }
        a.sync()
        assertEquals(JsonObject(mapOf("rolloverFrom" to JsonNull)), posted(a).single()["settings"])
        b.listen()
        assertNull(b.settings.settings.value.rolloverFrom)
        assertSame(a, b)
    }

    @Test
    fun changesGoUpWithoutTheLedgerHomeShowsAndACopysHomeLedgerStays() {
        val (a, b) = twoPhones()
        // Phone B is a 2.1, which sent the ledger Home showed as homeLedger.
        b.settings.update { it.copy(homeLedger = ledger) }
        b.sync()
        a.listen()
        assertEquals(ledger, a.settings.settings.value.homeLedger)
        // Phone A kept a ledger of its own from before (activeLedger) and Home picks one only for the
        // moment now: a change goes up as itself, naming no ledger.
        a.settings.update { it.copy(activeLedger = 9) }
        a.settings.update { it.copy(accent = 2) }
        a.sync()
        assertEquals(setOf("accent"), posted(a).single()["settings"]!!.jsonObject.keys)
        // So the copy keeps what B wrote.
        val copy = Json { ignoreUnknownKeys = true }.decodeFromString<com.xern.xrnwal.data.Settings>(walletOf(server.copy().body).settings)
        assertEquals(listOf<Any>(ledger, 0L, 2), listOf(copy.homeLedger, copy.activeLedger, copy.accent))
        b.listen()
        assertSame(a, b)
    }

    @Test
    fun ratesTypedByHandAndTheDailyUpdateGoUpAsRowsAndSettings() {
        // As Repository.typeRate, setManual and updateRates write them.
        val (a, b) = twoPhones()
        a.put("rates", CurrencyRate("USD", 1.52))
        a.settings.update { it.copy(ratesManual = "USD", ratesUpdatedAt = 1_797_000_000_000) }
        a.sync()
        assertEquals(setOf("rates"), posted(a).mapNotNull { it["table"]?.jsonPrimitive?.content }.toSet())
        assertEquals(setOf("ratesManual", "ratesUpdatedAt"), posted(a).firstNotNullOf { it["settings"] }.jsonObject.keys)
        b.listen()
        assertEquals(listOf(CurrencyRate("USD", 1.52)), b.wallet().rates)
        assertEquals("USD", b.settings.settings.value.ratesManual)
        b.put("rates", CurrencyRate("USD", 1.55))
        b.settings.update { it.copy(ratesAuto = false) }
        b.sync()
        a.listen()
        assertEquals(1.55, a.wallet().rates.single().rate, 0.0)
        assertFalse(a.settings.settings.value.ratesAuto)
        assertSame(a, b)
    }

    @Test
    fun aSettingChangedHereIsKeptUntilTheServerHasIt() {
        val (a, b) = twoPhones()
        b.settings.update { it.copy(nickname = "B") }
        later()
        a.settings.update { it.copy(nickname = "A") }
        a.sync()
        b.listen()
        assertEquals("B", b.settings.settings.value.nickname)
        b.sync()
        assertEquals("A", b.settings.settings.value.nickname)
        assertSame(a, b)
    }

    @Test
    fun aLostAnswerLeavesTheChangesToSendAgainWithoutHarm() {
        val (a, b) = twoPhones(bill(4_300_000_010))
        a.saveBill(a.bills().single().copy(note = "Once"))
        a.saveBill(bill(4_300_000_011))
        a.line.loseNextAnswer = true
        assertThrows(ServerFailure::class.java) { a.sync() }
        assertFalse(a.waiting().isEmpty())
        a.sync()
        assertEquals(emptyList<Any>(), a.waiting())
        b.listen()
        assertSame(a, b)
        assertEquals(2, b.bills().size)
    }

    @Test
    fun aRestoreGoesOverTheServersCopyForEveryDeviceAndTheOldOneIsKept() {
        val (a, b) = twoPhones(bill(4_300_000_010, "Before"))
        // As Repository.restore: everything replaced, and what that recorded forgotten.
        a.edit { sql ->
            sql.execute("DELETE FROM Bill")
            a.put(sql, "bills", bill(4_300_000_050, "From the file"))
            sql.execute("DELETE FROM pendingChanges")
        }
        a.meta.save(a.meta.load().copy(owed = true))
        a.sync()
        assertEquals(listOf("From the file"), walletOf(server.copy().body).bills.map { it.note })
        assertFalse(a.meta.load().owed)
        b.listen()
        assertSame(a, b)
        val earlier = server.earlier()
        assertTrue(earlier.any { HomeServer(server.login, "test").earlierCopy(it.id).contains("Before") })
    }

    @Test
    fun anEarlierCopyComesBackOnThisPhoneAndEveryOther() {
        val (a, b) = twoPhones(bill(4_300_000_010, "First"))
        a.saveBill(a.bills().single().copy(note = "Second"))
        a.sync()
        val first = server.earlier().first { it.version == 1L }
        runBlocking { a.engine.restoreEarlier(first.id) }
        assertEquals(listOf("First"), a.bills().map { it.note })
        b.listen()
        assertSame(a, b)
        // What was there before stays under Earlier copies too.
        assertTrue(server.earlier().any { HomeServer(server.login, "test").earlierCopy(it.id).contains("Second") })
    }

    @Test
    fun aListeningPhoneHearsAChangeAsItIsMade() {
        val (a, b) = twoPhones()
        var heard: SyncOutcome? = null
        val listener = thread { heard = b.listen(wait = 20) }
        Thread.sleep(300)
        val started = System.currentTimeMillis()
        a.saveBill(bill(4_300_000_010, "Heard"))
        a.sync()
        listener.join(15_000)
        assertEquals(SyncOutcome.Downloaded, heard)
        assertTrue(System.currentTimeMillis() - started < 5_000)
        assertEquals(listOf("Heard"), b.bills().map { it.note })
    }

    @Test
    fun aBillsPhotoGoesUpBeforeItAndComesDownAfter() {
        val a = phone("Phone A", photos = true)
        seed(a)
        a.sync()
        val b = phone("Phone B", photos = true)
        b.sync()
        File(a.photoFolder, "receipt.jpg").writeBytes(byteArrayOf(1, 2, 3))
        a.saveBill(bill(4_300_000_010).copy(photo = File(a.photoFolder, "receipt.jpg").path))
        a.sync()
        b.listen()
        assertTrue(File(b.photoFolder, "receipt.jpg").readBytes().contentEquals(byteArrayOf(1, 2, 3)))
        assertEquals(File(b.photoFolder, "receipt.jpg").path, b.edit { it.query("SELECT photo FROM Bill").single()["photo"] })
    }

    @Test
    fun aTableReplacedWholeOnTheServerIsReadAgain() {
        val (a, b) = twoPhones(bill(4_300_000_010))
        b.saveBill(b.bills().single().copy(note = "Waiting on B"))
        // An app put a copy without views over the server's: the change log says the table went whole.
        val copy = server.copy()
        val body = (Json.parseToJsonElement(copy.body) as JsonObject).let { JsonObject(it - "views") }
        HomeServer(server.login, "Laptop").push(body.toString(), copy.version.toString(), copy.tag)
        b.sync()
        assertEquals("Waiting on B", walletOf(server.copy().body).bills.single().note)
        a.listen()
        assertSame(a, b)
    }

    @Test
    fun aFieldAnotherDeviceTookOutOfARowComesAsNullAndCountsAsLeftOut() {
        val id = 4_300_000_010L
        val (a, b) = twoPhones(bill(id).copy(taxId = 4_300_000_060, note = "Taxed"))
        // A whole copy put by another device, with the bill's tax label and note taken out: the
        // server tells listeners each as set to null.
        val copy = server.copy()
        val body = Json.parseToJsonElement(copy.body).jsonObject
        val bills = body["bills"]!!.jsonArray.map { JsonObject(it.jsonObject - "taxId" - "note") }
        HomeServer(server.login, "Laptop").push(JsonObject(body + ("bills" to JsonArray(bills))).toString(), copy.version.toString(), copy.tag)
        b.listen()
        assertNull(b.bills().single().taxId)
        assertEquals("", b.bills().single().note)
        // Taken off on a phone, it goes up as null.
        a.listen()
        a.saveBill(a.bills().single().copy(taxId = 4_300_000_061))
        a.sync()
        b.listen()
        b.saveBill(b.bills().single().copy(taxId = null))
        b.sync()
        assertEquals(JsonNull, posted(b).single()["set"]!!.jsonObject["taxId"])
        a.listen()
        assertNull(a.bills().single().taxId)
        assertSame(a, b)
    }

    /**
     * A ledger archived on one phone is archived on the other, and back (docs/archived.md). The copy,
     * left at version 4 by an older app, becomes version 5 with the first change sent, as it became 4:
     * an app of version 4 refuses it then, rather than putting its ledgers back in use.
     */
    @Test
    fun aLedgerArchivedOnOnePhoneIsArchivedOnTheOtherAndTheCopyTakesVersion5() {
        val old = 4_300_000_070L
        // The server's copy put by an older app: version 4, its ledgers without the field.
        val maker = phone("Maker")
        seed(maker)
        maker.saveBill(bill(4_300_000_010))
        val body = Json.parseToJsonElement(maker.document()).jsonObject
        val ledgers = body["ledgers"]!!.jsonArray.map { JsonObject(it.jsonObject - "archived") } +
            JsonObject(mapOf("id" to JsonPrimitive(old), "name" to JsonPrimitive("Old"), "cover" to JsonPrimitive(0), "currency" to JsonPrimitive("VND"), "sort" to JsonPrimitive(1)))
        HomeServer(server.login, "Laptop").push(JsonObject(body + ("version" to JsonPrimitive(4)) + ("ledgers" to JsonArray(ledgers))).toString(), "0", "")
        val a = phone("Phone A")
        val b = phone("Phone B")
        assertEquals(SyncOutcome.Downloaded, a.sync())
        assertEquals(SyncOutcome.Downloaded, b.sync())
        fun copyVersion() = Json.parseToJsonElement(server.copy().body).jsonObject["version"]!!.jsonPrimitive.int
        assertEquals(4, copyVersion())
        assertEquals(listOf(false, false), a.wallet().ledgers.map { it.archived })

        a.put("ledgers", a.wallet().ledgers.single { it.id == old }.copy(archived = true))
        assertEquals(listOf(Triple("ledgers", old.toString(), ",archived")), a.waiting())
        a.sync()
        assertEquals(5, a.line.posted.last()["copyVersion"]!!.jsonPrimitive.int)
        assertEquals(JsonPrimitive(true), posted(a).single()["set"]!!.jsonObject["archived"])
        assertEquals(5, copyVersion())
        assertTrue(walletOf(server.copy().body).ledgers.single { it.id == old }.archived)
        b.listen()
        assertTrue(b.wallet().ledgers.single { it.id == old }.archived)
        assertSame(a, b)

        b.put("ledgers", b.wallet().ledgers.single { it.id == old }.copy(archived = false))
        b.sync()
        a.listen()
        assertFalse(a.wallet().ledgers.single { it.id == old }.archived)
        assertSame(a, b)
    }

    /**
     * Two phones making random edits, sending and listening in random order, now and then offline,
     * end with the same wallet as the server once both are online again. XRNWAL_SEEDS=n runs n more.
     */
    @Test
    fun twoPhonesMakingRandomEditsEndWithTheServersCopy() {
        val (a, b) = randomRun(server, 17)
        assertTrue("${a.bills().size} bills", a.bills().size > 5)
        assertTrue("${a.line.posted.size} and ${b.line.posted.size} sent", a.line.posted.size > 5 && b.line.posted.size > 5)
        val more = System.getenv("XRNWAL_SEEDS")?.toIntOrNull() ?: 0
        for (seed in 1..more) {
            PythonServer().use { other ->
                try {
                    randomRun(other, seed)
                } catch (e: Throwable) {
                    throw AssertionError("seed $seed", e)
                }
            }
        }
    }

    private fun randomRun(on: PythonServer, seed: Int): Pair<TestPhone, TestPhone> {
        val (a, b) = twoPhones(bill(4_300_000_010), bill(4_300_000_011), on = on)
        val random = Random(seed)
        val tags = listOf(4_300_000_030L, 4_300_000_031L)
        val sam = 4_300_000_040L
        a.edit { sql -> tags.forEach { a.put(sql, "tags", Tag(id = it, name = "Tag $it")) } }
        a.sync()
        b.listen()
        var next = 4_300_000_100L
        repeat(300) { step ->
            val phone = if (random.nextBoolean()) a else b
            val bills = phone.bills()
            when (random.nextInt(15)) {
                0, 1 -> phone.saveBill(bill(next++, "New $step"), tags = tags.filter { random.nextBoolean() })
                2, 3 -> bills.randomOrNull(random)?.let { phone.saveBill(it.copy(note = "Note $step"), tags = phone.wallet().billTags.filter { t -> t.billId == it.id }.map { t -> t.tagId }) }
                4 -> bills.randomOrNull(random)?.let { phone.saveBill(it.copy(amountCents = random.nextLong(100, 10_000)), tags = tags.filter { random.nextBoolean() }) }
                5 -> bills.randomOrNull(random)?.let { phone.deleteBill(it.id) }
                6 -> bills.randomOrNull(random)?.let { phone.saveBill(it, parts = listOf(BillPart(it.id, food, it.amountCents))) }
                7 -> phone.settings.update { it.copy(accent = random.nextInt(6)) }
                13 -> bills.randomOrNull(random)?.takeIf { it.type == BillType.EXPENSE }?.let {
                    phone.put("accounts", Account(id = sam, name = "Sam", kind = AccountKind.PERSON))
                    phone.saveBill(it, shares = listOf(BillShare(it.id, sam, random.nextLong(1, 500))))
                }
                14 -> phone.deletePerson(sam)
                8, 9 -> runCatching { phone.sync() }
                10, 11 -> runCatching { phone.listen() }
                12 -> phone.line.offline = !phone.line.offline
            }
            later()
        }
        a.line.offline = false
        b.line.offline = false
        repeat(2) {
            a.sync()
            b.sync()
            a.listen()
            b.listen()
        }
        assertEquals(emptyList<Any>(), a.waiting())
        assertEquals(emptyList<Any>(), b.waiting())
        assertSame(a, b, on = on)
        return a to b
    }

    @Test
    fun aPhoneThatMatchedNoCopyJoinsAnIdenticalOneWithoutSending() {
        val a = phone("Phone A")
        seed(a)
        a.sync()
        val b = phone("Phone B")
        seed(b)
        b.settings.restore(a.settings.export())
        b.edit { it.execute("DELETE FROM pendingChanges") }
        assertEquals(SyncOutcome.UpToDate, b.sync())
        assertEquals(1L, b.meta.load().version)
        assertEquals(0, b.line.puts)
    }
}
