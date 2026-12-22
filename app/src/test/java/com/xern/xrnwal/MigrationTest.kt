package com.xern.xrnwal

import com.xern.xrnwal.data.AppDatabase
import com.xern.xrnwal.data.SyncTables
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.sql.Connection
import java.sql.DriverManager

/**
 * The upgrades from database version 8 to 9 (AppDatabase.ADD_VERSION_4_TABLES) and 9 to 10
 * (AppDatabase.ADD_LEDGER_ARCHIVED), run on a real SQLite database made as Room's schema before makes
 * one, then checked against the schema after the way Room checks it as the app opens: every table's
 * columns with their types, NOT NULL and primary key, and its indices. A difference there makes Room
 * refuse the database, and the app with it, on every start.
 */
class MigrationTest {
    private fun schema(version: Int): JsonObject =
        Json.parseToJsonElement(File("schemas/com.xern.xrnwal.data.AppDatabase/$version.json").readText()).jsonObject["database"]!!.jsonObject

    private fun JsonObject.text(key: String) = this[key]!!.jsonPrimitive.content

    /** A database as Room writes schema [version]. */
    private fun create(version: Int): Connection {
        val file = Files.createTempFile("wallet", ".db").toFile().apply { deleteOnExit() }
        val db = DriverManager.getConnection("jdbc:sqlite:${file.path}")
        val schema = schema(version)
        db.createStatement().use { st ->
            for (entity in schema["entities"]!!.jsonArray.map { it.jsonObject }) {
                val table = entity.text("tableName")
                st.execute(entity.text("createSql").replace("\${TABLE_NAME}", table))
                entity["indices"]?.jsonArray?.forEach { st.execute(it.jsonObject.text("createSql").replace("\${TABLE_NAME}", table)) }
            }
        }
        return db
    }

    private data class Column(val name: String, val type: String, val notNull: Boolean, val pk: Int)
    private data class IndexShape(val name: String, val unique: Boolean, val columns: List<String>)
    private data class TableShape(val columns: Set<Column>, val indices: Set<IndexShape>)

    /** Every table of [db] as Room compares them, the database's own bookkeeping left out. */
    private fun shape(db: Connection): Map<String, TableShape> {
        val tables = db.createStatement().use { st ->
            st.executeQuery("SELECT name FROM sqlite_master WHERE type = 'table'").use { r -> buildList { while (r.next()) add(r.getString(1)) } }
        }.filter { it != "sqlite_sequence" && it != "room_master_table" && it != "android_metadata" }
        return tables.associateWith { table ->
            db.createStatement().use { st ->
                val columns = st.executeQuery("PRAGMA table_info(`$table`)").use { r ->
                    buildSet { while (r.next()) add(Column(r.getString("name"), r.getString("type"), r.getInt("notnull") == 1, r.getInt("pk"))) }
                }
                val names = st.executeQuery("PRAGMA index_list(`$table`)").use { r ->
                    buildList { while (r.next()) if (r.getString("origin") == "c") add(r.getString("name") to (r.getInt("unique") == 1)) }
                }
                val indices = names.map { (name, unique) ->
                    val cols = st.executeQuery("PRAGMA index_info(`$name`)").use { r -> buildList { while (r.next()) add(r.getString("name")) } }
                    IndexShape(name, unique, cols)
                }.toSet()
                TableShape(columns, indices)
            }
        }
    }

    /** Schema [version] as Room expects it: what [shape] reads from a database made by its createSql. */
    private fun expected(version: Int): Map<String, TableShape> {
        val schema = schema(version)
        return schema["entities"]!!.jsonArray.map { it.jsonObject }.associate { entity ->
            val keys = entity["primaryKey"]!!.jsonObject["columnNames"]!!.jsonArray.map { it.jsonPrimitive.content }
            val columns = entity["fields"]!!.jsonArray.map { it.jsonObject }.map { f ->
                Column(f.text("columnName"), f.text("affinity"), f["notNull"]?.jsonPrimitive?.boolean ?: false, keys.indexOf(f.text("columnName")) + 1)
            }.toSet()
            val indices = entity["indices"]?.jsonArray.orEmpty().map { it.jsonObject }.map { i ->
                IndexShape(i.text("name"), i["unique"]!!.jsonPrimitive.boolean, i["columnNames"]!!.jsonArray.map { it.jsonPrimitive.content })
            }.toSet()
            entity.text("tableName") to TableShape(columns, indices)
        }
    }

