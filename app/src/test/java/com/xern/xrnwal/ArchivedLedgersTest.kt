package com.xern.xrnwal

import com.xern.xrnwal.data.ALL_LEDGERS
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.BACKUP_VERSION
import com.xern.xrnwal.data.BackupReader
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.Budget
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Recurring
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Stats
import com.xern.xrnwal.data.dueSteps
import com.xern.xrnwal.data.newBillLedger
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.data.upcoming
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.ui.BillQuery
import com.xern.xrnwal.ui.ReportFilter
import com.xern.xrnwal.ui.activeLedger
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.YearMonth

/**
 * Archived ledgers (docs/archived.md) against docs/cases/archived-ledgers.json: a small wallet with an
 * archived ledger, and what each place counts, which the laptop page and xrnhub are tested against too.
 */
class ArchivedLedgersTest {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val case: JsonObject = Json.parseToJsonElement(File("../docs/cases/archived-ledgers.json").readText()).jsonObject
    private val wallet = case["wallet"]!!.jsonObject
    private val expected = case["expected"]!!.jsonObject
    private val today = LocalDate.parse(case["today"]!!.jsonPrimitive.content)
    private val month = YearMonth.parse(case["month"]!!.jsonPrimitive.content)

    private fun <T> rows(name: String, serializer: KSerializer<T>): List<T> = json.decodeFromJsonElement(ListSerializer(serializer), wallet[name]!!)

    private val s = Snapshot(
        ledgers = rows("ledgers", Ledger.serializer()),
        accounts = rows("accounts", Account.serializer()),
        categories = rows("categories", Category.serializer()),
        budgets = rows("budgets", Budget.serializer()),
        recurring = rows("recurring", Recurring.serializer()),
        bills = rows("bills", Bill.serializer()),
        rates = rows("rates", CurrencyRate.serializer()),
        baseCurrency = Json.parseToJsonElement(wallet["settings"]!!.jsonPrimitive.content).jsonObject["baseCurrency"]!!.jsonPrimitive.content,
    )

    private fun ids(e: JsonElement?): List<Long> = e!!.jsonArray.map { it.jsonPrimitive.long }
    private fun pairs(e: JsonElement?): List<Pair<Long, Long>> = e!!.jsonArray.map { p -> p.jsonArray.let { it[0].jsonPrimitive.long to it[1].jsonPrimitive.long } }
    private fun JsonObject.long(key: String) = this[key]!!.jsonPrimitive.long

    /** [bills] as the case writes them: ids in order, with what they come to. */
    private fun figures(bills: List<Bill>): Triple<Long, Long, List<Long>> =
        bills.totals(s.allocations).let { Triple(it.expense, it.income, bills.map { b -> b.id }.sorted()) }

    private fun figures(o: JsonObject) = Triple(o.long("expenseCents"), o.long("incomeCents"), ids(o["billIds"]))

    @Test
    fun homesSwitcherAndAllLedgersLeaveTheArchivedOut() {
        assertEquals(ids(expected["switcher"]), s.ledgersInUse.map { it.id })
        assertEquals(figures(expected["allLedgers"]!!.jsonObject), figures(s.inLedger(ALL_LEDGERS)))
        // The calendar and the widgets read the same list.
        assertEquals(listOf(3L), s.ledgersArchived.map { it.id })
        // Home open on a ledger since archived shows All ledgers, as for one deleted.
        assertEquals(ALL_LEDGERS, s.activeLedger(Settings(activeLedger = 3)))
        assertEquals(ALL_LEDGERS, s.activeLedger(Settings(activeLedger = 9)))
        assertEquals(2L, s.activeLedger(Settings(activeLedger = 2)))
        // Its own page still has every bill of it.
        assertEquals(listOf(103L, 104L), s.inLedger(3).map { it.id }.sorted())
    }

    @Test
    fun reportsCountTheLedgersInUseOrExactlyThosePicked() {
        val none = ReportFilter()
        assertEquals(figures(expected["allLedgers"]!!.jsonObject), figures(s.bills.filter { none.matches(it, s) }))
        for (picked in expected["picked"]!!.jsonArray.map { it.jsonObject }) {
            val filter = ReportFilter(ledgers = ids(picked["ledgers"]).toSet())
            assertEquals(picked.toString(), figures(picked), figures(s.bills.filter { filter.matches(it, s) }))
        }
    }

    @Test
    fun searchLeavesTheArchivedOutUnlessPicked() {
        val search = expected["search"]!!.jsonObject
        val text = search["query"]!!.jsonPrimitive.content
        assertEquals(ids(search["none"]), BillQuery(text).apply(s).map { it.id }.sorted())
        val picked = search["picked"]!!.jsonObject
        assertEquals(ids(picked["billIds"]), BillQuery(text, ledgers = ids(picked["ledgers"]).toSet()).apply(s).map { it.id }.sorted())
        // Export Data's All is every ledger: an export is the record.
        assertEquals(listOf(101L, 103L), BillQuery(text).apply(s, archived = true).map { it.id }.sorted())
    }

    @Test
    fun budgetsCountOnlyTheLedgersInUse() {
        val budget = expected["budget"]!!.jsonObject
        val rules = PeriodRules()
        val set = s.budgets.single { it.categoryId == null }.amountCents
        assertEquals(budget.long("totalSpentCents"), Stats.budget(s, month, rules, today, set, includeFuture = false).spentCents)
        for ((category, spent) in pairs(budget["byCategory"])) {
            val catSet = s.budgets.single { it.categoryId == category }.amountCents
            assertEquals(spent, Stats.budget(s, month, rules, today, catSet, includeFuture = false, categoryId = category).spentCents)
        }
        // Rollover counts as the budget does: November carried into December, less the 50.00 spent.
        assertEquals(set - budget.long("totalSpentCents"), Stats.carried(s, month.plusMonths(1), rules, today, set, false, month))
    }

