package com.xern.xrnwal.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.File

/**
 * The settings as the sync sees them ([SettingsStore] on the phone): the keys of the copy's settings
 * changed here and not yet sent, each with when, and the server's put in without counting as this
 * phone's own. The app lock and the view stay this phone's ([Settings.withoutLock], [Settings.withViewOf]).
 */
interface SyncSettings {
    /** The settings as the copy has them. */
    fun export(): String

    /** Keys changed here and not sent yet, with when each was last changed. */
    fun waiting(): Map<String, Long>

    /** [keys] as the copy has them: JsonNull for one left out. */
    fun values(keys: Collection<String>): Map<String, JsonElement>

    /** [sent] reached the server: each key goes from [waiting] unless it changed again since. */
    fun sent(sent: Map<String, Long>)

    /** Throws [UnusableBackup] when [values] from the server would leave settings this app can't use. */
    fun check(values: Map<String, JsonElement>)

    /** The server's [values], JsonNull taking a key out; keys waiting here keep this phone's value. */
    fun take(values: Map<String, JsonElement>)

    /** The settings string of a whole copy, keeping this phone's waiting keys when [keepWaiting], forgetting them otherwise. */
    fun replace(text: String, keepWaiting: Boolean)

    /** Just before changes go up: they name the ledger Home shows ([Settings.homeLedger]). */
    fun beforeSending()

    /** Marks each key whose value here differs from [text], a copy's settings, as changed here now and not sent. */
    fun changedSince(text: String)
}

/** What the app does once changes from the server are in: drafts whose bills went wait again, reminders are set again. */
interface SyncHooks {
    /** [goneBills]: the bills taken away, as they were; [reminders]: the reminders made, changed or deleted. */
    suspend fun landed(goneBills: Map<Long, Bill>, reminders: Set<Long>) {}
}

/**
 * Keeps the phone and the server's copy matching a change at a time (docs/feature-spec.md, "Sync" and
 * "Sending changes").
 *
 * Every change to the wallet is recorded as it is written ([SyncTables.triggers]) and goes up as only
 * the fields it changed, each at the time it was made, so the server can keep both of two edits made
 * at once on two devices and the later of two to one field. What other devices did comes back in the
 * same answer, or while the app is open from the server's long poll, and is put in in one
 * transaction whose own recorded changes are dropped, so nothing that came down goes back up. A field
 * changed here and not yet sent keeps this phone's value until the server has it.
 *
 * The whole copy is still sent or taken where changes can't say it: the first sync with a server (a
 * new phone, a reinstalled one, one whose data was all deleted), a server that lost its log (410) or
 * had a part of its copy replaced whole, and a restore, which replaces every device's wallet. (The
 * first sync after the update from 1.7.2, which recorded no changes, finds them instead: [adopt].) None of
 * them overwrites the server's copy unless it is the version this phone last had (If-Match), or the
 * owner restored one, and the server files each copy it replaces under Earlier copies.
 */