    @Test
    fun aVersion8DatabaseUpgradesToExactlyWhatRoomExpectsOfVersion9() {
        create(8).use { db ->
            db.createStatement().use { st -> AppDatabase.CREATE_VERSION_4_TABLES.forEach(st::execute) }
            val after = shape(db)
            val wanted = expected(9)
            assertEquals(wanted.keys, after.keys)
            for (table in wanted.keys) assertEquals(table, wanted[table], after[table])
        }
        // The expectation itself is what a fresh version 9 database is.
        create(9).use { assertEquals(expected(9), shape(it)) }
    }

    @Test
    fun theRowsAlreadyThereStayAndHaveNoTaxLabel() {
        create(8).use { db ->
            db.createStatement().use { st ->
                st.execute("INSERT INTO Category (id, type, name, icon, parentId, active, sort) VALUES (4, 0, 'Food', 'x', NULL, 1, 0)")
                st.execute(
                    "INSERT INTO Bill (id, ledgerId, type, categoryId, accountId, toAccountId, amountCents, currency, rate, feeCents, " +
                        "toAmountCents, note, photo, atMillis, inBudget, recurringId, offsetSeconds) " +
                        "VALUES (7, 1, 0, 4, 1, NULL, 1250, 'AUD', 1.0, 0, NULL, 'Lunch', NULL, 1000, 1, NULL, 36000)",
                )
                AppDatabase.CREATE_VERSION_4_TABLES.forEach(st::execute)
                st.executeQuery("SELECT amountCents, note, taxId FROM Bill WHERE id = 7").use { r ->
                    assertTrue(r.next())
                    assertEquals(1250L, r.getLong(1))
                    assertEquals("Lunch", r.getString(2))
                    assertEquals(null, r.getObject(3))
                }
                st.executeQuery("SELECT name, taxId FROM Category WHERE id = 4").use { r ->
                    assertTrue(r.next())
                    assertEquals("Food", r.getString(1))
                    assertEquals(null, r.getObject(2))
                }
                // A new row's id, far past what Room counted up to, fits the tables as any other.
                st.execute("INSERT INTO Holding (id, name, kind, symbol, currency, includeInTotal, archived, sort, note) VALUES (4398046511104, 'Shares', 0, 'VAS.AX', 'AUD', 1, 0, 0, '')")
                st.executeQuery("SELECT id FROM Holding").use { r -> assertTrue(r.next()); assertEquals(4398046511104L, r.getLong(1)) }
            }
        }
    }

    @Test
    fun aVersion9DatabaseUpgradesToExactlyWhatRoomExpectsOfVersion10() {
        create(9).use { db ->
            db.createStatement().use { st -> AppDatabase.UPGRADE_TO_10.forEach(st::execute) }
            val after = shape(db)
            val wanted = expected(10)
            assertEquals(wanted.keys, after.keys)
            for (table in wanted.keys) assertEquals(table, wanted[table], after[table])
        }
        create(10).use { assertEquals(expected(10), shape(it)) }
    }

    /** Every ledger there stays, in use: none was archived before version 10. */
    @Test
    fun theLedgersAlreadyThereStayInUse() {
        create(9).use { db ->
            db.createStatement().use { st ->
                st.execute("INSERT INTO Ledger (id, name, cover, currency, sort) VALUES (1, 'Daily', 2, 'AUD', 0), (2, 'Old', 0, 'VND', 1)")
                AppDatabase.UPGRADE_TO_10.forEach(st::execute)
                st.executeQuery("SELECT id, name, cover, currency, sort, archived FROM Ledger ORDER BY id").use { r ->
                    val rows = buildList { while (r.next()) add(listOf(r.getLong(1), r.getString(2), r.getInt(3), r.getString(4), r.getInt(5), r.getInt(6))) }
                    assertEquals(listOf(listOf(1L, "Daily", 2, "AUD", 0, 0), listOf(2L, "Old", 0, "VND", 1, 0)), rows)
                }
            }
        }
    }

