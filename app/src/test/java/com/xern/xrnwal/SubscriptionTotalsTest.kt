package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.Allocations
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Subscription
import com.xern.xrnwal.data.SubscriptionFinder
import com.xern.xrnwal.data.SubscriptionStatus
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

/**
 * What the tracked subscriptions cost against docs/cases/subscription-totals.json, whose expected
 * figures are xrnhub's Review's own (server/hublib/moneyreview.py), and which the laptop page checks too.
 */
class SubscriptionTotalsTest {
    private val case: JsonObject = Json.parseToJsonElement(File("../docs/cases/subscription-totals.json").readText()).jsonObject
    private val input = case["input"]!!.jsonObject
    private val expected = case["expected"]!!.jsonObject
    private val today = LocalDate.parse(input["today"]!!.jsonPrimitive.content)

    private fun JsonElement?.longOrNull(): Long? = if (this == null || this is JsonNull) null else jsonPrimitive.long
    private fun dayMillis(iso: String) = LocalDate.parse(iso).toEpochDay() * 86_400_000L + 12 * 3_600_000L

    private val snapshot: Snapshot = run {
        val accounts = input["accounts"]!!.jsonArray.map { it.jsonObject }.map {
            Account(id = it["id"]!!.jsonPrimitive.long, name = it["name"]!!.jsonPrimitive.content, kind = it["kind"]!!.jsonPrimitive.int, currency = it["currency"]!!.jsonPrimitive.content)
        }
        Snapshot(
            baseCurrency = input["settings"]!!.jsonObject["baseCurrency"]!!.jsonPrimitive.content,
            accounts = accounts.filter { it.kind != AccountKind.PERSON },
            people = accounts.filter { it.kind == AccountKind.PERSON },
            categories = input["categories"]!!.jsonArray.map { it.jsonObject }.map {
                Category(id = it["id"]!!.jsonPrimitive.long, type = it["type"]!!.jsonPrimitive.int, name = it["name"]!!.jsonPrimitive.content, icon = "⭐", parentId = it["parentId"].longOrNull())
            },
            bills = input["bills"]!!.jsonArray.map { it.jsonObject }.map {
                Bill(
                    id = it["id"]!!.jsonPrimitive.long,
                    ledgerId = 1,
                    type = it["type"]!!.jsonPrimitive.int,
                    categoryId = it["categoryId"].longOrNull(),
                    accountId = it["accountId"].longOrNull(),
                    amountCents = it["amountCents"]!!.jsonPrimitive.long,
                    currency = it["currency"]!!.jsonPrimitive.content,
                    rate = it["rate"]!!.jsonPrimitive.double,
                    note = it["note"]!!.jsonPrimitive.content,
                    atMillis = dayMillis(it["day"]!!.jsonPrimitive.content),
                    offsetSeconds = 0,
                    recurringId = it["recurringId"].longOrNull(),
                )
            },
            billShares = input["billShares"]!!.jsonArray.map { it.jsonObject }.map {
                BillShare(it["billId"]!!.jsonPrimitive.long, it["accountId"]!!.jsonPrimitive.long, it["amountCents"]!!.jsonPrimitive.long)
            },
            subscriptions = input["subscriptions"]!!.jsonArray.map { it.jsonObject }.map {
                Subscription(
                    id = it["id"]!!.jsonPrimitive.long,
                    key = it["key"]!!.jsonPrimitive.content,
                    name = it["name"]!!.jsonPrimitive.content,
                    categoryId = it["categoryId"].longOrNull(),
                    cadence = it["cadence"]!!.jsonPrimitive.content,
                    status = it["status"]!!.jsonPrimitive.int,
                    recurringId = it["recurringId"].longOrNull(),
                )
            },
        )
    }

    @Test
    fun theTrackedOnesCostWhatTheHubCountsToTheCent() {
        val totals = SubscriptionFinder.totals(snapshot.subscriptions, snapshot.bills, snapshot.allocations, today)
        val items = expected["items"]!!.jsonArray.map { it.jsonObject }
        assertEquals(expected["ended"]!!.jsonArray.map { it.jsonPrimitive.long }.toSet(), totals.ended)
        assertEquals(expected["count"]!!.jsonPrimitive.int, totals.items.size)
        assertEquals(items.map { it["id"]!!.jsonPrimitive.long }, totals.items.map { it.id })
        assertEquals(items.map { it["lastCents"].longOrNull() }, totals.items.map { it.lastCents })
        assertEquals(items.map { it["yearCents"]!!.jsonPrimitive.long }, totals.items.map { it.yearCents })
        assertEquals(expected["perYear"]!!.jsonPrimitive.long, totals.perYear)
        assertEquals(expected["perMonth"]!!.jsonPrimitive.long, totals.perMonth)
        // The year's total is six over a multiple of 24: the month rounds to the even cent, not up.
        assertEquals((totals.perYear - 6) / 12, totals.perMonth)
        assertNotEquals(Math.round(totals.perYear / 12.0), totals.perMonth)
    }

