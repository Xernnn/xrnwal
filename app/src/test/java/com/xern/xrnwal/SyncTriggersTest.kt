package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillTag
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Budget
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Holding
import com.xern.xrnwal.data.Lot
import com.xern.xrnwal.data.Price
import com.xern.xrnwal.data.SyncRows
import com.xern.xrnwal.data.SyncSql
import com.xern.xrnwal.data.SyncTables
import com.xern.xrnwal.data.Valuation
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * The triggers that record each change to the wallet for the sync (SyncTables.triggers), on a real
 * SQLite database of schema 10, written to as Room writes: a row saved with INSERT OR REPLACE (a new
 * one numbered by Room when its id is 0, through nullif), UPDATE and DELETE.
 */
class SyncTriggersTest {
    private val db = JdbcSyncDatabase()
    private val rows = SyncRows(File("photos"))

    @After
    fun close() = db.close()

    private fun put(table: String, row: Any) = db.write { sql -> put(sql, table, row) }

    private fun put(sql: SyncSql, table: String, row: Any) {
        val t = SyncTables.named(table)!!
        rows.write(sql, t, rows.encode(t, row))
    }

    private fun exec(text: String, vararg args: Any?) = db.write { it.execute(text, *args) }

    /** (table, rowKey, fields) of each change recorded, oldest first; then forgets them. */
    private fun taken(): List<Triple<String, String, String>> = db.write { sql ->
        sql.query("SELECT tableName, rowKey, fields FROM pendingChanges ORDER BY seq")
            .map { Triple(it["tableName"] as String, it["rowKey"] as String, it["fields"] as String) }
            .also { sql.execute("DELETE FROM pendingChanges") }
    }

    private val bill = Bill(id = 5_000_000_001, ledgerId = 1, type = BillType.EXPENSE, categoryId = 3, accountId = 7, amountCents = 1250, currency = "AUD", note = "Lunch", atMillis = 1_797_000_000_000, offsetSeconds = 36000)

    @Test
    fun aNewRowIsRecordedAsMadeAndAnEditAsTheFieldsItChanged() {
        put("bills", bill)
        assertEquals(listOf(Triple("bills", "5000000001", "*")), taken())
        put("bills", bill.copy(note = "Dinner", amountCents = 2400))
        assertEquals(listOf(Triple("bills", "5000000001", ",amountCents,note")), taken())
    }

    @Test
    fun aRowSavedUnchangedRecordsNothing() {
        // The app saves whole rows: a rule's run, a draft's bill, an editor saved without a change.
        put("bills", bill)
        taken()
        put("bills", bill)
        assertEquals(emptyList<Any>(), taken())
    }

    @Test
    fun updatesAndDeletesAreRecorded() {
        put("bills", bill)
        put("bills", bill.copy(id = 5_000_000_002, accountId = 8))
        taken()
        // Deleting an account unlinks its bills: only the bills that named it change.
        exec("UPDATE Bill SET accountId = NULL WHERE accountId = ?", 7L)
        assertEquals(listOf(Triple("bills", "5000000001", ",accountId")), taken())
        exec("DELETE FROM Bill WHERE id = ?", 5_000_000_002L)
        assertEquals(listOf(Triple("bills", "5000000002", "-")), taken())
    }

    @Test
    fun aRowDeletedAndMadeAgainIsRecordedAsMadeAgain() {
        // Undo after a delete, or a part taken off a bill and put back with another amount.
        put("billParts", BillPart(5, 3, 700))
        taken()
        exec("DELETE FROM BillPart WHERE billId = ?", 5L)
        put("billParts", BillPart(5, 3, 900))
        val key = """{"billId":5,"categoryId":3}"""
        assertEquals(listOf(Triple("billParts", key, "-"), Triple("billParts", key, "*")), taken())
    }

    @Test
    fun aRowRoomNumbersItselfIsRecordedUnderItsNewId() {
        // Room writes id 0 as NULL (nullif), so the row has no id until after the insert.
        exec("INSERT OR REPLACE INTO Tag (id, name, color, sort) VALUES (nullif(?, 0), ?, ?, ?)", 0L, "Trip", 0xFFFFB300, 0L)
        val id = db.write { it.query("SELECT id FROM Tag").single()["id"] as Long }
        assertEquals(listOf(Triple("tags", id.toString(), "*")), taken())
    }

    @Test
    fun rowsKeyedByTwoFieldsOrByTextAreNamedAsTheServerNamesThem() {
        put("billTags", BillTag(5, 2))
        put("rates", CurrencyRate("USD", 1.5))
        put("billParts", BillPart(5, 3, 700, "Food"))
        put("billShares", BillShare(5, 9, 600))
        put("valuations", Valuation(4, 20_400, 125_000))
        put("prices", Price("VAS.AX", 20_400, 101.25, "AUD"))
        assertEquals(
            listOf(
                Triple("billTags", """{"billId":5,"tagId":2}""", "*"),
                Triple("rates", "\"USD\"", "*"),
                Triple("billParts", """{"billId":5,"categoryId":3}""", "*"),
                Triple("billShares", """{"billId":5,"accountId":9}""", "*"),
                Triple("valuations", """{"holdingId":4,"epochDay":20400}""", "*"),
                Triple("prices", """{"symbol":"VAS.AX","epochDay":20400}""", "*"),
            ),
            taken(),
        )
        put("rates", CurrencyRate("USD", 1.6))
        put("billParts", BillPart(5, 3, 800, "Food"))
        assertEquals(
            listOf(Triple("rates", "\"USD\"", ",rate"), Triple("billParts", """{"billId":5,"categoryId":3}""", ",amountCents")),
            taken(),
        )
    }

