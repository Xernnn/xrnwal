package com.xern.xrnwal.data

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.Serializable
import java.math.BigDecimal

/** What a [Holding] is (docs/next.md part 6). Shares and funds, and crypto, are priced; the rest are valued. */
object HoldingKind {
    const val SHARES = 0
    const val CRYPTO = 1
    const val SUPER = 2
    const val PROPERTY = 3
    const val VEHICLE = 4
    const val OTHER = 5

    val ALL = SHARES..OTHER

    /** Worth its units at the day's price ([Lot], [Price]), rather than the last value entered ([Valuation]). */
    fun priced(kind: Int): Boolean = kind == SHARES || kind == CRYPTO
}

/**
 * Something you own beyond cash (docs/next.md part 6): shares, a fund, crypto, super, property, a
 * vehicle. A priced one has a [symbol] ("VAS.AX", "BTC") and [Lot]s; a valued one has [Valuation]s.
 */
@Serializable
@Entity
data class Holding(
    @PrimaryKey val id: Long = 0,
    val name: String,
    val kind: Int = HoldingKind.SHARES,
    /** The symbol its price is fetched by; empty for a valued one. */
    val symbol: String = "",
    val currency: String = "AUD",
    val includeInTotal: Boolean = true,
    val archived: Boolean = false,
    val sort: Int = 0,
    val note: String = "",
) {
    /** As [Recurring.problem]. */
    fun problem(): String? =
        if (kind !in HoldingKind.ALL) "a holding is of the kind $kind, which this app doesn't know" else null
}

/**
 * Units of a priced [Holding] bought on [epochDay] (sold, when [units] is below 0) for [cents] in
 * the holding's currency. [units] is a plain decimal ("12.5", "-3"), kept as text so no fraction of a
 * unit is ever rounded. [billId] is the transfer that paid for it, when it came out of an account.
 */
@Serializable
@Entity(indices = [Index("holdingId")])
data class Lot(
    @PrimaryKey val id: Long = 0,
    val holdingId: Long,
    val epochDay: Long,
    val units: String,
    val cents: Long,
    val billId: Long? = null,
) {
    val unitCount: BigDecimal get() = BigDecimal(units)

    fun problem(): String? = when {
        !UNITS.matches(units) -> "a holding was bought in units of \"$units\", which isn't a number"
        epochDay !in CALENDAR -> "a holding was bought on no date the calendar has"
        else -> null
    }

    companion object {
        /** A plain decimal, as [units] is kept: digits, a point and digits, and a minus for a sale. */
        val UNITS = Regex("-?\\d+(\\.\\d+)?")
    }
}

/** A valued [Holding]'s worth from [epochDay], in its currency, until the next one entered. */
@Serializable
@Entity(primaryKeys = ["holdingId", "epochDay"])
data class Valuation(
    val holdingId: Long,
    val epochDay: Long,
    val valueCents: Long,
) {
    fun problem(): String? = if (epochDay !in CALENDAR) "a holding was valued on no date the calendar has" else null
}

/** The closing [price] of one unit of [symbol] on [epochDay], in [currency]: what the server fetched. */
@Serializable
@Entity(primaryKeys = ["symbol", "epochDay"])
data class Price(
    val symbol: String,
    val epochDay: Long,
    val price: Double,
    val currency: String,
) {
    fun problem(): String? = when {
        // As a rate: zero, below or not a number can't value anything.
        !(price.isFinite() && price > 0) -> "$symbol has a price of $price"
        epochDay !in CALENDAR -> "$symbol is priced on no date the calendar has"
        else -> null
    }
}

@Dao
interface HoldingDao {
    @Query("SELECT * FROM Holding ORDER BY sort, id") fun holdings(): Flow<List<Holding>>
    @Query("SELECT * FROM Lot ORDER BY epochDay, id") fun lots(): Flow<List<Lot>>
    @Query("SELECT * FROM Valuation ORDER BY holdingId, epochDay") fun valuations(): Flow<List<Valuation>>
    @Query("SELECT * FROM Price ORDER BY symbol, epochDay") fun prices(): Flow<List<Price>>

    @Query("SELECT * FROM Holding") suspend fun holdingsNow(): List<Holding>
    @Query("SELECT * FROM Lot") suspend fun lotsNow(): List<Lot>
    @Query("SELECT * FROM Valuation") suspend fun valuationsNow(): List<Valuation>
    @Query("SELECT * FROM Price") suspend fun pricesNow(): List<Price>

    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Holding): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Lot): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertHoldings(values: List<Holding>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertLots(values: List<Lot>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(value: Valuation)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun putValuations(values: List<Valuation>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun putPrices(values: List<Price>)

    /** Saves [value], a new one (id 0) under a new id ([Ids]), and returns its id. */
    suspend fun put(value: Holding): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Lot): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun putHoldings(values: List<Holding>) = insertHoldings(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putLots(values: List<Lot>) = insertLots(values.map { it.copy(id = Ids.orNew(it.id)) })

    @Delete suspend fun delete(value: Holding)
    @Delete suspend fun delete(value: Lot)
    @Delete suspend fun delete(value: Valuation)
    @Query("DELETE FROM Lot WHERE holdingId = :holdingId") suspend fun deleteLotsOf(holdingId: Long)
    @Query("DELETE FROM Valuation WHERE holdingId = :holdingId") suspend fun deleteValuationsOf(holdingId: Long)

    @Query("DELETE FROM Holding") suspend fun clearHoldings()
    @Query("DELETE FROM Lot") suspend fun clearLots()
    @Query("DELETE FROM Valuation") suspend fun clearValuations()
    @Query("DELETE FROM Price") suspend fun clearPrices()
}
