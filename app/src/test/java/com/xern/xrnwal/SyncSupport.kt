package com.xern.xrnwal

import com.xern.xrnwal.data.Backup
import com.xern.xrnwal.data.BackupReader
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillTag
import com.xern.xrnwal.data.ChangeSync
import com.xern.xrnwal.data.ChangesAnswer
import com.xern.xrnwal.data.Heard
import com.xern.xrnwal.data.HomeServer
import com.xern.xrnwal.data.PushResult
import com.xern.xrnwal.data.ServerCopy
import com.xern.xrnwal.data.ServerFailure
import com.xern.xrnwal.data.ServerLogin
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.SettingsStore
import com.xern.xrnwal.data.SyncDatabase
import com.xern.xrnwal.data.SyncRows
import com.xern.xrnwal.data.SyncServer
import com.xern.xrnwal.data.SyncSql
import com.xern.xrnwal.data.SyncStore
import com.xern.xrnwal.data.SyncTables
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.net.HttpURLConnection
import java.net.ServerSocket
import java.net.URL
import java.nio.file.Files
import java.sql.Connection
import java.sql.DriverManager
import java.util.concurrent.TimeUnit

/**
 * A phone's database without a phone: a SQLite file made as Room's schema 10 makes one (as
 * MigrationTest does), with the sync's triggers, and the sync's SQL on it a transaction at a time.
 */
class JdbcSyncDatabase : SyncDatabase, AutoCloseable {
    private val file = Files.createTempFile("wallet", ".db").toFile().apply { deleteOnExit() }
    val connection: Connection = DriverManager.getConnection("jdbc:sqlite:${file.path}")

