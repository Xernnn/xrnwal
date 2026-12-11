package com.xern.xrnwal.data

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import com.xern.xrnwal.domain.ShopName
import kotlinx.serialization.Serializable

/**
 * What recording a draft taught about its shop, so the next one there comes filled in. Synced in
 * [Backup.shops], which older apps ignore. Money to a person and money from them are kept apart.
 */
@Serializable
@Entity(indices = [Index(value = ["key", "out"], unique = true)])
data class Shop(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    /** [ShopName.key] of the name in the bank's notice. */
    val key: String,
    val out: Boolean = true,
    /** The note its bills get. The first bill's, until it is changed on the Shops page. */
    val name: String,
    val type: Int,
    /** For a transfer, the owner's account on the other side. */
    val otherAccountId: Long? = null,
    /** The category ids of the last [RECENT] bills, newest first, comma separated. */
    val recent: String = "",
    /** Tag ids, comma separated, as [Recurring.tagIds]. */
    val tagIds: String = "",
    val inBudget: Boolean = true,
    /** How many bills in a row were recorded as the draft had them. */
    val unchanged: Int = 0,
    /** Record its bills as the notices come. */
    val byItself: Boolean = false,
    /** That was offered, and answered with no. */
    val declined: Boolean = false,
) {
    val recentCategories: List<Long> get() = recent.split(',').mapNotNull { it.trim().toLongOrNull() }
    val tags: List<Long> get() = tagIds.split(',').mapNotNull { it.trim().toLongOrNull() }

    /** Whether Home asks to record it by itself from now on. */
    val offered: Boolean get() = unchanged >= OFFER_AFTER && !byItself && !declined

    /** Its category set by hand, which what was recorded before no longer has a say in. */
    fun under(categoryId: Long?): Shop = copy(recent = categoryId?.toString().orEmpty())

    /** As [BillTemplate.problem]. */
    fun problem(): String? =
        if (type in BillType.EXPENSE..BillType.TRANSFER) null else "a shop's bills are of the type $type, which this app doesn't have"

    companion object {
        const val RECENT = 5
        const val OFFER_AFTER = 3
    }
}

/**
 * What [draft]'s shop is after [bill] was recorded for it with [tagIds], or null for one without a name.
 * The last choice wins, but for the name: a note such as "with Jane" is for that bill only.
 */
fun Snapshot.learned(draft: Draft, bill: Bill, tagIds: List<Long>): Shop? {
    val key = ShopName.key(draft.shop).ifEmpty { return null }
    val before = shopOf(draft)
    val transfer = bill.type == BillType.TRANSFER
    val shown = billOf(draft, bill.ledgerId)
    val asShown = (draft.categoryId != null || draft.type == BillType.TRANSFER) &&
        bill.copy(id = 0, photo = null, rate = shown.rate, toAmountCents = shown.toAmountCents, offsetSeconds = shown.offsetSeconds) == shown &&
        tagIds.toSet() == draft.tags.toSet()
    val recent = if (transfer) before?.recentCategories.orEmpty() else (listOfNotNull(bill.categoryId) + before?.recentCategories.orEmpty()).take(Shop.RECENT)
    return Shop(
        id = before?.id ?: 0,
        key = key,
        out = draft.out,
        name = before?.name ?: bill.note.trim().ifEmpty { ShopName.tidy(draft.shop) },
        type = bill.type,
        otherAccountId = if (!transfer) null else if (draft.out) bill.toAccountId else bill.accountId,
        recent = recent.joinToString(","),
        tagIds = tagIds.distinct().joinToString(","),
        inBudget = bill.inBudget,
        unchanged = if (asShown) (before?.unchanged ?: 0) + 1 else 0,
        byItself = before?.byItself ?: false,
        declined = before?.declined ?: false,
    )
}

/** The shop named on a page: its picture is the category's, as a bill's is. Null while it has none, or several. */
fun Snapshot.categoryOf(shop: Shop): Long? =
    shop.recentCategories.distinct().filter { it in categoryById }.singleOrNull()?.takeIf { shop.type != BillType.TRANSFER }
