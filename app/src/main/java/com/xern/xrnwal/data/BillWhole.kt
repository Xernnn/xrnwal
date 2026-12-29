package com.xern.xrnwal.data

/**
 * A bill with its tags, parts and shares, as the bill page opens and saves one. [parts] and [shares] are
 * those that count for it: a transfer has neither, and only an expense is shared.
 */
data class BillWhole(
    val bill: Bill,
    val tagIds: List<Long> = emptyList(),
    val parts: List<BillPart> = emptyList(),
    val shares: List<BillShare> = emptyList(),
) {
    private val divided: Map<Long, Long> get() = parts.associate { it.categoryId to it.amountCents }
    private val owed: Map<Long, Long> get() = shares.associate { it.accountId to it.amountCents }

    /** What the bill comes to and where that goes: none of it holds by itself in a bill that is split or shared. */
    private fun money(): List<Any?> = with(bill) {
        listOf(type, categoryId, accountId, toAccountId, amountCents, currency, rate, feeCents, divided, owed)
    }

    /**
     * This page's bill, saved over [now], what is stored, where the page had [opened] another: a sync can
     * put another device's edit under an open page. Only what was changed on the page is written, as the
     * laptop's editor does (web/lib/doc.js's changes), so the other device's edit keeps the rest. The money
     * of a transfer, of a bill that is split or shared, and of one made another type goes as one, so its
     * parts still add up to it. Changed on both, the page's stands. [fixed] is [Snapshot.fixedAmount], of a
     * bill and the one before it.
     */
    fun savedOver(opened: BillWhole, now: BillWhole, fixed: (Bill, Bill) -> Long?): BillWhole {
        if (now.bill == opened.bill && now.tagIds.toSet() == opened.tagIds.toSet() && now.divided == opened.divided && now.owed == opened.owed) return this
        val all = listOf(this, opened, now)
        val asOne = all.any { it.bill.type == BillType.TRANSFER || it.bill.type != bill.type || it.parts.isNotEmpty() || it.shares.isNotEmpty() }
        val from = if (money() != opened.money()) this else now
        fun <T> each(of: (Bill) -> T): T = if (asOne) of(from.bill) else pick(opened, now) { of(it.bill) }
        val timed = if (bill.dateTime != opened.bill.dateTime) bill else now.bill
        val merged = now.bill.copy(
            type = from.bill.type,
            categoryId = each { it.categoryId },
            accountId = each { it.accountId },
            toAccountId = each { it.toAccountId },
            amountCents = each { it.amountCents },
            currency = each { it.currency },
            // A rate is its currency's, so it comes with it.
            rate = if (all.all { it.bill.currency == bill.currency }) each { it.rate }
            else (if (asOne) from.bill else if (bill.currency != opened.bill.currency) bill else now.bill).rate,
            feeCents = each { it.feeCents },
            ledgerId = pick(opened, now) { it.bill.ledgerId },
            note = pick(opened, now) { it.bill.note },
            photo = pick(opened, now) { it.bill.photo },
            inBudget = pick(opened, now) { it.bill.inBudget },
            taxId = if (from.bill.type == BillType.TRANSFER) null else pick(opened, now) { it.bill.taxId },
            atMillis = timed.atMillis,
            offsetSeconds = timed.offsetSeconds,
        )
        val landed = listOf(now.bill, bill).firstOrNull { merged.sameMoney(it) }
        return BillWhole(
            merged.copy(toAmountCents = if (landed != null) landed.toAmountCents else fixed(merged, now.bill)),
            // The tags taken off here go, and those put on here come, whatever else was tagged meanwhile.
            (now.tagIds.filter { it in tagIds || it !in opened.tagIds } + tagIds.filter { it !in opened.tagIds }).distinct(),
            if (asOne) from.parts else emptyList(),
            if (asOne) from.shares else emptyList(),
        )
    }

    /** The page's own where it was changed there, else what is stored now. */
    private fun <T> pick(opened: BillWhole, now: BillWhole, of: (BillWhole) -> T): T = if (of(this) != of(opened)) of(this) else of(now)

    private fun Bill.sameMoney(other: Bill) = type == other.type && accountId == other.accountId && toAccountId == other.toAccountId &&
        amountCents == other.amountCents && currency == other.currency && rate == other.rate
}
