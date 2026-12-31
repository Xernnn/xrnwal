package com.xern.xrnwal

import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.Subscription
import com.xern.xrnwal.data.SubscriptionFinder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.LocalDate

/** Subscriptions against docs/cases/subscriptions.json, the cases the laptop page checks too. */
class SubscriptionsTest {
    private val cases = Json.parseToJsonElement(File("../docs/cases/subscriptions.json").readText()).jsonObject["cases"]!!.jsonArray.map { it.jsonObject }

    private fun JsonElement?.longOrNull(): Long? = if (this == null || this is JsonNull) null else jsonPrimitive.long
    private fun JsonElement?.dayOrNull(): LocalDate? = if (this == null || this is JsonNull) null else LocalDate.parse(jsonPrimitive.content)
    private fun JsonObject.string(name: String) = get(name)!!.jsonPrimitive.content
    private fun JsonObject.long(name: String) = get(name)!!.jsonPrimitive.long

    /** A bill on its own day, as the case gives it: noon, with no offset. */
    private fun bill(o: JsonObject) = Bill(
        id = o.long("id"),
        ledgerId = 1,
        type = o["type"]!!.jsonPrimitive.int,
        categoryId = o["categoryId"].longOrNull(),
        amountCents = o.long("amountCents"),
        currency = o.string("currency"),
        rate = o["rate"]!!.jsonPrimitive.double,
        note = o.string("note"),
        atMillis = LocalDate.parse(o.string("day")).toEpochDay() * 86_400_000L + 12 * 3_600_000L,
        offsetSeconds = 0,
    )

    private fun decision(o: JsonObject) = Subscription(
        id = o.long("id"),
        key = o.string("key"),
        name = o.string("name"),
        categoryId = o["categoryId"].longOrNull(),
        cadence = o.string("cadence"),
        status = o["status"]!!.jsonPrimitive.int,
        recurringId = o["recurringId"].longOrNull(),
    )

    @Test
    fun everySharedCase() {
        assertEquals(14, cases.size)
        cases.forEach { case ->
            val name = case.string("name")
            val today = LocalDate.parse(case.string("today"))
            val found = SubscriptionFinder.find(case["bills"]!!.jsonArray.map { bill(it.jsonObject) }, today)
            val want = case["found"]!!.jsonArray.map { it.jsonObject }
            assertEquals(name, want.size, found.size)
            want.zip(found).forEach { (w, f) ->
                assertEquals(name, w.string("key"), f.key)
                assertEquals(name, w.string("name"), f.name)
                assertEquals(name, w["categoryId"].longOrNull(), f.categoryId)
                assertEquals(name, w.string("currency"), f.currency)
                assertEquals(name, w.string("cadence"), f.cadence)
                assertEquals(name, w["billIds"]!!.jsonArray.map { it.jsonPrimitive.long }, f.billIds)
                assertEquals(name, LocalDate.parse(w.string("lastDay")), f.lastDay)
                assertEquals(name, w.long("lastCents"), f.lastCents)
                assertEquals(name, w.long("previousCents"), f.previousCents)
                assertEquals(name, w["upSince"].dayOrNull(), f.upSince)
                assertEquals(name, LocalDate.parse(w.string("nextDue")), f.nextDue)
                assertEquals(name, w.long("lastBase"), f.lastBase)
                assertEquals(name, w.long("monthlyBase"), f.monthlyBase)
                assertEquals(name, w.long("yearlyBase"), f.yearlyBase)
                assertEquals(name, w["ended"]!!.jsonPrimitive.boolean, f.ended)
            }
            val listing = SubscriptionFinder.list(found, case["decisions"]!!.jsonArray.map { decision(it.jsonObject) })
            assertEquals(name, case["shown"]!!.jsonArray.map { it.jsonPrimitive.content }, listing.list.map { it.key })
            assertEquals(name, case["notices"]!!.jsonArray.map { it.jsonPrimitive.content }, SubscriptionFinder.notices(listing, today))
        }
    }

    @Test
    fun keysDropAccentsCaseAndPunctuation() {
        assertEquals("netflix com", SubscriptionFinder.key("  Netflix.com "))
        assertEquals("dien thoai", SubscriptionFinder.key("Điện thoại!"))
        assertEquals("", SubscriptionFinder.key("..."))
        assertEquals("", SubscriptionFinder.key(null))
    }
}

/** What "Make recurring" fills in, the notices posted once each, and the link they open. */
class SubscriptionChoicesTest {
    private val zone = java.time.ZoneId.systemDefault()

    private fun bill(id: Long, day: String, cents: Long, note: String, hour: Int = 9, minute: Int = 30): Bill {
        val at = LocalDate.parse(day).atTime(hour, minute).atZone(zone).toInstant().toEpochMilli()
        return Bill(id = id, ledgerId = 4, type = com.xern.xrnwal.data.BillType.EXPENSE, categoryId = 9, accountId = 2, amountCents = cents, currency = "AUD", note = note, atMillis = at)
    }

    private val today = LocalDate.parse("2026-12-17")
    private val storage = listOf(bill(1, "2026-10-15", 1000, "Storage"), bill(2, "2026-11-15", 1000, "Storage"), bill(3, "2026-12-15", 1090, "Storage"))
    private val insurance = listOf(bill(11, "2023-12-21", 50_000, "Insurance"), bill(12, "2024-12-22", 52_000, "Insurance"), bill(13, "2025-12-22", 52_000, "Insurance"))

