package com.xern.xrnwal.data

import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Money

/** A part as the bill page's Split holds it: a category and its amount as typed, sums and all. */
data class PartEntry(val categoryId: Long?, val amount: String = "0")

/** A person's share as the bill page's Share holds it: who, and the amount as typed. */
data class ShareEntry(val personId: Long, val amount: String = "0")

/**
 * The bill page's Split and Share (docs/next.md part 3), worked out apart from the page so saving can
 * be checked: what is left to place, what is stored, and why a bill can't be saved yet.
 */
object SplitForm {
    /** A part's or share's amount in cents: a sum typed on the keypad counts as its answer, nothing as 0. */
    fun cents(text: String): Long = Calculator.cents(text) ?: 0

    /** What of [amountCents] the [parts] don't place yet; the bill saves only once it is 0. */
    fun left(amountCents: Long, parts: List<PartEntry>): Long = amountCents - parts.sumOf { cents(it.amount) }

    /** The parts Split starts with: the bill's [categoryId] holding all of [amount], or the bill's own. */
    fun start(categoryId: Long?, amount: String, stored: List<BillPart>): List<PartEntry> =
        if (stored.isNotEmpty()) stored.map { PartEntry(it.categoryId, Calculator.format(Money.fromCents(it.amountCents))) }
        else listOf(PartEntry(categoryId, amount))

    /** [parts] with part [index] given what is left of [amountCents] besides the others. */
    fun rest(amountCents: Long, parts: List<PartEntry>, index: Int): List<PartEntry> {
        val others = parts.filterIndexed { i, _ -> i != index }.sumOf { cents(it.amount) }
        val left = (amountCents - others).coerceAtLeast(0)
        return parts.mapIndexed { i, p -> if (i == index) p.copy(amount = Calculator.format(Money.fromCents(left))) else p }
    }

    /** What saving writes: the bill's category and its parts, or why it can't be saved yet. */
    sealed interface Split {
        /** The bill's own [categoryId] (its largest part) and its [parts]; none for a bill of one category. */
        data class Saved(val categoryId: Long?, val parts: List<BillPart>) : Split
        data class Problem(val message: String) : Split
    }

    /**
     * The parts of a bill of [type] and [amountCents] from the page's [entries], with [categoryId] the
     * one chosen without Split. A transfer has none. Parts of 0 go; parts of one category are one; one
     * part left is a bill of that category, with no parts. The bill's own category is its largest part
     * (on a tie, the first), so anything that knows only one category still sees a sensible one. They
     * must place the whole amount, each in a category.
     */
    fun split(type: Int, amountCents: Long, categoryId: Long?, entries: List<PartEntry>): Split {
        if (type == BillType.TRANSFER || entries.isEmpty()) return Split.Saved(categoryId, emptyList())
        val placed = entries.map { it.categoryId to cents(it.amount) }.filter { it.second != 0L }
        if (placed.any { it.second < 0 }) return Split.Problem("A part can't be below 0")
        if (placed.any { it.first == null }) return Split.Problem("Choose a category for each part")
        if (placed.sumOf { it.second } != amountCents) return Split.Problem("Place the rest of the amount")
        val merged = LinkedHashMap<Long, Long>()
        for ((id, cents) in placed) merged[id!!] = (merged[id] ?: 0) + cents
        if (merged.size <= 1) return Split.Saved(merged.keys.firstOrNull() ?: categoryId, emptyList())
        // maxBy keeps the first of equals.
        val main = merged.entries.maxBy { it.value }.key
        return Split.Saved(main, merged.map { (id, cents) -> BillPart(billId = 0, categoryId = id, amountCents = cents) })
    }

    /** What saving writes for the shares, or why it can't be saved yet. */
    sealed interface Shares {
        data class Saved(val shares: List<BillShare>) : Shares
        data class Problem(val message: String) : Shares
    }

    /**
     * The shares of a bill of [type] and [amountCents] from the page's [entries]. Only an expense paid
     * from one of your own accounts ([paidByPerson] false) has any (docs/cases/allocation.json). Shares
     * of 0 go; together they can't be more than the bill.
     */
    fun shares(type: Int, amountCents: Long, paidByPerson: Boolean, entries: List<ShareEntry>): Shares {
        if (type != BillType.EXPENSE || paidByPerson) return Shares.Saved(emptyList())
        val owed = LinkedHashMap<Long, Long>()
        for (entry in entries) {
            val cents = cents(entry.amount)
            if (cents < 0) return Shares.Problem("A share can't be below 0")
            if (cents != 0L) owed[entry.personId] = (owed[entry.personId] ?: 0) + cents
        }
        if (owed.values.sum() > amountCents) return Shares.Problem("The shares come to more than the bill")
        return Shares.Saved(owed.map { (id, cents) -> BillShare(billId = 0, accountId = id, amountCents = cents) })
    }

    /**
     * [amountCents] shared evenly between you and [people]: each of them owes floor(amount ÷ (people + 1))
     * and you keep the rest, the cent or two that don't divide.
     */
    fun evenly(amountCents: Long, people: List<Long>): List<ShareEntry> {
        if (people.isEmpty()) return emptyList()
        val each = Math.floorDiv(amountCents.coerceAtLeast(0), people.size + 1L)
        return people.map { ShareEntry(it, Calculator.format(Money.fromCents(each))) }
    }

    /** The page's share entries for a bill's stored [shares]. */
    fun startShares(shares: List<BillShare>): List<ShareEntry> =
        shares.map { ShareEntry(it.accountId, Calculator.format(Money.fromCents(it.amountCents))) }

    /** What the editor keeps when its type changes to [type]: [Switched]. */
    data class Switched(val parts: List<PartEntry>, val shares: List<ShareEntry>, val keepsPayer: Boolean)

    /**
     * Turning to another type ends a split, whose parts are categories of the old type; only an expense
     * keeps shares; and a person who paid stays only on an expense or a transfer, so income paid by a
     * person goes back to your usual account. As the laptop page does.
     */
    fun switched(type: Int, parts: List<PartEntry>, shares: List<ShareEntry>, paidByPerson: Boolean, changed: Boolean): Switched =
        if (!changed) {
            Switched(parts, shares, true)
        } else {
            Switched(emptyList(), if (type == BillType.EXPENSE) shares else emptyList(), !(paidByPerson && type == BillType.INCOME))
        }
}
