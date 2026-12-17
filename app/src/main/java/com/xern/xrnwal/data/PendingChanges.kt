package com.xern.xrnwal.data

import androidx.room.Dao
import androidx.room.Entity
import androidx.room.PrimaryKey
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

/**
 * A row this phone changed and hasn't sent yet (docs/next.md part 1): of table [tableName] (as the
 * copy names it), keyed by [rowKey] (its `id` as the server takes it, JSON: `2731`, `"USD"`,
 * `{"billId":7,"tagId":2}`), at [atMillis]. [fields] says what changed: the fields an edit changed,
 * each after a comma, `*` for a row made here, `-` for one deleted. Written by the triggers of
 * [SyncTables.triggers] in the same transaction as the change, never by the app itself. The phone's
 * own, never in a backup or the server's copy. [seq] counts up, so what was sent can be cleared up
 * to the last one sent while later changes wait.
 */
@Entity(tableName = "pendingChanges")
data class PendingChange(
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
    val tableName: String,
    val rowKey: String,
    val atMillis: Long,
    val fields: String = "",
)

@Dao
interface PendingChangeDao {
    /** The newest change's [PendingChange.seq], or null with none waiting, as it changes. */
    @Query("SELECT MAX(seq) FROM pendingChanges") fun lastSeqFlow(): Flow<Long?>

    /** Forgets every change waiting: the wallet was replaced whole, or this phone stopped syncing. */
    @Query("DELETE FROM pendingChanges") suspend fun deleteAll()
}
