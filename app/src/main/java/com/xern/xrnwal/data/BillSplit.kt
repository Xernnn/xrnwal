package com.xern.xrnwal.data

import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Money

/**
 * A bill being split over categories on its page (docs/next.md part 3): its [total] as typed, its
 * [parts], which of them is the [rest], and which one the keypad types into ([chosen]; null is the
 * total). The rest part always holds the total less the others, so the parts add up by themselves;
 * its own text is worked out, never typed. With no rest, before any total is typed, the total is the
 * sum of the parts. docs/cases/split-rest.json has the rules, which the laptop page shares.
 */
data class BillSplit(val total: String, val parts: List<PartEntry>, val rest: Int?, val chosen: Int?) {
    val totalCents: Long get() = SplitForm.cents(total)

    /** What each part holds, in cents; the rest's is below 0 while the others come to more than the bill. */
    val cents: List<Long> = run {
        val typed = parts.map { SplitForm.cents(it.amount) }
        if (rest == null) typed else typed.mapIndexed { i, c -> if (i == rest) totalCents - (typed.sum() - c) else c }
    }

    /** Whether it can be saved: no part below 0. */
    val fits: Boolean get() = cents.none { it < 0 }

    /** What the keypad shows and adds to: the chosen part's text, or the total's. */
    val typing: String get() = chosen?.let { if (it == rest) text(cents[it].coerceAtLeast(0)) else parts[it].amount } ?: total

    /** The parts with the rest's amount written out, as saving takes them ([SplitForm.split]). */
    fun entries(): List<PartEntry> = parts.mapIndexed { i, p -> if (i == rest) p.copy(amount = text(cents[i].coerceAtLeast(0))) else p }

    fun choose(index: Int?): BillSplit = copy(chosen = index?.takeIf { it in parts.indices })

    /** The part of [categoryId] chosen, added at the end when there is none. */
    fun pick(categoryId: Long): BillSplit {
        val at = parts.indexOfFirst { it.categoryId == categoryId }
        return if (at >= 0) copy(chosen = at) else copy(parts = parts + PartEntry(categoryId), chosen = parts.size)
    }

    /** The chosen part given to another category, as one of its subcategories is picked. */
    fun recategorise(categoryId: Long): BillSplit =
        copy(parts = parts.mapIndexed { i, p -> if (i == chosen) p.copy(categoryId = categoryId) else p })

    /** [text] typed into what is chosen. */
    fun type(text: String): BillSplit = when {
        chosen == null || (rest != null && parts.size == 1) -> copy(total = text, rest = rest ?: 0)
        chosen == rest -> {
            // Its own words now, so the next part takes what is left.
            val next = (chosen + 1) % parts.size
            copy(parts = parts.mapIndexed { i, p -> if (i == chosen) p.copy(amount = text) else p }, rest = next)
        }
        else -> copy(parts = parts.mapIndexed { i, p -> if (i == chosen) p.copy(amount = text) else p }).summed()
    }

    /** Part [index] gone, its amount back in the rest. */
    fun remove(index: Int): BillSplit {
        fun moved(i: Int?): Int? = i?.let { if (it == index) null else if (it > index) it - 1 else it }
        val left = parts.filterIndexed { i, _ -> i != index }
        return copy(parts = left, rest = rest?.let { moved(it) ?: 0 }, chosen = if (rest == null && left.size == 1) 0 else moved(chosen)).summed()
    }

    /** With no rest the total is what the parts come to. */
    private fun summed(): BillSplit = if (rest != null) this else copy(total = text(parts.sumOf { SplitForm.cents(it.amount) }))

    companion object {
        private fun text(cents: Long): String = Calculator.format(Money.fromCents(cents))

        /** A bill of [categoryId] and [amount] as typed, about to be split. */
        fun start(categoryId: Long?, amount: String): BillSplit =
            if (SplitForm.cents(amount) > 0) BillSplit(amount, listOf(PartEntry(categoryId, amount)), rest = 0, chosen = null)
            else BillSplit("0", listOf(PartEntry(categoryId)), rest = null, chosen = 0)

        /** A stored bill's [parts], its largest the rest; null for a bill of one category. */
        fun of(parts: List<BillPart>): BillSplit? {
            if (parts.isEmpty()) return null
            val largest = parts.indices.maxBy { parts[it].amountCents }
            return BillSplit(text(parts.sumOf { it.amountCents }), parts.map { PartEntry(it.categoryId, text(it.amountCents)) }, largest, null)
        }
    }
}