    @Test
    fun onlyTheRulesOfLedgersInUseRecordOrComeUp() {
        val upcoming = expected["upcoming"]!!.jsonArray.map { it.jsonObject }
        val coming = s.upcoming(today.atTime(12, 0), ALL_LEDGERS).bills.map { it.rule.id to it.at.toLocalDate() }
        assertEquals(upcoming.map { it.long("recurringId") to LocalDate.parse(it["day"]!!.jsonPrimitive.content) }, coming)
        // On that day, the rules that record.
        val then = LocalDate.parse(upcoming.first()["day"]!!.jsonPrimitive.content).atTime(23, 0)
        assertEquals(ids(expected["recording"]), dueSteps(s.recurring, s.ledgers, s.accountById.keys, then).map { it.first.id })
        assertEquals(listOf(201L), s.recurringInUse.map { it.id })
    }

    @Test
    fun balancesCountEveryLedger() {
        assertEquals(pairs(expected["balances"]), s.accounts.map { it.id to s.balance(it) })
    }

    @Test
    fun theLastLedgerInUseCantBeArchived() {
        val canArchive = expected["canArchive"]!!.jsonObject
        fun flags(e: JsonElement?) = e!!.jsonArray.map { p -> p.jsonArray.let { it[0].jsonPrimitive.long to it[1].jsonPrimitive.boolean } }
        assertEquals(flags(canArchive["asIs"]), flags(canArchive["asIs"]).map { (id, _) -> id to s.canArchiveLedger(id) })
        val tripArchived = s.copy(ledgers = s.ledgers.map { if (it.name == "Trip") it.copy(archived = true) else it })
        assertEquals(flags(canArchive["onceTripIsArchived"]), flags(canArchive["onceTripIsArchived"]).map { (id, _) -> id to tripArchived.canArchiveLedger(id) })
        // One archived already isn't archived again; nor is it the last in use to keep.
        assertFalse(s.canArchiveLedger(3))
        // Deleting keeps one in use too: the archived can go, the last in use can't.
        assertTrue(tripArchived.canDeleteLedger(3))
        assertTrue(tripArchived.canDeleteLedger(2))
        assertFalse(tripArchived.canDeleteLedger(1))
        assertTrue(s.canDeleteLedger(1))
    }

    @Test
    fun aNewBillNeverStartsInAnArchivedLedger() {
        assertEquals(1L, s.newBillLedger(Settings(activeLedger = 3)))
        assertEquals(1L, s.newBillLedger(Settings(activeLedger = ALL_LEDGERS)))
        assertEquals(2L, s.newBillLedger(Settings(activeLedger = 2)))
        // Added again for today, a bill of the archived ledger goes into one in use.
        val old = s.bills.single { it.id == 103L }
        assertEquals(2L, s.againToday(old, today.toEpochDay() * 86_400_000L, newLedger = 2).ledgerId)
        assertEquals(1L, s.againToday(s.bills.single { it.id == 101L }, today.toEpochDay() * 86_400_000L, newLedger = 2).ledgerId)
    }

    @Test
    fun aRuleInAnArchivedLedgerRecordsNothingUntilItIsInUseAgain() {
        val then = LocalDate.of(2027, 1, 20).atTime(9, 0)
        val due = dueSteps(s.recurring, s.ledgers, s.accountById.keys, then).associate { (rule, steps) -> rule.id to steps.size }
        assertEquals(mapOf(201L to 3), due)
        // Back in use, it records the steps it passed, as a rule paused does.
        val inUse = s.ledgers.map { it.copy(archived = false) }
        assertEquals(mapOf(201L to 3, 202L to 3), dueSteps(s.recurring, inUse, s.accountById.keys, then).associate { (rule, steps) -> rule.id to steps.size })
    }

    @Test
    fun theCopyKeepsWhetherALedgerIsArchived() {
        // The case's wallet as a whole copy of version 5: the tables it leaves out, empty.
        val missing = listOf("tags", "billTags", "plans", "deposits", "checklists", "checklistItems", "reminders")
        val whole = JsonObject(wallet + missing.associateWith { JsonArray(emptyList()) })
        assertEquals(5, BACKUP_VERSION)
        val read = BackupReader.read(whole.toString())
        assertEquals(listOf(false, false, true), read.ledgers.map { it.archived })
        val written = json.encodeToString(read)
        assertEquals(read, BackupReader.read(written))
        val rows = Json.parseToJsonElement(written).jsonObject["ledgers"]!!.jsonArray.map { it.jsonObject }
        assertEquals(listOf(JsonPrimitive(false), JsonPrimitive(false), JsonPrimitive(true)), rows.map { it["archived"] })
        // A copy from before (version 3 or 4) has no such field: every ledger is in use.
        val older = JsonObject(
            whole + ("version" to JsonPrimitive(4)) + ("ledgers" to JsonArray(wallet["ledgers"]!!.jsonArray.map { JsonObject(it.jsonObject - "archived") })),
        )
        assertEquals(listOf(false, false, false), BackupReader.read(older.toString()).ledgers.map { it.archived })
    }
}