    @Test
    fun foundButUndecidedIsListedAndCostsNothing() {
        val listing = SubscriptionFinder.list(SubscriptionFinder.find(snapshot.bills, today), snapshot.subscriptions)
        assertTrue(listing.list.any { it.key == "rent" && it.status == null })
        val rentOnly = SubscriptionFinder.totals(emptyList(), snapshot.bills, snapshot.allocations, today)
        assertEquals(0L, rentOnly.perYear)
    }

    @Test
    fun twoChargesLateItHasStoppedAndIsListedUnderEnded() {
        val listing = SubscriptionFinder.list(SubscriptionFinder.find(snapshot.bills, today), snapshot.subscriptions)
        val totals = SubscriptionFinder.totals(snapshot.subscriptions, snapshot.bills, snapshot.allocations, today)
        val (ended, live) = listing.list.partition { it.status == SubscriptionStatus.TRACKED && it.decisionId in totals.ended }
        assertEquals(listOf("old app", "podcast"), ended.map { it.key }.sorted())
        // Last charged 14 October: due 14 November and 14 December, and 3 days on is today. It still counts.
        assertTrue(live.any { it.key == "language app" && it.status == SubscriptionStatus.TRACKED })
        // Month ends step as java.time's plusMonths, one step after the other: 31 January, 28 February, 28 March.
        val jan31 = LocalDate.parse("2026-01-31")
        assertFalse(SubscriptionFinder.stoppedBy(jan31, "MONTHLY", LocalDate.parse("2026-03-31")))
        assertTrue(SubscriptionFinder.stoppedBy(jan31, "MONTHLY", LocalDate.parse("2026-04-01")))
    }

    @Test
    fun eachTrackedRowTakesItsNewestBillsOwnPartByItsRuleOrItsName() {
        fun bill(id: Long, day: String, cents: Long, category: Long?, note: String, type: Int = BillType.EXPENSE, recurring: Long? = null) =
            Bill(id = id, ledgerId = 1, type = type, categoryId = category, amountCents = cents, currency = "AUD", note = note, atMillis = dayMillis(day), offsetSeconds = 0, recurringId = recurring)
        val bills = listOf(
            bill(1, "2026-10-05", 1199, 1, "Music"),
            bill(2, "2026-11-05", 1299, 1, " MUSIC "),
            bill(3, "2026-11-20", 9999, 1, "Music", type = BillType.INCOME),
            bill(4, "2026-12-01", 8888, 2, "Music"),
            bill(5, "2026-11-10", 2500, 3, "Gym", recurring = 7),
            bill(6, "2026-11-15", 7777, 3, "Gym"),
        )
        val rows = listOf(
            Subscription(1, "music", "Music", 1, "MONTHLY", SubscriptionStatus.TRACKED, null),
            Subscription(2, "gym", "Gym", 3, "WEEKLY", SubscriptionStatus.TRACKED, 7),
            Subscription(3, "music", "Music", null, "YEARLY", SubscriptionStatus.NOT_ONE, null),
            Subscription(4, "none", "None", 1, "MONTHLY", SubscriptionStatus.TRACKED, null),
        )
        val t = SubscriptionFinder.totals(rows, bills, Allocations.NONE, LocalDate.parse("2026-11-20"))
        assertEquals(
            listOf(SubscriptionFinder.Cost(1, 1299, 1299L * 12), SubscriptionFinder.Cost(2, 2500, 2500L * 52), SubscriptionFinder.Cost(4, null, 0)),
            t.items,
        )
        assertEquals(1299L * 12 + 2500L * 52, t.perYear)
        // The gym's last charge was 10 November: due the 17th and 24th, and 3 days on is the 27th.
        assertEquals(emptySet<Long>(), SubscriptionFinder.totals(rows, bills, Allocations.NONE, LocalDate.parse("2026-11-27")).ended)
        val late = SubscriptionFinder.totals(rows, bills, Allocations.NONE, LocalDate.parse("2026-11-28"))
        assertEquals(setOf(2L), late.ended)
        assertEquals(listOf(1L, 4L), late.items.map { it.id })
        assertEquals(listOf(2L, 2L, 3L, 0L, -2L), listOf(18L, 30L, 31L, -6L, -18L).map(SubscriptionFinder::twelfth))
    }
}
