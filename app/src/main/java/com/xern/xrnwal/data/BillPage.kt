package com.xern.xrnwal.data

import com.xern.xrnwal.domain.Calculator

/**
 * What the bill page holds, as saving would record it: so leaving can tell whether anything on it would
 * be lost ([changedFrom]). The laptop page's is web/editor.js's editorDirty.
 */
data class BillPage(
    /** The page's bill without what is worked out for it: its amount is [amount], its category the split's. */
    val bill: Bill,
    val amount: String,
    val tagIds: Set<Long>,
    /** What each category holds of a bill split over two or more. */
    val parts: Map<Long?, Long>,
    /** What each person owes of it. */
    val shares: Map<Long, Long>,
    /** A rate typed for the bill. */
    val rate: Double?,
) {
    /**
     * Whether something was entered since the page was [opened]. A [blank] page, a new bill that started
     * from nothing, asks only for what was typed or attached: its tab, category and account are a tap
     * away. One that opened filled in (a stored bill, a template, a bank's notice) counts every field.
     */
    fun changedFrom(opened: BillPage, blank: Boolean): Boolean =
        if (blank) entered() != opened.entered() else this != opened

    /** What can only be typed or attached. */
    private fun entered() = listOf(amount, bill.note, bill.photo, tagIds, parts, shares)

    companion object {
        /** The page's [draft] with its [amount] as typed, its [split] and its [shares], which someone else's payment has none of. */
        fun of(draft: Bill, amount: String, tagIds: List<Long>, split: BillSplit?, shares: List<ShareEntry>, paidByPerson: Boolean, rate: Double? = null): BillPage {
            val parts = split?.takeIf { draft.type != BillType.TRANSFER }?.entries().orEmpty()
                .groupBy({ it.categoryId }, { SplitForm.cents(it.amount) }).mapValues { it.value.sum() }.filterValues { it != 0L }
            // maxBy keeps the first of equals, as SplitForm.split does.
            val category = if (parts.isEmpty()) draft.categoryId else parts.maxBy { it.value }.key
            val owed = if (draft.type != BillType.EXPENSE || paidByPerson) emptyMap()
            else shares.groupBy({ it.personId }, { SplitForm.cents(it.amount) }).mapValues { it.value.sum() }.filterValues { it != 0L }
            return BillPage(
                // To the minute, which is all the page shows and picks.
                bill = draft.copy(categoryId = category, amountCents = 0, rate = 1.0, toAmountCents = null, atMillis = Math.floorDiv(draft.atMillis, 60_000L)),
                // "12.5" and "12.50" are one amount; a sum still being typed is its text.
                amount = Calculator.cents(amount)?.toString() ?: amount,
                tagIds = tagIds.toSet(),
                parts = if (parts.size > 1) parts else emptyMap(),
                shares = owed,
                rate = rate,
            )
        }
    }
}
