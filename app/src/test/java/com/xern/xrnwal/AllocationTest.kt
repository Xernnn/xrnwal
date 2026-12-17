package com.xern.xrnwal

import com.xern.xrnwal.data.Allocation
import com.xern.xrnwal.data.Allocations
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The shared rule for how a split or shared bill counts (docs/cases/allocation.json, copied into the
 * test resources): the phone must give every case's figures, as the laptop page and xrnhub do.
 */
class AllocationTest {
    private val file = Json.parseToJsonElement(javaClass.getResource("/allocation.json")!!.readText()).jsonObject
    private val cases = file["cases"]!!.jsonArray.map { it.jsonObject }

    private fun pairs(array: JsonArray): List<Pair<Long?, Long>> = array.map { item ->
        val (id, cents) = item.jsonArray
        (if (id is JsonNull) null else id.jsonPrimitive.long) to cents.jsonPrimitive.long
    }

    private fun run(case: JsonObject, persons: Set<Long>) = case["bill"]!!.jsonObject.let { bill ->
        Allocation.allocate(
            type = bill["type"]!!.jsonPrimitive.int,
            amountCents = bill["amountCents"]!!.jsonPrimitive.long,
            rate = bill["rate"]!!.jsonPrimitive.double,
            categoryId = bill["categoryId"]!!.jsonPrimitive.longOrNull,
            accountId = bill["accountId"]!!.jsonPrimitive.longOrNull,
            parts = pairs(case["parts"]!!.jsonArray),
            shares = pairs(case["shares"]!!.jsonArray).map { it.first!! to it.second },
            isPerson = { it in persons },
        )
    }

    @Test
    fun everySharedCaseGivesTheFiguresItNames() {
        assertTrue(cases.size >= 10)
        // The people of the cases: every account a share or a balance names.
        val persons = cases.flatMap { pairs(it["shares"]!!.jsonArray) + pairs(it["people"]!!.jsonArray) }.mapNotNull { it.first }.toSet()
        for (case in cases) {
            val name = case["name"]!!.jsonPrimitive.content
            val got = run(case, persons)
            assertEquals(name, pairs(case["byCategory"]!!.jsonArray), got.byCategory)
            assertEquals(name, pairs(case["people"]!!.jsonArray).map { it.first!! to it.second }, got.people)
            assertEquals(name, got.byCategory.sumOf { it.second }, got.ownBase)
        }
    }

    @Test
    fun convertsHalfAwayFromZero() {
        assertEquals(3L, Allocation.toBase(5, 0.5))
        assertEquals(-3L, Allocation.toBase(-5, 0.5))
        assertEquals(147L, Allocation.toBase(2_500_000, 0.0000588))
    }

    @Test
    fun partsThatCantBeTrustedCountAsTheBillsOwnCategory() {
        // As xrnhub's allocated(): a copy damaged on the way still totals right.
        val short = Allocation.allocate(BillType.EXPENSE, 1000, 1.0, 2, 1, listOf(2L to 600L, 3L to 300L), emptyList()) { false }
        assertEquals(listOf<Pair<Long?, Long>>(2L to 1000L), short.byCategory)
        val below = Allocation.allocate(BillType.EXPENSE, 1000, 1.0, 2, 1, listOf(2L to 1200L, 3L to -200L), emptyList()) { false }
        assertEquals(listOf<Pair<Long?, Long>>(2L to 1000L), below.byCategory)
        val zero = Allocation.allocate(BillType.EXPENSE, 0, 1.0, 2, 1, listOf(2L to 0L, 3L to 0L), emptyList()) { false }
        assertEquals(emptyList<Pair<Long?, Long>>(), zero.byCategory)
        // Parts of one category are one part.
        val twice = Allocation.allocate(BillType.EXPENSE, 1000, 1.0, 2, 1, listOf(3L to 300L, 2L to 400L, 3L to 300L), emptyList()) { false }
        assertEquals(listOf<Pair<Long?, Long>>(2L to 400L, 3L to 600L), twice.byCategory)
    }

    @Test
    fun aShareOnAnIncomeOrOnABillAPersonPaidIsNone() {
        val income = Allocation.allocate(BillType.INCOME, 1000, 1.0, 30, 1, emptyList(), listOf(101L to 400L)) { it == 101L }
        assertEquals(listOf<Pair<Long?, Long>>(30L to 1000L), income.byCategory)
        assertEquals(emptyList<Pair<Long, Long>>(), income.people)
        val theirs = Allocation.allocate(BillType.EXPENSE, 1000, 1.0, 30, 101, emptyList(), listOf(102L to 400L)) { it == 101L || it == 102L }
        assertEquals(listOf<Pair<Long?, Long>>(30L to 1000L), theirs.byCategory)
        assertEquals(listOf(101L to -1000L), theirs.people)
    }

    @Test
    fun aPlainBillIsAllYoursAtItsOwnValue() {
        val by = Allocations(
            parts = listOf(BillPart(2, 5, 700), BillPart(2, 6, 300)),
            shares = listOf(BillShare(3, 101, 250)),
            personIds = setOf(101),
        )
        val plain = Bill(id = 1, ledgerId = 1, type = BillType.EXPENSE, categoryId = 5, accountId = 1, amountCents = 1999, currency = "USD", rate = 1.5, atMillis = 0, offsetSeconds = 0)
        assertEquals(plain.baseCents, by.ownBase(plain))
        assertEquals(listOf<Pair<Long?, Long>>(5L to plain.baseCents), by.byCategory(plain))
        val split = plain.copy(id = 2, amountCents = 1000, currency = "AUD", rate = 1.0)
        assertEquals(listOf<Pair<Long?, Long>>(5L to 700L, 6L to 300L), by.byCategory(split))
        val shared = split.copy(id = 3)
        assertEquals(750L, by.ownBase(shared))
        val transfer = split.copy(id = 4, type = BillType.TRANSFER, categoryId = null, toAccountId = 7)
        assertEquals(0L, by.ownBase(transfer))
        assertEquals(emptyList<Pair<Long?, Long>>(), by.byCategory(transfer))
        // Folded by key: both parts under one parent.
        assertEquals(mapOf(9L to 1000L), by.byKey(split) { 9L })
    }
}