class ChangeSync(
    private val server: SyncServer,
    private val db: SyncDatabase,
    private val settings: SyncSettings,
    private val meta: SyncMetaStore,
    private val photoFolder: File,
    private val photos: () -> Boolean,
    private val hooks: SyncHooks = object : SyncHooks {},
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val rows = SyncRows(photoFolder)
    private val json = Json { ignoreUnknownKeys = true }

    /** A change waiting in pendingChanges. */
    private class Waiting(val seq: Long, val table: String, val rowKey: String, val at: Long, val fields: String)

    /** A row of a synced table: its table's name and its key's values. */
    private data class RowRef(val table: String, val key: List<Any>)

    /** What changed here since the changes sent: rows made again or deleted here, and fields edited. */
    private class Mine(val made: Boolean, val deleted: Boolean, val fields: Set<String>)

    /** What changes from the server did, for [SyncHooks.landed] and the photos to fetch. */
    private class Effects {
        val goneBills = HashMap<Long, Bill>()
        val reminders = HashSet<Long>()
        val photos = LinkedHashSet<String>()
        val settings = LinkedHashMap<String, JsonElement>()
    }

    /**
     * Sends what waits here and puts in what came meanwhile. On a phone that matched no copy yet, the
     * first sync instead; after a restore, the whole wallet over the server's.
     */
    suspend fun sync(): SyncOutcome {
        var sent = false
        repeat(MAX_ROUNDS) {
            val state = meta.load()
            when {
                state.version == null -> return firstSync().also { fetchMissingPhotos() }
                state.owed -> putWhole(state)
                state.fromWholeCopies -> {
                    adopt(state)
                    return@repeat
                }
                !sendWaiting(state) -> return (if (sent) SyncOutcome.Uploaded else catchUp(state)).also { fetchMissingPhotos() }
            }
            sent = true
        }
        return SyncOutcome.Uploaded
    }

    /** Whether anything waits here to be sent. */
    suspend fun hasWaiting(): Boolean = settings.waiting().isNotEmpty() || db.transaction { lastSeq(it) } > 0

    /**
     * Asks the server for the changes after the copy this phone has, waiting up to [waitSeconds] for
     * some. Holds nothing while it waits; [take] puts in what came. Null while there is nothing to ask
     * from: no copy matched yet, or a whole wallet owed.
     */
    fun hear(from: SyncMeta, waitSeconds: Int): Heard? {
        val version = from.version ?: return null
        if (from.owed || from.fromWholeCopies) return null
        return server.changesAfter(version, from.tag, waitSeconds)
    }

    /**
     * Puts in what [hear] heard after [from]. Nothing when this phone has moved on since (a send
     * brought the same changes and its own after them): it would put older values back.
     */
    suspend fun take(heard: Heard, from: SyncMeta): SyncOutcome {
        val state = meta.load()
        if (state.version != from.version || state.tag != from.tag || state.owed || state.fromWholeCopies) return SyncOutcome.UpToDate
        return when (heard) {
            Heard.Nothing -> {
                meta.save(state.copy(syncedAt = clock()))
                SyncOutcome.UpToDate
            }
            Heard.Behind -> {
                recover()
                sync()
                SyncOutcome.Downloaded
            }
            is Heard.Changes -> {
                land(heard.changes, emptyList(), heard.version, heard.tag)
                SyncOutcome.Downloaded
            }
        }
    }

    private suspend fun catchUp(state: SyncMeta): SyncOutcome = take(hear(state, 0) ?: return SyncOutcome.UpToDate, state)

    /**
     * Brings back a copy the server kept, for every device: what waits here goes up first, so it is
     * kept under Earlier copies too, then the copy replaces this phone's wallet and goes over the
     * server's whole.
     */
    suspend fun restoreEarlier(id: String): SyncOutcome {
        sync()
        val backup = BackupReader.read(server.earlierCopy(id))
        if (photos()) fetchPhotos(backup.bills.mapNotNull { it.photo })
        repeat(MAX_ROUNDS) {
            // A change saved since that sync goes up before it is replaced.
            val effects = db.transaction { sql ->
                if (lastSeq(sql) > 0) return@transaction null
                replaceAll(sql, backup)
            }
            if (effects == null || settings.waiting().isNotEmpty()) {
                sync()
                return@repeat
            }
            settings.replace(backup.settings, keepWaiting = false)
            meta.save(meta.load().copy(owed = true))
            hooks.landed(effects.goneBills, effects.reminders)
            return sync()
        }
        throw ServerFailure(0)
    }

    // The first sync, and the whole copy.

    /**
     * This phone matched no copy yet. An empty server takes this phone's; one holding the same copy is
     * joined; otherwise this phone takes the server's, as a new phone takes the copy another phone
     * made. A phone with bills of its own the server lacks files its copy on the server first, under
     * Earlier copies, so they can be brought back from there.
     */
    private suspend fun firstSync(): SyncOutcome {
        repeat(MAX_ROUNDS) {
            val (document, seq) = db.transaction { sql -> rows.document(sql, settings.export()) to lastSeq(sql) }
            val waiting = settings.waiting()
            val hash = sha256(document)
            val copy = server.current()
            val state = meta.load()
            when {
                copy.version == 0L -> {
                    if (photos()) sendPhotos(namesIn(document))
                    meta.save(state.copy(unanswered = (state.unanswered + hash).distinct().takeLast(MAX_UNANSWERED)))
                    val answer = server.push(document, "0", "") as? PushResult.Accepted ?: return@repeat
                    matched(answer.version, answer.tag, hash, seq, waiting)
                    return SyncOutcome.Uploaded
                }
                copy.hash == hash -> {
                    matched(copy.version, copy.tag, hash, seq, waiting)
                    return SyncOutcome.UpToDate
                }
                // This phone's own upload, whose answer was lost: what changed here since goes up as changes.
                copy.hash in state.unanswered -> {
                    matched(copy.version, copy.tag, copy.hash, 0, emptyMap())
                    return sync()
                }
                else -> {
                    val taken = takeServers(copy, document) ?: return@repeat
                    return taken
                }
            }
        }
        throw ServerFailure(0)
    }

    /** This phone now matches the server's copy [version]: what [seq] and [waiting] covered is in it. */
    private suspend fun matched(version: Long, tag: String, hash: String, seq: Long, waiting: Map<String, Long>) {
        db.transaction { sql -> sql.execute("DELETE FROM pendingChanges WHERE seq <= ?", seq) }
        settings.sent(waiting)
        meta.save(SyncMeta(version, hash, syncedAt = clock(), tag = tag))
    }

    /** See [firstSync]. Null when the server was written to meanwhile, to look again. */
    private suspend fun takeServers(found: ServerCopy, document: String): SyncOutcome? {
        val backup = BackupReader.read(found.body)
        var copy = found
        val there = backup.bills.mapTo(HashSet()) { it.id }
        val own = db.transaction { sql -> rows.readAll(sql, SyncTables.named("bills")!!).any { (it["id"] as? JsonPrimitive)?.longOrNull !in there } }
        if (own) {
            if (photos()) sendPhotos(namesIn(document))
            val filed = server.push(document, copy.version.toString(), copy.tag) as? PushResult.Accepted ?: return null
            val back = server.push(copy.body, filed.version.toString(), filed.tag) as? PushResult.Accepted ?: return null
            copy = copy.copy(version = back.version, tag = back.tag)
        }
        if (photos()) fetchPhotos(backup.bills.mapNotNull { it.photo })
        val effects = db.transaction { sql ->
            replaceAll(sql, backup).also { sql.execute("DELETE FROM pendingChanges") }
        }
        settings.replace(backup.settings, keepWaiting = false)
        meta.save(SyncMeta(copy.version, copy.hash, syncedAt = clock(), tag = copy.tag))
        hooks.landed(effects.goneBills, effects.reminders)
        return SyncOutcome.Downloaded
    }

    /**
     * Puts this phone's wallet over the server's whole, after a restore. The copy it replaces is
     * filed under Earlier copies. One written meanwhile is replaced all the same, being filed too:
     * the restore was asked for.
     */
    private suspend fun putWhole(state: SyncMeta) {
        val (document, seq) = db.transaction { sql -> rows.document(sql, settings.export()) to lastSeq(sql) }
        val waiting = settings.waiting()
        val hash = sha256(document)
        if (photos()) sendPhotos(namesIn(document))
        val unanswered = (state.unanswered + hash).distinct().takeLast(MAX_UNANSWERED)
        meta.save(state.copy(unanswered = unanswered))
        var base = state.version?.toString() ?: "0"
        var tag = state.tag
        repeat(MAX_ROUNDS) {
            when (val answer = server.push(document, base, tag)) {
                is PushResult.Accepted -> return matched(answer.version, answer.tag, hash, seq, waiting)
                is PushResult.Stale -> {
                    if (answer.hash in unanswered) {
                        // An upload of this one whose answer was lost. What changed since goes up as changes.
                        meta.save(SyncMeta(answer.version, answer.hash, syncedAt = clock(), tag = answer.tag))
                        return
                    }
                    base = answer.version.toString()
                    tag = answer.tag
                }
            }
        }
        throw ServerFailure(0)
    }

    /**
     * The server can't say what came after this phone's version (410), or replaced part of its copy
     * whole: its copy replaces this phone's, and the changes waiting here are made again on it, to be
     * sent from its version. A server that lost everything is filled again by the next sync.
     */
    private suspend fun recover() {
        val copy = server.current()
        if (copy.version == 0L) {
            meta.save(SyncMeta(syncedAt = meta.load().syncedAt))
            return
        }
        val backup = BackupReader.read(copy.body)
        if (photos()) fetchPhotos(backup.bills.mapNotNull { it.photo })
        val effects = db.transaction { sql ->
            val keep = outgoing(sql, waitingRows(sql))
            val before = lastSeq(sql)
            val effects = replaceAll(sql, backup)
            keep.forEach { apply(sql, it, emptyMap(), Effects()) }
            sql.execute("DELETE FROM pendingChanges WHERE seq > ?", before)
            effects
        }
        settings.replace(backup.settings, keepWaiting = true)
        meta.save(SyncMeta(copy.version, copy.hash, syncedAt = clock(), tag = copy.tag))
        hooks.landed(effects.goneBills, effects.reminders)
    }

    // The update from whole copies.

    /**
     * The first sync after the update from 1.7.2 or earlier, which synced whole copies and recorded no
     * changes: what changed here since that sync waits in no pendingChanges row. This phone's wallet is
     * compared with the copy it last had, and each row and setting that differs is recorded as changed
     * here, to go up as changes over whatever the server has had since. That copy is the server's own
     * while nothing came since, otherwise an earlier copy the server kept with its version and tag.
     * Without it, only the rows the server lacks are recorded, as made here, and the server's copy is
     * taken for the rest. A server with no copy takes this phone's whole, as from a new phone.
     */
    private suspend fun adopt(state: SyncMeta) {
        val copy = server.current()
        if (copy.version == 0L) {
            meta.save(SyncMeta(syncedAt = state.syncedAt))
            return
        }
        val base = if (copy.version == state.version && copy.tag == state.tag) {
            copy.body
        } else {
            server.earlierCopies().firstOrNull { it.version == state.version && it.tag.isNotEmpty() && it.tag == state.tag }
                ?.let { server.earlierCopy(it.id) }
        }
        if (base != null) {
            val backup = BackupReader.read(base)
            db.transaction { sql -> recordSince(sql, backup) }
            settings.changedSince(backup.settings)
            meta.save(state.copy(fromWholeCopies = false))
            return
        }
        db.transaction { sql ->
            val before = lastSeq(sql)
            recordSince(sql, BackupReader.read(copy.body))
            sql.execute("DELETE FROM pendingChanges WHERE seq > ? AND fields <> ?", before, SyncTables.MADE)
        }
        recover()
    }

    /**
     * Records how this phone's wallet differs from [base] as changes made here, inside a transaction
     * already open: the tables are filled from [base], what that recorded is dropped, and this phone's
     * rows are put back, those [base] has and this phone doesn't deleted, so the triggers record each
     * row made, deleted or edited, as they record the app's own writes.
     */
    private fun recordSince(sql: SyncSql, base: Backup) {
        val mine = SyncTables.all.associateWith { rows.readAll(sql, it) }
        val before = lastSeq(sql)
        replaceAll(sql, base)
        sql.execute("DELETE FROM pendingChanges WHERE seq > ?", before)
        for (table in SyncTables.all.asReversed()) {
            val kept = mine.getValue(table).mapNotNullTo(HashSet()) { keyOfRow(table, it) }
            for (row in rows.readAll(sql, table)) {
                val key = keyOfRow(table, row) ?: continue
                if (key !in kept) rows.delete(sql, table, key)
            }
        }
        // Rows already here go up as they are, as every other change of this phone's does.
        for (table in SyncTables.all) mine.getValue(table).forEach { rows.write(sql, table, it, checked = false) }
    }

    /** The values of [row]'s key, as [SyncRows.keyOf] gives them. */
    private fun keyOfRow(table: SyncTable<*>, row: JsonObject): List<Any>? {
        val id = if (table.keys.size == 1) row[table.keys.single()] ?: return null else JsonObject(table.keys.associateWith { row[it] ?: return null })
        return rows.keyOf(table, id)
    }

    /** Every synced table emptied and filled from [backup], inside a transaction already open. */
    private fun replaceAll(sql: SyncSql, backup: Backup): Effects {
        val effects = Effects()
        val bills = SyncTables.named("bills")!!
        rows.readAll(sql, bills).forEach { row -> (rows.decode(bills, row, checked = false) as Bill).let { effects.goneBills[it.id] = it } }
        val reminders = SyncTables.named("reminders")!!
        rows.readAll(sql, reminders).forEach { row -> (row["id"] as? JsonPrimitive)?.longOrNull?.let(effects.reminders::add) }
        val tables = rows.tablesOf(backup)
        for (table in SyncTables.all) {
            sql.execute("DELETE FROM `${table.sql}`")
            tables[table.name].orEmpty().forEach { rows.write(sql, table, rows.encode(table, it)) }
        }
        effects.reminders += backup.reminders.map { it.id }
        return effects
    }

    // Sending changes.

    /** Sends what waits here, and puts in the answer. False with nothing to send. */
    private suspend fun sendWaiting(state: SyncMeta): Boolean {
        if (!hasWaiting()) return false
        settings.beforeSending()
        val (changes, upTo) = db.transaction { sql ->
            val waiting = waitingRows(sql, limit = BATCH)
            outgoing(sql, waiting) to (waiting.lastOrNull()?.seq ?: 0L)
        }
        val sentSettings = settings.waiting()
        val all = changes + settingsChanges(sentSettings)
        if (all.isEmpty()) {
            // Only marks of saves that changed nothing.
            db.transaction { sql -> sql.execute("DELETE FROM pendingChanges WHERE seq <= ?", upTo) }
            return false
        }
        if (photos()) sendPhotos(changes.mapNotNull { photoOf(it) })
        val body = buildJsonObject {
            put("base", state.version!!)
            put("tag", state.tag)
            put("copyVersion", BACKUP_VERSION)
            put("changes", JsonArray(all))
        }
        when (val answer = server.postChanges(body.toString())) {
            is ChangesAnswer.Merged -> land(answer.others + answer.applied, answer.gone, answer.version, answer.tag, upTo, sentSettings)
            ChangesAnswer.Behind -> recover()
            ChangesAnswer.NoCopy -> putOver()
        }
        return true
    }

    /**
     * The server has no copy, or one it can't change row by row (409): this phone's goes up whole, over
     * the version there (If-Match), which the server files under Earlier copies. One another device
     * put meanwhile that this phone can read is taken instead, with the changes waiting here made
     * again on it, as after a 410.
     */
    private suspend fun putOver() {
        val copy = server.current()
        if (copy.version > 0 && runCatching { BackupReader.read(copy.body) }.isSuccess) return recover()
        val (document, seq) = db.transaction { sql -> rows.document(sql, settings.export()) to lastSeq(sql) }
        val waiting = settings.waiting()
        if (photos()) sendPhotos(namesIn(document))
        val answer = server.push(document, copy.version.toString(), copy.tag) as? PushResult.Accepted ?: return
        matched(answer.version, answer.tag, sha256(document), seq, waiting)
    }

    /** The changes waiting in pendingChanges after [after], oldest first. */
    private fun waitingRows(sql: SyncSql, after: Long = 0, limit: Int = Int.MAX_VALUE): List<Waiting> =
        sql.query(
            "SELECT seq, tableName, rowKey, atMillis, fields FROM pendingChanges WHERE seq > ? ORDER BY seq LIMIT ?",
            after, limit.toLong(),
        ).map {
            Waiting(it["seq"] as Long, it["tableName"] as String, it["rowKey"] as String, it["atMillis"] as Long, it["fields"] as String)
        }

    private fun lastSeq(sql: SyncSql): Long = sql.query("SELECT MAX(seq) AS last FROM pendingChanges").firstOrNull()?.get("last") as Long? ?: 0L

    private fun refOf(table: String, id: JsonElement): RowRef? {
        val t = SyncTables.named(table) ?: return null
        return rows.keyOf(t, id)?.let { RowRef(t.name, it) }
    }

    private fun refOf(waiting: Waiting): RowRef? =
        runCatching { json.parseToJsonElement(waiting.rowKey) }.getOrNull()?.let { refOf(waiting.table, it) }

    /**
     * [waiting] as the changes the server takes, a row at a time in the order each was first changed
     * here, so a row comes before the rows made for it. Each with its values as they are now: a row
     * made here with every field, `new`; one gone with a delete; an edit with only the fields it
     * changed, each sent at the time it last changed.
     */
    private fun outgoing(sql: SyncSql, waiting: List<Waiting>): List<JsonObject> {
        val byRow = LinkedHashMap<RowRef, MutableList<Waiting>>()
        for (w in waiting) refOf(w)?.let { byRow.getOrPut(it) { mutableListOf() } += w }
        return byRow.flatMap { (ref, ops) ->
            val table = SyncTables.named(ref.table)!!
            val id = rows.idOf(table, ref.key)
            val now = rows.read(sql, table, ref.key)
            val last = ops.maxOf { it.at }
            when {
                // Even one made here and deleted before it went: another device can have made the same
                // row, a bill's part keyed by bill and category, and the server takes it as gone.
                now == null -> listOf(change(table.name, id, delete = true, at = last))
                ops.any { it.fields == SyncTables.MADE } -> listOf(change(table.name, id, set = now, new = true, at = last))
                else -> {
                    val fieldAt = LinkedHashMap<String, Long>()
                    for (op in ops) {
                        for (field in op.fields.split(',')) {
                            if (field.isEmpty() || field in table.keys || table.column(field) == null) continue
                            fieldAt[field] = maxOf(fieldAt[field] ?: op.at, op.at)
                        }
                    }
                    fieldAt.entries.groupBy({ it.value }, { it.key }).toSortedMap().map { (at, fields) ->
                        change(table.name, id, set = JsonObject(fields.associateWith { now[it] ?: JsonNull }), at = at)
                    }
                }
            }
        }
    }

    private fun change(table: String, id: JsonElement, set: JsonObject? = null, new: Boolean = false, delete: Boolean = false, at: Long) =
        buildJsonObject {
            put("table", table)
            put("id", id)
            if (delete) put("delete", true)
            if (set != null) put("set", set)
            if (new) put("new", true)
            put("at", at)
        }

    /** The settings waiting here, a change for each time they were changed at. */
    private fun settingsChanges(waiting: Map<String, Long>): List<JsonObject> {
        if (waiting.isEmpty()) return emptyList()
        val values = settings.values(waiting.keys)
        return waiting.entries.groupBy({ it.value }, { it.key }).toSortedMap().map { (at, keys) ->
            buildJsonObject {
                put("settings", JsonObject(keys.associateWith { values[it] ?: JsonNull }))
                put("at", at)
            }
        }
    }

    // Putting changes from the server in.

    /**
     * Puts [changes] from the server, then deletes the rows in [gone], in one transaction, and drops
     * the changes it recorded doing so: they are the server's, not this phone's. A row or field
     * changed here since the changes sent (all of them for [sentUpTo] 0) keeps this phone's value,
     * which goes up next. With [sentUpTo], the changes sent are cleared, and [sentSettings] too.
     */
    private suspend fun land(
        changes: List<JsonObject>,
        gone: List<JsonObject>,
        version: Long,
        tag: String,
        sentUpTo: Long = 0,
        sentSettings: Map<String, Long> = emptyMap(),
    ) {
        var whole = false
        for (c in changes) {
            val top = c["top"] as? JsonObject ?: continue
            val copyVersion = (top["version"] as? JsonPrimitive)?.longOrNull
            if (copyVersion != null && copyVersion > BACKUP_VERSION) throw UnusableBackup("it was made by a newer version of the app")
            if (top.keys.any { it != "version" }) whole = true
        }
        val newSettings = LinkedHashMap<String, JsonElement>()
        changes.forEach { c -> (c["settings"] as? JsonObject)?.let(newSettings::putAll) }
        if (whole) {
            // A table or the settings replaced whole by a copy put over the server's: read the copy.
            if (sentUpTo > 0) db.transaction { sql -> sql.execute("DELETE FROM pendingChanges WHERE seq <= ?", sentUpTo) }
            settings.sent(sentSettings)
            recover()
            return
        }
        settings.check(newSettings)
        val effects = db.transaction { sql ->
            val before = lastSeq(sql)
            val mine = mineSince(waitingRows(sql, after = sentUpTo))
            val effects = Effects()
            changes.forEach { apply(sql, it, mine, effects) }
            gone.forEach { g ->
                val ref = refOf((g["table"] as? JsonPrimitive)?.content.orEmpty(), g["id"] ?: JsonNull) ?: return@forEach
                if (mine[ref]?.made != true) remove(sql, ref, effects)
            }
            sql.execute("DELETE FROM pendingChanges WHERE seq > ?", before)
            if (sentUpTo > 0) sql.execute("DELETE FROM pendingChanges WHERE seq <= ?", sentUpTo)
            effects
        }
        settings.sent(sentSettings)
        if (effects.settings.isNotEmpty()) settings.take(effects.settings)
        meta.save(SyncMeta(version, syncedAt = clock(), tag = tag))
        hooks.landed(effects.goneBills, effects.reminders)
        if (photos()) fetchPhotos(effects.photos)
    }

    private fun mineSince(waiting: List<Waiting>): Map<RowRef, Mine> =
        waiting.groupBy { refOf(it) }.filterKeys { it != null }.map { (ref, ops) ->
            ref!! to Mine(
                made = ops.any { it.fields == SyncTables.MADE },
                deleted = ops.last().fields == SyncTables.DELETED,
                fields = ops.flatMap { it.fields.split(',') }.filter { it.isNotEmpty() }.toSet(),
            )
        }.toMap()

    /** One change from the server into the wallet, unless what [mine] says changed here since has the last word here. */
    private fun apply(sql: SyncSql, change: JsonObject, mine: Map<RowRef, Mine>, effects: Effects) {
        (change["settings"] as? JsonObject)?.let { effects.settings.putAll(it); return }
        val table = SyncTables.named((change["table"] as? JsonPrimitive)?.content ?: return) ?: return
        val key = rows.keyOf(table, change["id"] ?: return) ?: return
        val ref = RowRef(table.name, key)
        val here = mine[ref]
        if ((change["delete"] as? JsonPrimitive)?.booleanOrNull == true) {
            // Made again here since: it goes up as new, and the server keeps the later.
            if (here?.made != true) remove(sql, ref, effects)
            return
        }
        val set = change["set"] as? JsonObject ?: return
        if (here != null && (here.made || here.deleted)) return
        val now = rows.read(sql, table, key)
        val fields = if (here == null) set else JsonObject(set.filterKeys { it !in here.fields })
        if (now == null) {
            // A row this phone doesn't have takes only a whole one: an edit of one deleted here is nothing.
            if ((change["new"] as? JsonPrimitive)?.booleanOrNull != true) return
            rows.write(sql, table, JsonObject(fields + keyFields(table, key)))
        } else {
            if (fields.isEmpty()) return
            rows.write(sql, table, JsonObject(now + fields))
        }
        if (table.name == "reminders") effects.reminders += key.single() as Long
        if (table.name == "bills") (fields["photo"] as? JsonPrimitive)?.takeIf { it.isString }?.let { effects.photos += File(it.content).name }
    }

    private fun keyFields(table: SyncTable<*>, key: List<Any>): Map<String, JsonElement> =
        table.keys.zip(key) { k, v -> k to (if (v is String) JsonPrimitive(v) else JsonPrimitive(v as Long)) }.toMap()

    private fun remove(sql: SyncSql, ref: RowRef, effects: Effects) {
        val table = SyncTables.named(ref.table)!!
        val was = rows.read(sql, table, ref.key) ?: return
        if (table.name == "bills") (rows.decode(table, was, checked = false) as Bill).let { effects.goneBills[it.id] = it }
        if (table.name == "reminders") effects.reminders += ref.key.single() as Long
        rows.delete(sql, table, ref.key)
    }

    // Photos keep their own path: up before the bills naming them, down after.

    private fun photoOf(change: JsonObject): String? =
        if ((change["table"] as? JsonPrimitive)?.content != "bills") null
        else ((change["set"] as? JsonObject)?.get("photo") as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun namesIn(document: String): List<String> = BackupReader.photoNames(document)

    private fun sendPhotos(names: Collection<String>) {
        val here = names.map { File(it).name }.filter(::isSafePhotoName).filter { File(photoFolder, it).exists() }.distinct()
        if (here.isEmpty()) return
        val have = server.photoNames()
        here.filterNot(have::contains).forEach { server.putPhoto(it, File(photoFolder, it)) }
    }

    private fun fetchPhotos(names: Collection<String>) {
        names.map { File(it).name }.filter(::isSafePhotoName).distinct()
            .filterNot { File(photoFolder, it).exists() }
            .forEach { server.getPhoto(it, File(photoFolder, it)) }
    }

    /** The photos of bills here whose files never came, a photo that wouldn't come before, say. */
    private suspend fun fetchMissingPhotos() {
        if (!photos()) return
        val names = db.transaction { sql ->
            sql.query("SELECT photo FROM `Bill` WHERE photo IS NOT NULL").mapNotNull { (it["photo"] as? String)?.let { p -> File(p).name } }
        }
        fetchPhotos(names)
    }

    private companion object {
        /** How many times one sync goes round: sends that brought more to send, copies written meanwhile. */
        const val MAX_ROUNDS = 5

        /** The most changes waiting that go in one request, well inside the server's 8 MB. */
        const val BATCH = 5000

        const val MAX_UNANSWERED = 20
    }
}
