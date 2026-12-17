package com.xern.xrnwal.data

import android.database.Cursor
import androidx.room.withTransaction
import androidx.sqlite.db.SimpleSQLiteQuery
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import java.io.File

/** How a column is kept in SQLite, and so how its value is read back into the copy. */
enum class ColumnKind { BOOLEAN, INTEGER, REAL, TEXT }

data class SyncColumn(val name: String, val kind: ColumnKind)

/**
 * One table of the server's copy as this phone keeps it (docs/feature-spec.md, "Sending changes"):
 * [name] in the copy, [sql] its Room table, [keys] the fields that name a row (the server's ROW_KEYS),
 * and [unique] the other unique indices, whose rows an insert can replace without a delete. Its
 * columns are its entity's fields, read from [serializer]: Room and the copy name them alike.
 */
class SyncTable<T : Any>(
    val name: String,
    val sql: String,
    val serializer: KSerializer<T>,
    val keys: List<String> = listOf("id"),
    val unique: List<List<String>> = emptyList(),
    /** What makes a row of it unusable here, as [BackupReader.read] checks a whole copy. */
    private val problem: (T) -> String? = { null },
) {
    val columns: List<SyncColumn> = (0 until serializer.descriptor.elementsCount).map { i ->
        val kind = when (serializer.descriptor.getElementDescriptor(i).kind) {
            PrimitiveKind.BOOLEAN -> ColumnKind.BOOLEAN
            PrimitiveKind.BYTE, PrimitiveKind.SHORT, PrimitiveKind.INT, PrimitiveKind.LONG -> ColumnKind.INTEGER
            PrimitiveKind.FLOAT, PrimitiveKind.DOUBLE -> ColumnKind.REAL
            else -> ColumnKind.TEXT
        }
        SyncColumn(serializer.descriptor.getElementName(i), kind)
    }

    private val byName = columns.associateBy { it.name }

    fun column(name: String): SyncColumn? = byName[name]

    fun problemOf(row: Any): String? {
        @Suppress("UNCHECKED_CAST")
        return problem(row as T)
    }
}

/**
 * The tables the server's copy holds, in its order, and what the sync does with their rows: the
 * triggers that record each change made here ([triggers]), and rows read from SQLite into the
 * copy's JSON and back ([SyncRows]). The drafts and this list of changes are the phone's own.
 */
object SyncTables {
    val all: List<SyncTable<*>> = listOf(
        SyncTable("ledgers", "Ledger", Ledger.serializer()),
        SyncTable("accounts", "Account", Account.serializer()),
        SyncTable("categories", "Category", Category.serializer()),
        SyncTable("tags", "Tag", Tag.serializer()),
        SyncTable("bills", "Bill", Bill.serializer(), problem = { offsetProblem("a bill", it.offsetSeconds) }),
        SyncTable("billTags", "BillTag", BillTag.serializer(), keys = listOf("billId", "tagId")),
        SyncTable("budgets", "Budget", Budget.serializer(), unique = listOf(listOf("categoryId"))),
        SyncTable("recurring", "Recurring", Recurring.serializer(), problem = Recurring::problem),
        SyncTable("plans", "SavingsPlan", SavingsPlan.serializer(), problem = SavingsPlan::problem),
        SyncTable("deposits", "SavingsDeposit", SavingsDeposit.serializer()),
        SyncTable("checklists", "Checklist", Checklist.serializer()),
        SyncTable("checklistItems", "ChecklistItem", ChecklistItem.serializer()),
        SyncTable("reminders", "Reminder", Reminder.serializer(), problem = Reminder::problem),
        // As BackupReader: a rate is divided by, so zero gives infinity.
        SyncTable(
            "rates", "CurrencyRate", CurrencyRate.serializer(), keys = listOf("code"),
            problem = { if (it.rate.isFinite() && it.rate > 0) null else "${it.code} has a rate of ${it.rate}" },
        ),
        SyncTable("adjustments", "BalanceAdjustment", BalanceAdjustment.serializer(), problem = { offsetProblem("a balance correction", it.offsetSeconds) }),
        SyncTable("templates", "BillTemplate", BillTemplate.serializer(), problem = BillTemplate::problem),
        SyncTable("shops", "Shop", Shop.serializer(), unique = listOf(listOf("key", "out")), problem = Shop::problem),
        SyncTable("billParts", "BillPart", BillPart.serializer(), keys = listOf("billId", "categoryId")),
        SyncTable("billShares", "BillShare", BillShare.serializer(), keys = listOf("billId", "accountId")),
        SyncTable("holdings", "Holding", Holding.serializer(), problem = Holding::problem),
        SyncTable("lots", "Lot", Lot.serializer(), problem = Lot::problem),
        SyncTable("valuations", "Valuation", Valuation.serializer(), keys = listOf("holdingId", "epochDay"), problem = Valuation::problem),
        SyncTable("prices", "Price", Price.serializer(), keys = listOf("symbol", "epochDay"), problem = Price::problem),
        SyncTable("subscriptions", "Subscription", Subscription.serializer(), problem = Subscription::problem),
        SyncTable("taxKinds", "TaxKind", TaxKind.serializer()),
        SyncTable("views", "SavedView", SavedView.serializer()),
    )

