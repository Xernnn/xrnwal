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

/** How often a [Subscription] charges. */
object SubscriptionCadence {
    const val WEEKLY = "WEEKLY"
    const val MONTHLY = "MONTHLY"
    const val YEARLY = "YEARLY"

    val ALL = listOf(WEEKLY, MONTHLY, YEARLY)
}

/** What was decided about a [Subscription] found among the bills. */
object SubscriptionStatus {
    /** Keep showing it. */
    const val TRACKED = 0

    /** Not a subscription: never offered again. */
    const val NOT_ONE = 1

    val ALL = TRACKED..NOT_ONE
}

/**
 * A decision about a subscription found among the bills (docs/next.md part 5), kept so every device
 * has it. [key] names the run of bills it was found in, as the shared rule works it out; [recurringId]
 * is the recurring bill "Make recurring" filled from it.
 */
@Serializable
@Entity(indices = [Index("key")])
data class Subscription(
    @PrimaryKey val id: Long = 0,
    val key: String,
    val name: String,
    val categoryId: Long? = null,
    val cadence: String = SubscriptionCadence.MONTHLY,
    val status: Int = SubscriptionStatus.TRACKED,
    val recurringId: Long? = null,
) {
    /** As [Recurring.problem]. */
    fun problem(): String? = when {
        cadence !in SubscriptionCadence.ALL -> "a subscription comes \"$cadence\", which this app doesn't know"
        status !in SubscriptionStatus.ALL -> "a subscription is marked $status, which this app doesn't know"
        else -> null
    }
}

@Dao
interface SubscriptionDao {
    @Query("SELECT * FROM Subscription ORDER BY id") fun subscriptions(): Flow<List<Subscription>>
    @Query("SELECT * FROM Subscription") suspend fun subscriptionsNow(): List<Subscription>

    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Subscription): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertSubscriptions(values: List<Subscription>)

    /** Saves [value], a new one (id 0) under a new id ([Ids]), and returns its id. */
    suspend fun put(value: Subscription): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun putSubscriptions(values: List<Subscription>) = insertSubscriptions(values.map { it.copy(id = Ids.orNew(it.id)) })

    @Delete suspend fun delete(value: Subscription)
    @Query("DELETE FROM Subscription") suspend fun clearSubscriptions()
}