    @Test
    fun aBudgetReplacedThroughItsCategoryIsRecordedAsDeleted() {
        // One budget a category: saving another for it drops the first without a delete of its own.
        put("budgets", Budget(id = 11, categoryId = 3, amountCents = 50_000))
        taken()
        put("budgets", Budget(id = 12, categoryId = 3, amountCents = 60_000))
        assertEquals(listOf(Triple("budgets", "11", "-"), Triple("budgets", "12", "*")), taken())
    }

    @Test
    fun theVersion4TablesAreRecordedToo() {
        put("holdings", Holding(id = 21, name = "Shares", symbol = "VAS.AX"))
        put("lots", Lot(id = 22, holdingId = 21, epochDay = 20_400, units = "10.5", cents = 100_000))
        put("holdings", Holding(id = 21, name = "Index fund", symbol = "VAS.AX"))
        exec("DELETE FROM Lot WHERE holdingId = ?", 21L)
        assertEquals(
            listOf(Triple("holdings", "21", "*"), Triple("lots", "22", "*"), Triple("holdings", "21", ",name"), Triple("lots", "22", "-")),
            taken(),
        )
    }

    @Test
    fun savingABillWithItsSplitRecordsOnlyWhatChanged() {
        // As Repository.saveBill: the parts, shares and tags kept are written over, the rest deleted.
        val person = Account(id = 9, name = "Sam", kind = AccountKind.PERSON)
        put("accounts", person)
        put("bills", bill)
        put("billParts", BillPart(bill.id, 3, 700))
        put("billParts", BillPart(bill.id, 4, 550))
        put("billShares", BillShare(bill.id, 9, 600))
        taken()
        db.write { sql ->
            put(sql, "bills", bill.copy(note = "Groceries"))
            sql.execute("DELETE FROM BillPart WHERE billId = ? AND categoryId NOT IN (3)", bill.id)
            sql.execute("DELETE FROM BillShare WHERE billId = ? AND accountId NOT IN (9)", bill.id)
            put(sql, "billParts", BillPart(bill.id, 3, 1250))
            put(sql, "billShares", BillShare(bill.id, 9, 600))
        }
        val key = """{"billId":5000000001,"categoryId":%d}"""
        assertEquals(
            listOf(
                Triple("bills", "5000000001", ",note"),
                Triple("billParts", key.format(4), "-"),
                Triple("billParts", key.format(3), ",amountCents"),
            ),
            taken(),
        )
        // Deleting a person takes their shares and unlinks their bills (Repository.deletePerson).
        put("bills", bill.copy(id = 5_000_000_003, accountId = 9))
        taken()
        db.write { sql ->
            sql.execute("UPDATE Bill SET accountId = NULL WHERE accountId = ?", 9L)
            sql.execute("DELETE FROM BillShare WHERE accountId = ?", 9L)
            sql.execute("DELETE FROM Account WHERE id = ?", 9L)
        }
        assertEquals(
            listOf(
                Triple("bills", "5000000003", ",accountId"),
                Triple("billShares", """{"billId":5000000001,"accountId":9}""", "-"),
                Triple("accounts", "9", "-"),
            ),
            taken(),
        )
    }

    @Test
    fun everyTableOfTheCopyIsRecordedWithEveryColumn() {
        // A table or column added to the database and left out here would never reach the server.
        val local = setOf("Draft", "pendingChanges", "sqlite_sequence")
        val tables = db.write { it.query("SELECT name FROM sqlite_master WHERE type = 'table'") }.map { it["name"] as String }.toSet()
        assertEquals(tables - local, SyncTables.all.map { it.sql }.toSet())
        val triggers = db.write { it.query("SELECT tbl_name FROM sqlite_master WHERE type = 'trigger'") }.groupingBy { it["tbl_name"] as String }.eachCount()
        for (table in SyncTables.all) {
            assertEquals(table.sql, 4, triggers[table.sql])
            val columns = db.write { it.query("PRAGMA table_info(`${table.sql}`)") }.map { it["name"] as String }
            assertEquals(table.sql, columns.toSet(), table.columns.map { it.name }.toSet())
        }
    }

    @Test
    fun aChangeTakesTheTimeItWasMade() {
        val before = System.currentTimeMillis()
        put("bills", bill)
        val at = db.write { it.query("SELECT atMillis FROM pendingChanges").single()["atMillis"] as Long }
        val after = System.currentTimeMillis()
        assertEquals("$at not in $before..$after", true, at in before - 5..after + 5)
    }
}