    private val byName = all.associateBy { it.name }

    fun named(name: String): SyncTable<*>? = byName[name]

    /** What [PendingChange.fields] holds for a row made here, and for one deleted here. */
    const val MADE = "*"
    const val DELETED = "-"

    /** Milliseconds since 1970, as SQLite's own clock reads them inside a trigger. */
    private const val NOW = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)"

    private fun q(name: String) = "`$name`"

    /** A text value as a JSON string, inside SQL. */
    private fun jsonText(value: String) = "'\"' || replace(replace($value, '\\', '\\\\'), '\"', '\\\"') || '\"'"

    /**
     * The row's `id` as the server names it ([PendingChange.rowKey]), from [row] (NEW, OLD or an
     * alias): the bare id or code, or an object of both fields for a table keyed by two. Text either
     * way, so keys compare as text; null while the key is (a row Room is about to number).
     */
    private fun SyncTable<*>.keyOf(row: String): String {
        fun value(field: String): String {
            val column = "$row.${q(field)}"
            return if (column(field)?.kind == ColumnKind.TEXT) jsonText(column) else "CAST($column AS TEXT)"
        }
        if (keys.size == 1) return value(keys.single())
        return "'{' || " + keys.joinToString(" || ',' || ") { "'\"$it\":' || ${value(it)}" } + " || '}'"
    }

    /** Whether rows [a] and [b] are the same row. */
    private fun SyncTable<*>.sameRow(a: String, b: String) = keys.joinToString(" AND ") { "$a.${q(it)} IS $b.${q(it)}" }

    /** The fields that differ between rows [a] and [b], each after a comma; empty when none do. */
    private fun SyncTable<*>.differing(a: String, b: String): String =
        columns.filter { it.name !in keys }.joinToString(" || ") {
            "(CASE WHEN $a.${q(it.name)} IS NOT $b.${q(it.name)} THEN ',${it.name}' ELSE '' END)"
        }.ifEmpty { "''" }

    private fun SyncTable<*>.record(key: String, fields: String) =
        "INSERT INTO pendingChanges (tableName, rowKey, atMillis, fields) SELECT '$name', $key, $NOW, $fields"

    /**
     * The triggers that record, in the same transaction as the write, each change to a synced table
     * as a [PendingChange]: a row made (`*`), deleted (`-`), or the fields an edit changed. Room
     * saves a row with INSERT OR REPLACE, which drops the row it replaces without a delete trigger,
     * so the insert's own triggers tell an edit from a new row: before it, the old row is still there
     * to compare; after it, a row with no mark from before it (one Room just numbered, or one deleted
     * and made again) is a new one, and a mark left for an edit that changed nothing goes. (Before an insert Room numbers, the new row's
     * id isn't known yet, and SQLite gives -1 for it.) A row another unique index makes the insert
     * replace (a category's budget) is recorded as deleted. Made with IF NOT EXISTS, as the database
     * opens (AppDatabase.build).
     */
    fun triggers(): List<String> = all.flatMap { t ->
        val table = q(t.sql)
        val newKey = t.keyOf("NEW")
        // The mark the insert's before trigger left. Its delete before it is no such mark: the row is made again.
        val isLast = "seq = (SELECT MAX(seq) FROM pendingChanges) AND tableName = '${t.name}' AND rowKey = $newKey AND fields <> '$DELETED'"
        val replaced = t.unique.map { columns ->
            val clash = columns.joinToString(" AND ") { "o.${q(it)} = NEW.${q(it)}" }
            t.record(t.keyOf("o"), "'$DELETED'") + " FROM $table o WHERE $clash AND NOT (${t.sameRow("o", "NEW")});"
        }
        listOf(
            "CREATE TRIGGER IF NOT EXISTS `sync_${t.sql}_before_insert` BEFORE INSERT ON $table BEGIN " +
                replaced.joinToString(" ") + " " +
                t.record(newKey, t.differing("o", "NEW")) + " FROM $table o WHERE ${t.sameRow("o", "NEW")}; END",
            "CREATE TRIGGER IF NOT EXISTS `sync_${t.sql}_after_insert` AFTER INSERT ON $table BEGIN " +
                t.record(newKey, "'$MADE'") + " WHERE NOT EXISTS (SELECT 1 FROM pendingChanges WHERE $isLast); " +
                "DELETE FROM pendingChanges WHERE $isLast AND fields = ''; END",
            "CREATE TRIGGER IF NOT EXISTS `sync_${t.sql}_after_update` AFTER UPDATE ON $table BEGIN " +
                "INSERT INTO pendingChanges (tableName, rowKey, atMillis, fields) SELECT '${t.name}', $newKey, $NOW, f FROM " +
                "(SELECT ${t.differing("OLD", "NEW")} AS f) WHERE f <> '' AND ${t.sameRow("OLD", "NEW")}; " +
                t.record(t.keyOf("OLD"), "'$DELETED'") + " WHERE NOT (${t.sameRow("OLD", "NEW")}); " +
                t.record(newKey, "'$MADE'") + " WHERE NOT (${t.sameRow("OLD", "NEW")}); END",
            "CREATE TRIGGER IF NOT EXISTS `sync_${t.sql}_after_delete` AFTER DELETE ON $table BEGIN " +
                t.record(t.keyOf("OLD"), "'$DELETED'") + "; END",
        )
    }

    /**
     * Drops every trigger [triggers] makes, for a database upgrade that adds a column to a synced
     * table: the triggers made before it compare only the columns there were, and IF NOT EXISTS keeps
     * them, so they are dropped and the database's opening makes them again with every column.
     */
    fun dropTriggers(): List<String> = all.flatMap { t ->
        listOf("before_insert", "after_insert", "after_update", "after_delete").map { "DROP TRIGGER IF EXISTS `sync_${t.sql}_$it`" }
    }
}