    @Test
    fun makeRecurringStartsAtTheNextChargeAndNeverInThePast() {
        val found = SubscriptionFinder.find(storage, today).single()
        val rule = SubscriptionFinder.recurringFor(found, storage.last(), today)
        assertEquals(LocalDate.parse("2027-01-15"), rule.start)
        assertEquals("MONTHLY", rule.repeatKind)
        assertEquals(15, rule.repeatValue)
        assertEquals(0, rule.times)
        assertEquals(1090L, rule.amountCents)
        assertEquals("Storage", rule.note)
        assertEquals(4L, rule.ledgerId)
        assertEquals(2L, rule.accountId)
        assertEquals(9L, rule.categoryId)
        assertEquals(9 * 60 + 30, rule.minuteOfDay)
        assertEquals(null, rule.problem())
        // Its first step is its start, and nothing is due yet.
        assertEquals(rule.start, rule.rule.occurrence(rule.start, 0))
        assertEquals(emptyList<Any>(), rule.due(today.atTime(23, 59), setOf(4L), setOf(2L)))

        // Overdue: the first step after today, from the last charge.
        val late = SubscriptionFinder.find(storage, LocalDate.parse("2027-01-20")).single()
        assertEquals(LocalDate.parse("2027-02-15"), SubscriptionFinder.firstDueAfter(late, LocalDate.parse("2027-01-20")))
        // Due today counts as gone by.
        assertEquals(LocalDate.parse("2027-02-15"), SubscriptionFinder.firstDueAfter(late, LocalDate.parse("2027-01-15")))

        // Weekly on its weekday; yearly on its date; the 31st stays the month's last.
        val weekly = listOf(bill(21, "2026-11-30", 500, "Paper"), bill(22, "2026-12-07", 500, "Paper"), bill(23, "2026-12-14", 500, "Paper"))
        val week = SubscriptionFinder.recurringFor(SubscriptionFinder.find(weekly, today).single(), weekly.last(), today)
        assertEquals("WEEKLY", week.repeatKind)
        assertEquals(LocalDate.parse("2026-12-21"), week.start)
        assertEquals(week.start.dayOfWeek.value, week.repeatValue)
        val year = SubscriptionFinder.recurringFor(SubscriptionFinder.find(insurance, today).single(), insurance.last(), today)
        assertEquals("YEARLY", year.repeatKind)
        assertEquals(LocalDate.parse("2026-12-22"), year.start)
        val ends = listOf(bill(31, "2026-10-31", 900, "Domain"), bill(32, "2026-11-30", 900, "Domain"), bill(33, "2026-12-31", 900, "Domain"))
        val month = SubscriptionFinder.recurringFor(SubscriptionFinder.find(ends, LocalDate.parse("2027-01-10")).single(), ends.last(), LocalDate.parse("2027-01-10"))
        assertEquals(LocalDate.parse("2027-01-31"), month.start)
        assertEquals(LocalDate.parse("2027-02-28"), month.rule.occurrence(month.start, 1))
    }

    @Test
    fun noticesSayWhatHappenedAndArePostedOnce() {
        val wallet = com.xern.xrnwal.data.Snapshot(
            bills = storage + insurance,
            subscriptions = listOf(Subscription(id = 1, key = "storage", name = "Storage", categoryId = 9, cadence = "MONTHLY", status = 0)),
        )
        val notes = com.xern.xrnwal.work.SubscriptionNotes.notes(wallet, com.xern.xrnwal.data.Settings(), today)
        // In the page's order: the one due first first.
        assertEquals(listOf("due:insurance:2026-12-22", "up:storage:3"), notes.map { it.key })
        assertEquals("Insurance is due on Dec 22", notes[0].title)
        assertEquals("Storage went up to ${com.xern.xrnwal.ui.Fmt(com.xern.xrnwal.data.Settings()).money(1090, "AUD")}", notes[1].title)
        // Behind the app lock they say no more.
        val locked = com.xern.xrnwal.work.SubscriptionNotes.notes(wallet, com.xern.xrnwal.data.Settings(pinHash = "x"), today)
        assertEquals(listOf("Subscriptions", "Subscriptions"), locked.map { it.title })

        // Each once: what was sent isn't posted again, and what is no longer current is forgotten.
        val (first, keep) = com.xern.xrnwal.work.SubscriptionNotes.plan(notes, setOf("due:old:2026-01-01"))
        assertEquals(notes, first)
        assertEquals(setOf("up:storage:3", "due:insurance:2026-12-22"), keep)
        val (again, still) = com.xern.xrnwal.work.SubscriptionNotes.plan(notes, keep)
        assertEquals(emptyList<Any>(), again)
        assertEquals(keep, still)
        val (later, pruned) = com.xern.xrnwal.work.SubscriptionNotes.plan(notes.drop(1), keep)
        assertEquals(emptyList<Any>(), later)
        assertEquals(setOf("up:storage:3"), pruned)
    }

    @Test
    fun aNoticeAtNightMakesNoSound() {
        val quiet = { hour: Int, minute: Int -> com.xern.xrnwal.work.SubscriptionNotes.quiet(java.time.LocalTime.of(hour, minute)) }
        assertEquals(listOf(true, true, true, true), listOf(quiet(0, 5), quiet(3, 0), quiet(7, 59), quiet(22, 0)))
        assertEquals(listOf(false, false, false), listOf(quiet(8, 0), quiet(12, 30), quiet(21, 59)))
    }

    @Test
    fun aNoticeOpensTheSubscriptionsPage() {
        val wallet = com.xern.xrnwal.data.Snapshot(ledgers = listOf(com.xern.xrnwal.data.Ledger(id = 1, name = "General")))
        assertEquals("subscriptions", com.xern.xrnwal.ui.linkRoute("xrnwal://subscriptions", lockShown = false, wallet))
        assertEquals(null, com.xern.xrnwal.ui.linkRoute("xrnwal://subscriptions", lockShown = true, wallet))
    }
}
