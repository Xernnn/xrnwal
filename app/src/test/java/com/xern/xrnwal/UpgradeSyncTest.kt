package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.HomeServer
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.PushResult
import com.xern.xrnwal.data.SyncMeta
import com.xern.xrnwal.data.SyncOutcome
import com.xern.xrnwal.data.sha256
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The first sync after the update from 1.7.2, the last version that synced whole copies. It found what
 * was changed on the phone and not yet sent by comparing the whole wallet with the copy it last had,
 * and recorded nothing as it went, so those changes are in no pendingChanges row: they still have to
 * reach the server, over what other devices did meanwhile. Phones and the real server as in
 * ChangeSyncTest, made-up wallets.
 */
class UpgradeSyncTest {
    private val server = PythonServer()
    private val phones = mutableListOf<TestPhone>()

    @After
    fun close() {
        phones.forEach { it.close() }
        server.close()
    }

    private fun phone(name: String) = TestPhone(server, name).also { phones += it }

    // Numbered as 1.7.2 numbered rows, from 1.
    private var at = 1_797_000_000_000L

    private fun bill(id: Long, note: String, cents: Long = 1250) =
        Bill(id = id, ledgerId = 1, type = BillType.EXPENSE, categoryId = 4, accountId = 2, amountCents = cents, currency = "AUD", note = note, atMillis = at++, offsetSeconds = 36000)

    /** [document] as 1.7.2 wrote copies: version 3, without the tables and fields that came with 2.0.0. */
    private fun version3(document: String): String {
        val copy = Json.parseToJsonElement(document).jsonObject.toMutableMap()
        copy["version"] = JsonPrimitive(3)
        listOf("billParts", "billShares", "holdings", "lots", "valuations", "prices", "subscriptions", "taxKinds", "views").forEach(copy::remove)
        for (table in listOf("bills", "categories")) {
            copy[table] = JsonArray((copy[table] as JsonArray).map { JsonObject(it.jsonObject - "taxId") })
        }
        val settings = Json.parseToJsonElement(copy["settings"]!!.jsonPrimitive.content).jsonObject
        copy["settings"] = JsonPrimitive(JsonObject(settings - setOf("fyStartMonth", "ratesAuto", "ratesManual")).toString())
        return JsonObject(copy).toString()
    }

    /**
     * A phone as 1.7.2 left it, before the update: its wallet the server's copy, a version 3 one; its
     * sync state that copy's version, hash and tag; nothing recorded.
     */
    private fun updatedPhone(): TestPhone {
        val p = phone("Phone")
        p.edit { sql ->
            p.put(sql, "ledgers", Ledger(id = 1, name = "General"))
            p.put(sql, "accounts", Account(id = 2, name = "Cash"))
            p.put(sql, "categories", Category(id = 4, type = BillType.EXPENSE, name = "Food", icon = "🍜"))
        }
        listOf(bill(7, "Lunch"), bill(8, "Bus", 420), bill(9, "Coffee", 550)).forEach { p.saveBill(it) }
        val body = version3(p.document())
        val put = HomeServer(server.login, "Phone").push(body, "0", "") as PushResult.Accepted
        p.meta.save(SyncMeta(put.version, sha256(body), syncedAt = 1, tag = put.tag))
        // 1.7.2 kept nothing else about the sync, and recorded no changes.
        p.prefs.edit().remove("byChanges").commit()
        p.edit { it.execute("DELETE FROM pendingChanges") }
        p.settings.sent(p.settings.waiting())
        return p
    }

    /** Changes made as 1.7.2 made them: written, and recorded nowhere. */
    private fun TestPhone.unrecorded(block: TestPhone.() -> Unit) {
        block()
        edit { it.execute("DELETE FROM pendingChanges") }
        settings.sent(settings.waiting())
    }

    private fun note(wallet: com.xern.xrnwal.data.Backup, id: Long) = wallet.bills.first { it.id == id }.note

    @Test
    fun changesNotYetSyncedBeforeTheUpdateGoUpAtItsFirstSync() {
        val phone = updatedPhone()
        phone.unrecorded {
            saveBill(bill(10, "Dinner", 3000))
            saveBill(bills().first { it.id == 7L }.copy(note = "Lunch with Sam"))
            deleteBill(8)
            settings.update { it.copy(startDay = 15) }
        }
        phone.sync()
        val there = walletOf(server.copy().body)
        assertEquals(setOf(7L, 9L, 10L), there.bills.map { it.id }.toSet())
        assertEquals("Lunch with Sam", note(there, 7))
        assertTrue(there.settings.contains("\"startDay\":15"))
        assertEquals(there, walletOf(phone.document()))
        // As changes, not a whole copy: the server keeps both sides' edits from here on.
        assertTrue(phone.line.posted.isNotEmpty())
        val laptop = phone("Laptop")
        laptop.sync()
        assertEquals(there, walletOf(laptop.document()))
    }

    @Test
    fun aPhoneWithNothingWaitingFromBeforeTheUpdateSendsNothing() {
        val phone = updatedPhone()
        val before = server.copy()
        assertEquals(SyncOutcome.UpToDate, phone.sync())
        assertEquals(before.version, server.copy().version)
        assertTrue(phone.line.posted.isEmpty())
        assertEquals(walletOf(before.body), walletOf(phone.document()))
        // And from then on it syncs by changes.
        phone.saveBill(bill(10, "Dinner"))
        phone.sync()
        assertEquals("Dinner", note(walletOf(server.copy().body), 10))
    }

    @Test
    fun whatAnotherDeviceChangedMeanwhileIsKeptWithThisPhonesChanges() {
        val phone = updatedPhone()
        val laptop = phone("Laptop")
        assertEquals(SyncOutcome.Downloaded, laptop.sync())
        laptop.saveBill(laptop.bills().first { it.id == 9L }.copy(note = "Flat white"))
        laptop.deleteBill(8)
        laptop.sync()
        phone.unrecorded {
            saveBill(bill(10, "Dinner"))
            saveBill(bills().first { it.id == 7L }.copy(note = "Lunch with Sam"))
        }
        phone.sync()
        val there = walletOf(server.copy().body)
        assertEquals(setOf(7L, 9L, 10L), there.bills.map { it.id }.toSet())
        assertEquals("Flat white", note(there, 9))
        assertEquals("Lunch with Sam", note(there, 7))
        assertEquals(there, walletOf(phone.document()))
        laptop.sync()
        assertEquals(there, walletOf(laptop.document()))
    }

    @Test
    fun withoutTheCopyItLastHadTheRowsTheServerLacksStillGoUp() {
        val phone = updatedPhone()
        val laptop = phone("Laptop")
        laptop.sync()
        laptop.saveBill(laptop.bills().first { it.id == 9L }.copy(note = "Flat white"))
        laptop.sync()
        // Past keeping: the server's earlier copies no longer hold the one this phone last had.
        listOf("history", "daily").forEach { File(server.folder, "data/users/${PythonServer.USER}/$it").deleteRecursively() }
        phone.unrecorded { saveBill(bill(10, "Dinner")) }
        phone.sync()
        val there = walletOf(server.copy().body)
        assertEquals(setOf(7L, 8L, 9L, 10L), there.bills.map { it.id }.toSet())
        assertEquals("Flat white", note(there, 9))
        assertEquals(there, walletOf(phone.document()))
    }
}
