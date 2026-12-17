package com.xern.xrnwal.data

import java.math.BigInteger

/**
 * What one bill counts for (docs/next.md part 3): docs/cases/allocation.json's rule, which this app,
 * the laptop page (web/lib/allocation.js) and xrnhub (server/hublib/allocation.py) all run against
 * the same cases, so a figure agrees to the cent wherever it is worked out.
 *
 * [byCategory] is your own part, in the base currency, by category: (categoryId, cents) in category
 * order (none, uncategorised, first), with nothing for a part that comes to 0. Its sum is [ownBase].
 * [people] is how much each person's balance changes, in the base currency, in account id order.
 * [own] is the amount less the shares, in the bill's currency.
 */
data class Allocated(
    val byCategory: List<Pair<Long?, Long>>,
    val people: List<Pair<Long, Long>>,
    val own: Long,
    val ownBase: Long,
)

object Allocation {
    /** What a transfer counts for here: nothing. */
    val NOTHING = Allocated(emptyList(), emptyList(), 0, 0)

    /** round(cents × rate), half away from zero, as the shared rule converts. */
    fun toBase(cents: Long, rate: Double): Long {
        val value = cents * rate
        return if (value < 0) -Math.round(-value) else Math.round(value)
    }

    /**
     * [type], [amountCents], [rate], [categoryId] and [accountId] of a bill with its [parts]
     * ((categoryId, cents)) and [shares] ((person account id, cents)), both in the bill's currency, as
     * it counts. [isPerson] says whether an account is a person.
     *
     * - Only expenses and incomes count; a transfer gives nothing.
     * - Parts that can't be trusted (one below 0, or not adding up to the bill, or a bill of 0 or less:
     *   a copy damaged on the way) count as none, as xrnhub's allocated() counts them: the bill is one
     *   part, its own category and its whole amount. Parts of one category are one part.
     * - Shares count only on an expense paid from one of your own accounts: own = amount − shares;
     *   ownBase = round(own × rate), once.
     * - ownBase is shared out over the parts in proportion: each takes floor(ownBase × part / amount),
     *   and the cents left go one each to the parts with the largest remainders (a tie: the larger
     *   part, then the lower categoryId).
     * - people: + round(share × rate) for each share; − round(amount × rate) to the person the bill was
     *   paid from.
     */
    fun allocate(
        type: Int,
        amountCents: Long,
        rate: Double,
        categoryId: Long?,
        accountId: Long?,
        parts: List<Pair<Long?, Long>>,
        shares: List<Pair<Long, Long>>,
        isPerson: (Long) -> Boolean,
    ): Allocated {
        if (type != BillType.EXPENSE && type != BillType.INCOME) return NOTHING
        val paidByPerson = accountId != null && isPerson(accountId)
        val counted = if (type == BillType.EXPENSE && !paidByPerson) shares.filter { it.second != 0L } else emptyList()
        val own = amountCents - counted.sumOf { it.second }
        val ownBase = toBase(own, rate)

        val merged = LinkedHashMap<Long?, Long>()
        var trusted = parts.isNotEmpty() && amountCents > 0
        for ((id, cents) in parts) {
            if (cents < 0) trusted = false
            merged[id] = (merged[id] ?: 0) + cents
        }
        if (trusted && merged.values.sum() != amountCents) trusted = false
        val split = if (trusted) merged.toList() else listOf(categoryId to amountCents)

        val given: List<Pair<Long?, Long>> = if (split.size == 1) {
            listOf(split[0].first to ownBase)
        } else {
            val total = BigInteger.valueOf(ownBase)
            val whole = BigInteger.valueOf(amountCents)
            class Share(val id: Long?, val cents: Long, var take: BigInteger, val rest: BigInteger)
            val shared = split.map { (id, cents) ->
                val n = total.multiply(BigInteger.valueOf(cents))
                val take = floorDiv(n, whole)
                Share(id, cents, take, n.subtract(take.multiply(whole)))
            }
            var left = total.subtract(shared.fold(BigInteger.ZERO) { sum, p -> sum.add(p.take) }).toLong()
            val order = shared.sortedWith(
                compareByDescending<Share> { it.rest }.thenByDescending { it.cents }.thenComparator { a, b -> lowerId(a.id, b.id) },
            )
            for (p in order) {
                if (left <= 0) break
                p.take = p.take.add(BigInteger.ONE)
                left--
            }
            shared.map { it.id to it.take.toLong() }
        }
        val byCategory = given.filter { it.second != 0L }.sortedWith { a, b -> lowerId(a.first, b.first) }

        val people = sortedMapOf<Long, Long>()
        for ((id, cents) in counted) people[id] = (people[id] ?: 0) + toBase(cents, rate)
        if (paidByPerson) people[accountId!!] = (people[accountId] ?: 0) - toBase(amountCents, rate)
        return Allocated(byCategory, people.toList(), own, ownBase)
    }

