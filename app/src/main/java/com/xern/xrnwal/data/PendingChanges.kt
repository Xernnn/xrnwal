package com.xern.xrnwal.data

import androidx.room.Dao
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query

/**
 * A row this phone changed and hasn't sent yet (docs/next.md part 1): of table [tableName], keyed by
 * [rowKey], at [atMillis]. The phone's own, never in a backup or the server's copy. [seq] counts up,
 * so what was sent can be cleared up to the last one sent while later changes wait.
 */
@Entity(tableName = "pendingChanges")
data class PendingChange(
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
    val tableName: String,
    val rowKey: String,
    val atMillis: Long,
)

@Dao
interface PendingChangeDao {
    @Insert suspend fun insert(change: PendingChange): Long

    /** The changes up to and including [seq], oldest first. */
    @Query("SELECT * FROM pendingChanges WHERE seq <= :seq ORDER BY seq") suspend fun upTo(seq: Long): List<PendingChange>

    /** Clears the changes up to and including [seq]: those sent. */
    @Query("DELETE FROM pendingChanges WHERE seq <= :seq") suspend fun deleteUpTo(seq: Long)

    /** The newest change's [PendingChange.seq], or null with none waiting. */
    @Query("SELECT MAX(seq) FROM pendingChanges") suspend fun lastSeq(): Long?
}
