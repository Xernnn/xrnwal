package com.xern.xrnwal.data

import androidx.room.Dao
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.Serializable

/**
 * One part of a bill shared out over several categories (docs/next.md part 3): [amountCents] of it, in
 * the bill's currency, under [categoryId]. A bill's parts add up to it; one without parts is all its
 * own category's. docs/cases/allocation.json says how each counts.
 */
@Serializable
@Entity(primaryKeys = ["billId", "categoryId"], indices = [Index("categoryId")])
data class BillPart(
    val billId: Long,
    val categoryId: Long,
    val amountCents: Long,
    val note: String = "",
)

/**
 * What a person ([AccountKind.PERSON] account [accountId]) owes you for a bill you paid
 * (docs/next.md part 3): [amountCents] of it, in the bill's currency.
 */
@Serializable
@Entity(primaryKeys = ["billId", "accountId"], indices = [Index("accountId")])
data class BillShare(
    val billId: Long,
    val accountId: Long,
    val amountCents: Long,
)

@Dao
interface SplitDao {
    @Query("SELECT * FROM BillPart ORDER BY billId, categoryId") fun parts(): Flow<List<BillPart>>
    @Query("SELECT * FROM BillShare ORDER BY billId, accountId") fun shares(): Flow<List<BillShare>>
    @Query("SELECT * FROM BillPart") suspend fun partsNow(): List<BillPart>
    @Query("SELECT * FROM BillShare") suspend fun sharesNow(): List<BillShare>
    @Query("SELECT * FROM BillPart WHERE billId = :billId") suspend fun partsNow(billId: Long): List<BillPart>
    @Query("SELECT * FROM BillShare WHERE billId = :billId") suspend fun sharesNow(billId: Long): List<BillShare>

    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun putParts(values: List<BillPart>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun putShares(values: List<BillShare>)

    @Query("DELETE FROM BillPart WHERE billId = :billId") suspend fun deletePartsOf(billId: Long)
    @Query("DELETE FROM BillShare WHERE billId = :billId") suspend fun deleteSharesOf(billId: Long)
    @Query("DELETE FROM BillShare WHERE accountId = :accountId") suspend fun deleteSharesOfPerson(accountId: Long)

    // A bill's parts and shares but those it keeps: the ones kept aren't deleted and made again, which
    // the sync would send as new rows, every field and all (SyncTables.triggers).
    @Query("DELETE FROM BillPart WHERE billId = :billId AND categoryId NOT IN (:keep)")
    suspend fun deletePartsExcept(billId: Long, keep: List<Long>)
    @Query("DELETE FROM BillShare WHERE billId = :billId AND accountId NOT IN (:keep)")
    suspend fun deleteSharesExcept(billId: Long, keep: List<Long>)
    @Query("DELETE FROM BillPart WHERE billId IN (SELECT id FROM Bill WHERE ledgerId = :ledgerId)")
    suspend fun deletePartsOfLedger(ledgerId: Long)
    @Query("DELETE FROM BillShare WHERE billId IN (SELECT id FROM Bill WHERE ledgerId = :ledgerId)")
    suspend fun deleteSharesOfLedger(ledgerId: Long)

    @Query("DELETE FROM BillPart") suspend fun clearParts()
    @Query("DELETE FROM BillShare") suspend fun clearShares()
}