    /** [bill] with its [parts] and [shares], as [allocate] counts it. */
    fun allocate(bill: Bill, parts: List<Pair<Long?, Long>>, shares: List<Pair<Long, Long>>, isPerson: (Long) -> Boolean): Allocated =
        allocate(bill.type, bill.amountCents, bill.rate, bill.categoryId, bill.accountId, parts, shares, isPerson)

    private fun floorDiv(a: BigInteger, b: BigInteger): BigInteger {
        val (q, r) = a.divideAndRemainder(b)
        return if (r.signum() != 0 && (a.signum() < 0) != (b.signum() < 0)) q.subtract(BigInteger.ONE) else q
    }

    /** None (uncategorised) before every id, then ids in order. */
    private fun lowerId(a: Long?, b: Long?): Int = when {
        a == b -> 0
        a == null -> -1
        b == null -> 1
        else -> a.compareTo(b)
    }
}

/**
 * Every bill's parts ([BillPart]) and shares ([BillShare]), and which accounts are people: what
 * [Allocation.allocate] needs, looked up by bill. [Snapshot.allocations] holds the wallet's; every
 * figure that sums bills by type or by category counts through one, so only your own part counts.
 */
class Allocations(parts: List<BillPart>, shares: List<BillShare>, val personIds: Set<Long>) {
    private val partsByBill = parts.groupBy({ it.billId }, { Pair<Long?, Long>(it.categoryId, it.amountCents) })
    private val sharesByBill = shares.groupBy({ it.billId }, { it.accountId to it.amountCents })

    fun isPerson(id: Long?): Boolean = id != null && id in personIds

    /** Whether [bill] counts other than whole in its own category: split, shared, or paid by a person. */
    fun involved(bill: Bill): Boolean = bill.id in partsByBill || bill.id in sharesByBill || isPerson(bill.accountId)

    fun of(bill: Bill): Allocated =
        Allocation.allocate(bill, partsByBill[bill.id].orEmpty(), sharesByBill[bill.id].orEmpty(), ::isPerson)

    /**
     * Your own part of [bill] in the base currency: what every total by type counts. A bill that is
     * none of split, shared or paid by a person is all yours, its [Bill.baseCents], as before.
     */
    fun ownBase(bill: Bill): Long = when {
        bill.type != BillType.EXPENSE && bill.type != BillType.INCOME -> 0
        !involved(bill) -> bill.baseCents
        else -> of(bill).ownBase
    }

    /** Your own part of [bill] by category, in the base currency: what every sum by category counts. */
    fun byCategory(bill: Bill): List<Pair<Long?, Long>> = when {
        bill.type != BillType.EXPENSE && bill.type != BillType.INCOME -> emptyList()
        !involved(bill) -> if (bill.baseCents == 0L) emptyList() else listOf(bill.categoryId to bill.baseCents)
        else -> of(bill).byCategory
    }

    /** What [bill] counts towards each category id that [categoryOf] folds its parts into, summed. */
    fun <K> byKey(bill: Bill, categoryOf: (Long?) -> K): Map<K, Long> {
        val out = LinkedHashMap<K, Long>()
        for ((id, cents) in byCategory(bill)) {
            val key = categoryOf(id)
            out[key] = (out[key] ?: 0) + cents
        }
        return out
    }

    companion object {
        /** No parts, no shares, no people: every bill whole in its own category, as before copy version 4. */
        val NONE = Allocations(emptyList(), emptyList(), emptySet())
    }
}