/** What the sync needs of the phone's database: SQL, a transaction at a time. Room's on the phone; a plain SQLite file in tests. */
interface SyncDatabase {
    /** Runs [block] as one transaction: all of it is kept, or, when it throws, none. */
    suspend fun <T> transaction(block: (SyncSql) -> T): T
}

interface SyncSql {
    fun execute(sql: String, vararg args: Any?)

    /** Each row by column name: Long, Double, String or null. */
    fun query(sql: String, vararg args: Any?): List<Map<String, Any?>>
}

/**
 * Rows of the synced tables between SQLite and the copy's JSON, as [Repository]'s document writes
 * them and its restore reads them: every value through the entity's own serializer, so defaults,
 * types and [SyncTable]'s checks are the same, and a bill's photo kept as a path in [photoFolder]
 * and named by its file name alone in the copy.
 */
class SyncRows(private val photoFolder: File) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private fun q(name: String) = "`$name`"

    /** The values of a row's key, from its `id` in a change ([SyncTable.keys]), or null when it can't name one. */
    fun keyOf(table: SyncTable<*>, id: JsonElement): List<Any>? {
        val values = if (table.keys.size == 1) {
            listOf(id)
        } else {
            val fields = id as? JsonObject ?: return null
            table.keys.map { fields[it] ?: return null }
        }
        return values.mapIndexed { i, value ->
            val primitive = value as? JsonPrimitive ?: return null
            when (table.column(table.keys[i])?.kind) {
                ColumnKind.TEXT -> primitive.takeIf { it.isString }?.content ?: return null
                else -> primitive.takeUnless { it.isString }?.longOrNull ?: return null
            }
        }
    }

    /** The `id` a change names a row by, from its key's values. */
    fun idOf(table: SyncTable<*>, key: List<Any>): JsonElement {
        fun value(v: Any) = if (v is String) JsonPrimitive(v) else JsonPrimitive(v as Long)
        return if (table.keys.size == 1) value(key.single()) else JsonObject(table.keys.zip(key) { k, v -> k to value(v) }.toMap())
    }

    private fun where(table: SyncTable<*>) = table.keys.joinToString(" AND ") { "${q(it)} = ?" }

    /** The row of [table] keyed [key], as the copy has it, or null when there is none. */
    fun read(sql: SyncSql, table: SyncTable<*>, key: List<Any>): JsonObject? =
        sql.query("SELECT * FROM ${q(table.sql)} WHERE ${where(table)}", *key.toTypedArray()).firstOrNull()?.let { copyRow(table, it) }

    /** Every row of [table], as the copy has them. */
    fun readAll(sql: SyncSql, table: SyncTable<*>): List<JsonObject> =
        sql.query("SELECT * FROM ${q(table.sql)}").map { copyRow(table, it) }

    /** A row as SQLite gave it, as the copy has it. */
    private fun copyRow(table: SyncTable<*>, values: Map<String, Any?>): JsonObject {
        val raw = JsonObject(
            table.columns.associate { c ->
                c.name to when (val v = values[c.name]) {
                    null -> JsonNull
                    is Number -> when (c.kind) {
                        ColumnKind.BOOLEAN -> JsonPrimitive(v.toLong() != 0L)
                        ColumnKind.REAL -> JsonPrimitive(v.toDouble())
                        else -> JsonPrimitive(v.toLong())
                    }
                    else -> JsonPrimitive(v.toString())
                }
            },
        )
        val row = canonical(table, raw)
        val photo = (row["photo"] as? JsonPrimitive)?.takeIf { table.name == "bills" && it.isString }
        return if (photo == null) row else JsonObject(row + ("photo" to JsonPrimitive(File(photo.content).name)))
    }

    /** [row] through its entity: every field, defaults filled in, as the copy writes them. */
    private fun canonical(table: SyncTable<*>, row: JsonObject): JsonObject = encode(table, decode(table, row, checked = false))

    /**
     * [row] as its entity, or [UnusableBackup] saying why it can't be one here. Rows already here
     * aren't [checked] again: what this phone holds goes up as it is.
     */
    fun decode(table: SyncTable<*>, row: JsonObject, checked: Boolean = true): Any {
        val entity: Any = try {
            // A field set to null counts as left out, as the page and the server send a field taken
            // out of a row: a nullable one is null, one with a default takes it (a bill's note).
            json.decodeFromJsonElement(table.serializer, JsonObject(row.filterValues { it !is JsonNull }))
        } catch (_: IllegalArgumentException) {
            throw UnusableBackup("a row of ${table.name} can't be read")
        }
        if (checked) table.problemOf(entity)?.let { throw UnusableBackup(it) }
        return entity
    }

    fun encode(table: SyncTable<*>, entity: Any): JsonObject {
        @Suppress("UNCHECKED_CAST")
        return json.encodeToJsonElement(table.serializer as KSerializer<Any>, entity) as JsonObject
    }

    /**
     * Writes [row], a whole row as the copy has it, in place of any with its key. [checked] first, so a
     * row this app can't use is refused before anything changes. A photo is kept by its file name
     * in [photoFolder]; one that isn't a plain file name is left off.
     */
    fun write(sql: SyncSql, table: SyncTable<*>, row: JsonObject, checked: Boolean = true) {
        val photo = (row["photo"] as? JsonPrimitive)?.takeIf { table.name == "bills" && it.isString }?.content
        val local = if (photo == null) row else {
            val name = File(photo).name
            JsonObject(row + ("photo" to if (isSafePhotoName(name)) JsonPrimitive(File(photoFolder, name).path) else JsonNull))
        }
        val values = encode(table, decode(table, local, checked))
        val columns = table.columns
        sql.execute(
            "INSERT OR REPLACE INTO ${q(table.sql)} (${columns.joinToString { q(it.name) }}) VALUES (${columns.joinToString { "?" }})",
            *columns.map { sqlValue(it, values[it.name]) }.toTypedArray(),
        )
    }

    fun delete(sql: SyncSql, table: SyncTable<*>, key: List<Any>) =
        sql.execute("DELETE FROM ${q(table.sql)} WHERE ${where(table)}", *key.toTypedArray())

    private fun sqlValue(column: SyncColumn, value: JsonElement?): Any? {
        val v = value as? JsonPrimitive ?: return null
        if (v is JsonNull) return null
        return when (column.kind) {
            ColumnKind.BOOLEAN -> if (v.booleanOrNull == true) 1L else 0L
            ColumnKind.INTEGER -> v.longOrNull
            ColumnKind.REAL -> v.doubleOrNull
            ColumnKind.TEXT -> v.content
        }
    }

    /**
     * The whole wallet as the copy has it, as [Repository]'s document writes it: [settings] and every
     * table, its rows in the server's order ([Backup.inOrder]).
     */
    fun document(sql: SyncSql, settings: String): String {
        val rows = SyncTables.all.associate { t -> t.name to readAll(sql, t).map { decode(t, it, checked = false) } }

        @Suppress("UNCHECKED_CAST")
        fun <T> of(name: String) = rows.getValue(name) as List<T>
        return json.encodeToString(
            Backup.serializer(),
            Backup(
                settings = settings,
                ledgers = of("ledgers"), accounts = of("accounts"), categories = of("categories"), tags = of("tags"),
                bills = of("bills"), billTags = of("billTags"), budgets = of("budgets"), recurring = of("recurring"),
                plans = of("plans"), deposits = of("deposits"), checklists = of("checklists"),
                checklistItems = of("checklistItems"), reminders = of("reminders"), rates = of("rates"),
                adjustments = of("adjustments"), templates = of("templates"), shops = of("shops"),
                billParts = of("billParts"), billShares = of("billShares"), holdings = of("holdings"), lots = of("lots"),
                valuations = of("valuations"), prices = of("prices"), subscriptions = of("subscriptions"),
                taxKinds = of("taxKinds"), views = of("views"),
            ).inOrder(),
        )
    }

    /** Each table's rows in [backup], as the copy has them. */
    fun tablesOf(backup: Backup): Map<String, List<Any>> = mapOf(
        "ledgers" to backup.ledgers, "accounts" to backup.accounts, "categories" to backup.categories, "tags" to backup.tags,
        "bills" to backup.bills, "billTags" to backup.billTags, "budgets" to backup.budgets, "recurring" to backup.recurring,
        "plans" to backup.plans, "deposits" to backup.deposits, "checklists" to backup.checklists,
        "checklistItems" to backup.checklistItems, "reminders" to backup.reminders, "rates" to backup.rates,
        "adjustments" to backup.adjustments, "templates" to backup.templates, "shops" to backup.shops,
        "billParts" to backup.billParts, "billShares" to backup.billShares, "holdings" to backup.holdings, "lots" to backup.lots,
        "valuations" to backup.valuations, "prices" to backup.prices, "subscriptions" to backup.subscriptions,
        "taxKinds" to backup.taxKinds, "views" to backup.views,
    )
}

/**
 * The sync's SQL on Room's own connection, inside Room's transaction, so the screens, widgets and
 * every Flow hear of what it wrote as of anything else, once it is all in.
 */
class RoomSyncDatabase(private val db: AppDatabase) : SyncDatabase {
    override suspend fun <T> transaction(block: (SyncSql) -> T): T = withContext(Dispatchers.IO) {
        db.withTransaction {
            val connection = db.openHelper.writableDatabase
            block(
                object : SyncSql {
                    override fun execute(sql: String, vararg args: Any?) = connection.execSQL(sql, args)

                    override fun query(sql: String, vararg args: Any?): List<Map<String, Any?>> =
                        connection.query(SimpleSQLiteQuery(sql, args)).use { cursor ->
                            buildList {
                                while (cursor.moveToNext()) {
                                    add(
                                        (0 until cursor.columnCount).associate { i ->
                                            cursor.getColumnName(i) to when (cursor.getType(i)) {
                                                Cursor.FIELD_TYPE_NULL -> null
                                                Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(i)
                                                Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(i)
                                                else -> cursor.getString(i)
                                            }
                                        },
                                    )
                                }
                            }
                        }
                },
            )
        }
    }
}