    init {
        val schema = Json.parseToJsonElement(File("schemas/com.xern.xrnwal.data.AppDatabase/10.json").readText())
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

/** The real server, server/xrnwal-sync.py, on a free port with a made-up login and a folder of its own. */
class PythonServer : AutoCloseable {
    val folder: File = Files.createTempDirectory("xrnwal-server").toFile()
    val port = ServerSocket(0).use { it.localPort }
    val address = "http://127.0.0.1:$port/xrnwal"
    private val process: Process

    init {
        val hash = ProcessBuilder(
            "python3", "-c",
            "import bcrypt, sys; print(bcrypt.hashpw(sys.argv[1].encode(), bcrypt.gensalt(4)).decode())", PASSWORD,
        ).start().let { p -> p.inputStream.bufferedReader().readText().trim().also { p.waitFor() } }
        File(folder, "users").writeText("$USER:$hash\n")
        process = ProcessBuilder(
            "python3", File("../server/xrnwal-sync.py").absolutePath, "--port", port.toString(),
            "--data", File(folder, "data").path, "--users", File(folder, "users").path, "--no-fetch",
        ).redirectErrorStream(true).redirectOutput(File(folder, "log")).apply {
            environment()["PYTHONDONTWRITEBYTECODE"] = "1"
        }.start()
        val until = System.currentTimeMillis() + 15_000
        while (true) {
            val up = runCatching {
                (URL("$address/health").openConnection() as HttpURLConnection).run {
                    connectTimeout = 500
                    readTimeout = 500
                    responseCode == 200
                }
            }.getOrDefault(false)
            if (up) break
            check(process.isAlive && System.currentTimeMillis() < until) { "the server didn't start: " + File(folder, "log").readText() }
            Thread.sleep(50)
        }
    }

    val login = ServerLogin(address, USER, PASSWORD)

    /** The server's copy as it holds it now. */
    fun copy(): ServerCopy = HomeServer(login, "test").current()

    /** Its earlier copies, as Earlier copies lists them. */
    fun earlier() = HomeServer(login, "test").earlierCopies()

    override fun close() {
        process.destroy()
        if (!process.waitFor(5, TimeUnit.SECONDS)) process.destroyForcibly().waitFor()
        folder.deleteRecursively()
    }

    companion object {
        const val USER = "alex"
        const val PASSWORD = "made-up-login"
    }
}

/**
 * A [SyncServer] in front of another that can be cut off, as a phone offline is, and keeps what was
 * posted to it, and can lose the answer to the next post or put after doing the work.
 */
class Line(private val server: SyncServer) : SyncServer {
    var offline = false
    var loseNextAnswer = false
    val posted = mutableListOf<JsonObject>()
    var puts = 0

    private fun reach() {
        if (offline) throw ServerFailure(0)
    }

    private fun <T> answer(result: T): T {
        if (loseNextAnswer) {
            loseNextAnswer = false
            throw ServerFailure(0)
        }
        return result
    }

    override fun current() = reach().let { server.current() }
    override fun push(body: String, base: String, tag: String): PushResult {
        reach()
        puts++
        return answer(server.push(body, base, tag))
    }

    override fun postChanges(body: String): ChangesAnswer {
        reach()
        posted += Json.parseToJsonElement(body) as JsonObject
        return answer(server.postChanges(body))
    }

    override fun changesAfter(version: Long, tag: String, waitSeconds: Int): Heard = reach().let { server.changesAfter(version, tag, waitSeconds) }
    override fun earlierCopies() = reach().let { server.earlierCopies() }
    override fun earlierCopy(id: String) = reach().let { server.earlierCopy(id) }
    override fun photoNames() = reach().let { server.photoNames() }
    override fun putPhoto(name: String, file: File) = reach().let { server.putPhoto(name, file) }
    override fun getPhoto(name: String, target: File) = reach().let { server.getPhoto(name, target) }
}

/**
 * A phone: its own database, settings and sync state, writing as [com.xern.xrnwal.data.Repository]
 * writes (INSERT OR REPLACE a row, DELETE the rows going), and syncing through the real engine.
 */
class TestPhone(server: PythonServer, name: String, private val photos: Boolean = false) : AutoCloseable {
    val db = JdbcSyncDatabase()
    val settings = SettingsStore(MemoryPrefs())
    val prefs = MemoryPrefs()
    val meta = SyncStore(prefs)
    val photoFolder: File = Files.createTempDirectory("photos").toFile()
    val line = Line(HomeServer(server.login, name))
    val rows = SyncRows(photoFolder)
    val engine = ChangeSync(line, db, settings, meta, photoFolder, { photos })

    fun sync() = runBlocking { engine.sync() }

    /** Hears what came since this phone's version, waiting up to [wait] seconds, and puts it in. */
    fun listen(wait: Int = 0) = runBlocking {
        val from = meta.load()
        engine.take(engine.hear(from, wait) ?: return@runBlocking null, from)
    }

    fun <T> edit(block: (SyncSql) -> T): T = db.write(block)

    /** Writes [row] into [table] (the copy's name), as Room's REPLACE does. */
    fun put(table: String, row: Any) = edit { sql -> put(sql, table, row) }

    fun put(sql: SyncSql, table: String, row: Any) {
        val t = SyncTables.named(table)!!
        rows.write(sql, t, rows.encode(t, row))
    }

    /** As Repository.saveBill: the bill, then its tags, parts and shares in place of those it had. */
    fun saveBill(bill: Bill, tags: List<Long> = emptyList(), parts: List<BillPart> = emptyList(), shares: List<BillShare> = emptyList()) = edit { sql ->
        put(sql, "bills", bill)
        sql.execute("DELETE FROM BillTag WHERE billId = ? AND tagId NOT IN (${tags.joinToString()})", bill.id)
        tags.forEach { put(sql, "billTags", BillTag(bill.id, it)) }
        sql.execute("DELETE FROM BillPart WHERE billId = ? AND categoryId NOT IN (${parts.joinToString { it.categoryId.toString() }})", bill.id)
        sql.execute("DELETE FROM BillShare WHERE billId = ? AND accountId NOT IN (${shares.joinToString { it.accountId.toString() }})", bill.id)
        parts.forEach { put(sql, "billParts", it) }
        shares.forEach { put(sql, "billShares", it) }
    }

    /** As Repository.deleteBill. */
    fun deleteBill(id: Long) = edit { sql ->
        sql.execute("DELETE FROM BillTag WHERE billId = ?", id)
        sql.execute("DELETE FROM BillPart WHERE billId = ?", id)
        sql.execute("DELETE FROM BillShare WHERE billId = ?", id)
        sql.execute("DELETE FROM Bill WHERE id = ?", id)
    }

    /** As Repository.deletePerson. */
    fun deletePerson(id: Long) = edit { sql ->
        sql.execute("UPDATE Bill SET accountId = NULL WHERE accountId = ?", id)
        sql.execute("UPDATE Bill SET toAccountId = NULL WHERE toAccountId = ?", id)
        sql.execute("DELETE FROM BalanceAdjustment WHERE accountId = ?", id)
        sql.execute("DELETE FROM BillShare WHERE accountId = ?", id)
        sql.execute("DELETE FROM Account WHERE id = ?", id)
    }

    fun document(): String = db.write { rows.document(it, settings.export()) }

    fun wallet(): Backup = BackupReader.read(document())

    fun bills(): List<Bill> = wallet().bills

    /** The changes waiting: (table, rowKey, fields). */
    fun waiting(): List<Triple<String, String, String>> = edit { sql ->
        sql.query("SELECT tableName, rowKey, fields FROM pendingChanges ORDER BY seq")
            .map { Triple(it["tableName"] as String, it["rowKey"] as String, it["fields"] as String) }
    }

    override fun close() {
        db.close()
        photoFolder.deleteRecursively()
    }
}

/** [text], a copy, with its settings read and its version left out, for comparing two copies' wallets. */
fun walletOf(text: String): Backup {
    val backup = BackupReader.read(text).inOrder()
    val settings = Json { ignoreUnknownKeys = true }.decodeFromString(Settings.serializer(), backup.settings)
    return backup.copy(version = 0, settings = Json.encodeToString(Settings.serializer(), settings))
}
