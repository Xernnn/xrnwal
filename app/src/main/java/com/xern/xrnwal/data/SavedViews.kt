package com.xern.xrnwal.data

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.Serializable

/**
 * A view saved on the laptop's analysis page (docs/next.md part 7): a grid with its filters, named.
 * [spec] is the page's own JSON, kept as text; the phone only keeps it, so it syncs.
 */
@Serializable
@Entity
data class SavedView(
    @PrimaryKey val id: Long = 0,
    val name: String,
    val spec: String = "{}",
    val sort: Int = 0,
)

@Dao
interface ViewDao {
    @Query("SELECT * FROM SavedView ORDER BY sort, id") fun views(): Flow<List<SavedView>>
    @Query("SELECT * FROM SavedView") suspend fun viewsNow(): List<SavedView>

    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: SavedView): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertViews(values: List<SavedView>)

    /** Saves [value], a new one (id 0) under a new id ([Ids]), and returns its id. */
    suspend fun put(value: SavedView): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun putViews(values: List<SavedView>) = insertViews(values.map { it.copy(id = Ids.orNew(it.id)) })

    @Delete suspend fun delete(value: SavedView)
    @Query("DELETE FROM SavedView") suspend fun clearViews()
}