    /**
     * After the upgrade the sync records a ledger archived on this phone. The triggers made as version 9
     * opened compare the columns version 9 had; kept (CREATE TRIGGER IF NOT EXISTS keeps them), an
     * archived ledger would never go to the server, and every other device would count it on.
     */
    @Test
    fun theSyncRecordsALedgerArchivedAfterTheUpgrade() {
        create(9).use { db ->
            db.createStatement().use { st ->
                // Version 9 as a phone had it: its triggers, made from the columns a ledger had then.
                val archived = Regex(""" \|\| \(CASE WHEN \w+\.`archived` IS NOT \w+\.`archived` THEN ',archived' ELSE '' END\)""")
                val version9 = SyncTables.triggers().map { if ("ON `Ledger`" in it) it.replace(archived, "") else it }
                assertEquals(listOf(false, false, false, false), version9.filter { "ON `Ledger`" in it }.map { "archived" in it })
                version9.forEach(st::execute)
                st.execute("INSERT INTO Ledger (id, name, cover, currency, sort) VALUES (1, 'Daily', 0, 'AUD', 0), (2, 'Old', 0, 'AUD', 1)")
                st.execute("DELETE FROM pendingChanges")
                AppDatabase.UPGRADE_TO_10.forEach(st::execute)
                // As the database opens after the upgrade (AppDatabase.RECORD_CHANGES).
                SyncTables.triggers().forEach(st::execute)
                st.execute("UPDATE Ledger SET archived = 1 WHERE id = 2")
                st.executeQuery("SELECT tableName, rowKey, fields FROM pendingChanges").use { r ->
                    assertTrue(r.next())
                    assertEquals(listOf("ledgers", "2", ",archived"), listOf(r.getString(1), r.getString(2), r.getString(3)))
                }
            }
        }
    }

    @Test
    fun aVersion10DatabaseUpgradesToExactlyWhatRoomExpectsOfVersion11() {
        create(10).use { db ->
            db.createStatement().use { st -> AppDatabase.UPGRADE_TO_11.forEach(st::execute) }
            val after = shape(db)
            val wanted = expected(11)
            assertEquals(wanted.keys, after.keys)
            for (table in wanted.keys) assertEquals(table, wanted[table], after[table])
        }
        create(11).use { assertEquals(expected(11), shape(it)) }
    }

    /** The templates there stay as they are, and one named after the upgrade is recorded for the sync. */
    @Test
    fun theSyncRecordsATemplateNamedAfterTheUpgrade() {
        create(10).use { db ->
            db.createStatement().use { st ->
                // Version 10 as a phone had it: its triggers, made from the columns a template had then.
                val later = Regex(""" \|\| \(CASE WHEN \w+\.`(name|icon)` IS NOT \w+\.`\1` THEN ',\1' ELSE '' END\)""")
                val version10 = SyncTables.triggers().map { if ("ON `BillTemplate`" in it) it.replace(later, "") else it }
                assertEquals(setOf(false), version10.filter { "ON `BillTemplate`" in it }.map { "`name`" in it }.toSet())
                version10.forEach(st::execute)
                st.execute(
                    "INSERT INTO BillTemplate (id, type, categoryId, accountId, toAccountId, amountCents, currency, feeCents, note, inBudget, tagIds, sort) " +
                        "VALUES (1, 0, 4, 1, NULL, 550, 'AUD', 0, 'Coffee', 1, '', 0)",
                )
                st.execute("DELETE FROM pendingChanges")
                AppDatabase.UPGRADE_TO_11.forEach(st::execute)
                SyncTables.triggers().forEach(st::execute)
                st.executeQuery("SELECT note, amountCents, name, icon FROM BillTemplate").use { r ->
                    assertTrue(r.next())
                    assertEquals(listOf("Coffee", "550", "", ""), (1..4).map(r::getString))
                }
                st.execute("UPDATE BillTemplate SET name = 'Morning cup' WHERE id = 1")
                st.executeQuery("SELECT tableName, rowKey, fields FROM pendingChanges").use { r ->
                    assertTrue(r.next())
                    assertEquals(listOf("templates", "1", ",name"), listOf(r.getString(1), r.getString(2), r.getString(3)))
                }
            }
        }
    }
}
