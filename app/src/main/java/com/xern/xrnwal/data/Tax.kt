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
 * A tax label ("Work", "Study", "Donations"; docs/next.md part 4). A bill can have one
 * ([Bill.taxId]), and a category can give one to its new bills ([Category.taxId]).
 */
@Serializable
@Entity
data class TaxKind(
    @PrimaryKey val id: Long = 0,
    val name: String,
    val sort: Int = 0,
)

@Dao
interface TaxDao {
    @Query("SELECT * FROM TaxKind ORDER BY sort, id") fun taxKinds(): Flow<List<TaxKind>>
    @Query("SELECT * FROM TaxKind") suspend fun taxKindsNow(): List<TaxKind>

    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: TaxKind): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertTaxKinds(values: List<TaxKind>)

    /** Saves [value], a new one (id 0) under a new id ([Ids]), and returns its id. */
    suspend fun put(value: TaxKind): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun putTaxKinds(values: List<TaxKind>) = insertTaxKinds(values.map { it.copy(id = Ids.orNew(it.id)) })

    @Delete suspend fun delete(value: TaxKind)
    /** The bills and categories that had label [id] lose it. */
    @Query("UPDATE Bill SET taxId = NULL WHERE taxId = :id") suspend fun detachBills(id: Long)
    @Query("UPDATE Category SET taxId = NULL WHERE taxId = :id") suspend fun detachCategories(id: Long)
    @Query("DELETE FROM TaxKind") suspend fun clearTaxKinds()
}
