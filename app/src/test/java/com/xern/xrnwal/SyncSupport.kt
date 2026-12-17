package com.xern.xrnwal

import com.xern.xrnwal.data.SyncDatabase
import com.xern.xrnwal.data.SyncSql
import com.xern.xrnwal.data.SyncTables
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.nio.file.Files
import java.sql.Connection
import java.sql.DriverManager

/**
 * A phone's database without a phone: a SQLite file made as Room's schema 9 makes one (as
 * MigrationTest does), with the sync's triggers, and the sync's SQL on it a transaction at a time.
 */
class JdbcSyncDatabase : SyncDatabase, AutoCloseable {
    private val file = Files.createTempFile("wallet", ".db").toFile().apply { deleteOnExit() }
    val connection: Connection = DriverManager.getConnection("jdbc:sqlite:${file.path}")

    init {
        val schema = Json.parseToJsonElement(File("schemas/com.xern.xrnwal.data.AppDatabase/9.json").readText())
            .let { (it as JsonObject)["database"] as JsonObject }
        connection.createStatement().use { st ->
            for (entity in (schema["entities"] as JsonArray).map { it as JsonObject }) {
                val table = (entity["tableName"] as JsonPrimitive).content
                st.execute((entity["createSql"] as JsonPrimitive).content.replace("\${TABLE_NAME}", table))
                (entity["indices"] as? JsonArray)?.forEach {
                    st.execute(((it as JsonObject)["createSql"] as JsonPrimitive).content.replace("\${TABLE_NAME}", table))
                }
            }
            SyncTables.triggers().forEach(st::execute)
        }
        connection.autoCommit = false
        connection.commit()
    }

    private val sql = object : SyncSql {
        override fun execute(sql: String, vararg args: Any?) {
            connection.prepareStatement(sql).use { st ->
                bind(st, args)
                st.execute()
            }
        }

        override fun query(sql: String, vararg args: Any?): List<Map<String, Any?>> =
            connection.prepareStatement(sql).use { st ->
                bind(st, args)
                st.executeQuery().use { r ->
                    val names = (1..r.metaData.columnCount).map { r.metaData.getColumnLabel(it) }
                    buildList {
                        while (r.next()) {
                            add(
                                names.mapIndexed { i, name ->
                                    name to when (val v = r.getObject(i + 1)) {
                                        is Int -> v.toLong()
                                        is Short -> v.toLong()
                                        is Float -> v.toDouble()
                                        else -> v
                                    }
                                }.toMap(),
                            )
                        }
                    }
                }
            }
    }

    private fun bind(st: java.sql.PreparedStatement, args: Array<out Any?>) {
        args.forEachIndexed { i, v ->
            when (v) {
                null -> st.setObject(i + 1, null)
                is Boolean -> st.setLong(i + 1, if (v) 1 else 0)
                is Int -> st.setLong(i + 1, v.toLong())
                is Long -> st.setLong(i + 1, v)
                is Double -> st.setDouble(i + 1, v)
                else -> st.setString(i + 1, v.toString())
            }
        }
    }

    /** [block] as one transaction, as the app's own writes are. */
    @Synchronized
    fun <T> write(block: (SyncSql) -> T): T = try {
        block(sql).also { connection.commit() }
    } catch (e: Throwable) {
        connection.rollback()
        throw e
    }

    override suspend fun <T> transaction(block: (SyncSql) -> T): T = write(block)

    override fun close() {
        connection.close()
        file.delete()
    }
}
