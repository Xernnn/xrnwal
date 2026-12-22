package com.xern.xrnwal.data

import androidx.room.Entity
import androidx.room.PrimaryKey
import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Money
import kotlinx.serialization.Serializable

/**
 * An everyday bill kept to be added again: "Coffee, 5.50, Revolut, Food". It holds what the add page
 * holds but the date and the photo, which are the new bill's own, and the ledger, which is the page's.
 * Synced in [Backup.templates], which older apps ignore.
 */
@Serializable
@Entity
data class BillTemplate(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val type: Int,
    val categoryId: Long? = null,
    val accountId: Long? = null,
    val toAccountId: Long? = null,
    val amountCents: Long,
    val currency: String,
    val feeCents: Long = 0,
    val note: String = "",
    val inBudget: Boolean = true,
    /** Tag ids, comma separated, as [Recurring.tagIds]. */
    val tagIds: String = "",
    val sort: Int = 0,
    /** What its owner called it, and the icon they gave it; empty, both come from what it holds ([templateLabel], [templateIcon]). */
    val name: String = "",
    val icon: String = "",
) {
    val tags: List<Long> get() = tagIds.split(',').mapNotNull { it.trim().toLongOrNull() }

    /** Whether [other] would fill the add page the same way, whatever it is called. Saving the same bill twice keeps one. */
    fun sameAs(other: BillTemplate): Boolean = filling() == other.filling()

    private fun filling() = copy(id = 0, sort = 0, name = "", icon = "")

    /** As [Recurring.problem]: the add page's tabs are its types, and a type past them closed it. */
    fun problem(): String? =
        if (type in BillType.EXPENSE..BillType.TRANSFER) null else "a template is of the type $type, which this app doesn't have"

    companion object {
        /** [bill], as the add page would save it, with [tagIds], as a template at the end of the row. */
        fun of(bill: Bill, tagIds: List<Long>, sort: Int): BillTemplate = BillTemplate(
            type = bill.type,
            categoryId = bill.categoryId.takeIf { bill.type != BillType.TRANSFER },
            accountId = bill.accountId,
            toAccountId = bill.toAccountId.takeIf { bill.type == BillType.TRANSFER },
            amountCents = bill.amountCents,
            currency = bill.currency,
            feeCents = if (bill.type == BillType.TRANSFER) bill.feeCents else 0,
            note = bill.note.trim(),
            inBudget = bill.inBudget,
            tagIds = tagIds.distinct().joinToString(","),
            sort = sort,
        )
    }
}

/**
 * What a template puts on the add page, checked against the wallet as it is now: a category, account
 * or tag deleted since is left out, and an archived account too, as the page's account list leaves
 * it out. The page then keeps its own choice for what is left out.
 */
data class TemplateFill(
    val type: Int,
    val categoryId: Long?,
    val accountId: Long?,
    val toAccountId: Long?,
    val amount: String,
    val currency: String,
    val feeCents: Long,
    val note: String,
    val inBudget: Boolean,
    val tagIds: List<Long>,
)

fun Snapshot.fill(template: BillTemplate): TemplateFill {
    fun open(id: Long?) = id?.let(accountById::get)?.takeUnless { it.archived }?.id
    val category = categoryById[template.categoryId]?.takeIf { it.type == template.type && it.active }
    return TemplateFill(
        type = template.type,
        categoryId = category?.id,
        accountId = open(template.accountId),
        toAccountId = if (template.type == BillType.TRANSFER) open(template.toAccountId) else null,
        amount = Calculator.format(Money.fromCents(template.amountCents)),
        currency = template.currency,
        feeCents = if (template.type == BillType.TRANSFER) template.feeCents else 0,
        note = template.note,
        inBudget = template.inBudget,
        tagIds = template.tags.filter { it in tagById },
    )
}

/** What a template is called: the name it was given, else its note, else its category, else the accounts of a transfer. */
fun Snapshot.templateLabel(template: BillTemplate): String = when {
    template.name.isNotBlank() -> template.name.trim()
    template.note.isNotBlank() -> template.note.trim()
    template.type == BillType.TRANSFER -> "${accountName(template.accountId) ?: "?"} » ${accountName(template.toAccountId) ?: "?"}"
    else -> categoryLabel(template.categoryId)
}

/** A template's icon: the one it was given, else a transfer's coin or its category's. */
fun Snapshot.templateIcon(template: BillTemplate): String = when {
    template.icon.isNotEmpty() -> template.icon
    template.type == BillType.TRANSFER -> "🪙"
    else -> categoryById[template.categoryId]?.icon ?: "⭐"
}

/**
 * [template] as its sheet saves it, called [name] with [icon] and [amountCents]. A name or icon that is
 * only what it would show anyway isn't kept, so it goes on following the note and the category.
 */
fun Snapshot.named(template: BillTemplate, name: String, icon: String, amountCents: Long): BillTemplate {
    val plain = template.copy(name = "", icon = "")
    return plain.copy(
        name = name.trim().takeUnless { it == templateLabel(plain) }.orEmpty(),
        icon = icon.takeUnless { it == templateIcon(plain) }.orEmpty(),
        amountCents = amountCents,
    )
}
