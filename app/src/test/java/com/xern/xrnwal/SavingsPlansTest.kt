package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.SavingsDeposit
import com.xern.xrnwal.data.SavingsPlan
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.SyncRows
import com.xern.xrnwal.data.SyncTables
import com.xern.xrnwal.data.canRestore
import com.xern.xrnwal.data.edited
import com.xern.xrnwal.data.ofPlan
import com.xern.xrnwal.domain.SavingsType
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A savings plan changed and a deposit taken back on the phone, as the laptop page does both (web/lib/edits/planning.js). */
class SavingsPlansTest {
    private val db = JdbcSyncDatabase()
    private val rows = SyncRows(File("photos"))

    @After
    fun close() = db.close()

    private val everyday = 1L
    private val saver = 2L
    private val plan = SavingsPlan(
        id = 5_000_000_001, type = SavingsType.FLEXIBLE.name, name = "Holiday", targetCents = 300_000, startCents = 300_000, currency = "AUD",
        startEpochDay = 20_700, accountId = saver, fromAccountId = everyday,
    )
    private val first = SavingsDeposit(id = 9, planId = plan.id, amountCents = 5_000, atMillis = 1_000, fromAccountId = everyday)
    private val second = SavingsDeposit(id = 7, planId = plan.id, amountCents = 7_000, atMillis = 2_000, fromAccountId = everyday)

    private fun put(table: String, row: Any) = db.write { sql ->
        val t = SyncTables.named(table)!!
        rows.write(sql, t, rows.encode(t, row))
    }

    /** (table, rowKey, fields) of each change the sync will send, oldest first; then forgets them. */
    private fun taken(): List<Triple<String, String, String>> = db.write { sql ->
        sql.query("SELECT tableName, rowKey, fields FROM pendingChanges ORDER BY seq")
            .map { Triple(it["tableName"] as String, it["rowKey"] as String, it["fields"] as String) }
            .also { sql.execute("DELETE FROM pendingChanges") }
    }

    @Test
    fun aStepIsTheDepositMadeAtItsTurnWhateverOrderTheyComeIn() {
        val other = first.copy(id = 1, planId = 3)
        val sameMoment = second.copy(id = 8)
        assertEquals(listOf(first, second, sameMoment), listOf(sameMoment, second, other, first).ofPlan(plan.id))
    }

    @Test
    fun aDepositTakenBackGivesBothAccountsTheirMoneyAndUndoTakesItAgain() {
        val s = Snapshot(accounts = listOf(Account(id = everyday, name = "Everyday", openingCents = 100_000), Account(id = saver, name = "Saver")), plans = listOf(plan), deposits = listOf(second, first))
        fun balances(of: Snapshot) = of.accounts.map { of.balance(it) }
        assertEquals(listOf(88_000L, 12_000L), balances(s))
        val left = s.copy(deposits = s.deposits - second)
        assertEquals(listOf(95_000L, 5_000L), balances(left))
        assertTrue(canRestore(second, left.plans, left.deposits))
        assertEquals(listOf(88_000L, 12_000L), balances(left.copy(deposits = left.deposits + second)))
    }

    @Test
    fun aDepositIsNotPutBackTwiceNorIntoAPlanThatIsGone() {
        assertFalse(canRestore(second, listOf(plan), listOf(first, second)))
        assertFalse(canRestore(second, emptyList(), emptyList()))
    }

    @Test
    fun theSyncSendsADepositDeletedAndPutBackUnderItsOwnId() {
        put("plans", plan)
        put("deposits", first)
        put("deposits", second)
        taken()
        // As the app deletes one.
        val sql = Regex("""@Query\("([^"]+)"\) suspend fun deleteDeposit\(id: Long\)""").find(File("src/main/java/com/xern/xrnwal/data/AppDatabase.kt").readText())!!.groupValues[1]
        db.write { it.execute(sql.replace(":id", "?"), second.id) }
        assertEquals(listOf(Triple("deposits", "7", "-")), taken())
        put("deposits", second)
        assertEquals(listOf(Triple("deposits", "7", "*")), taken())
    }

    // The cases web/test/planning.test.mjs has for the laptop page's plan.save.

    private val rent = plan.copy(type = SavingsType.INCREMENT.name, startCents = 1_000, targetCents = 1_378_000, repeatKind = "MONTHLY", repeatValue = 31, repetitions = 52)

    @Test
    fun aPlanChangedKeepsItsIdItsKindAndWhatItsDepositsAreCountedIn() {
        val entered = SavingsPlan(name = "Laptop", icon = "💻", targetCents = 250_000, startCents = 250_000, currency = "USD", startEpochDay = 20_800, accountId = 3, fromAccountId = everyday, note = "New")
        assertEquals(entered.copy(id = rent.id, type = rent.type, currency = "AUD", accountId = saver), rent.edited(entered, hasDeposits = true))
        val free = rent.edited(entered, hasDeposits = false)!!
        assertEquals("USD", free.currency)
        assertEquals(3L, free.accountId)
    }

    @Test
    fun aPlansTwoAccountsStayTwo() {
        assertEquals(null, plan.edited(plan.copy(fromAccountId = saver), hasDeposits = true))
        // Moved to another receive account on the page, but its deposits keep it where it was.
        assertEquals(null, plan.edited(plan.copy(accountId = 3, fromAccountId = saver), hasDeposits = true))
        assertEquals(plan.copy(accountId = null, fromAccountId = null), plan.edited(plan.copy(accountId = null, fromAccountId = null), hasDeposits = false))
    }

    @Test
    fun aRepeatStaysAsItWasWhileItsStartAndPeriodDo() {
        // On the 31st, begun on a 30th: the editor would work out the 30th.
        assertEquals(31, rent.edited(rent.copy(name = "House", repeatValue = 30), hasDeposits = true)!!.repeatValue)
        assertEquals(1, rent.edited(rent.copy(startEpochDay = rent.startEpochDay + 1, repeatValue = 1), hasDeposits = true)!!.repeatValue)
        assertEquals(5, rent.edited(rent.copy(repeatKind = "WEEKLY", repeatValue = 5), hasDeposits = true)!!.repeatValue)
    }

    @Test
    fun theEditorAsksForAnIncrementPlansFirstDepositAndTheOthersTarget() {
        assertEquals(1_000L, rent.editorCents)
        assertEquals(300_000L, plan.editorCents)
    }

    @Test
    fun theSyncSendsOnlyWhatChangedInAPlanAndNoneOfItsDeposits() {
        put("plans", plan)
        put("deposits", first)
        taken()
        put("plans", plan.edited(plan.copy(id = 0, name = "Trip", targetCents = 400_000, startCents = 400_000), hasDeposits = true)!!)
        assertEquals(listOf(Triple("plans", plan.id.toString(), ",name,startCents,targetCents")), taken().map { (t, k, f) -> Triple(t, k, "," + f.split(',').filter(String::isNotEmpty).sorted().joinToString(",")) })
    }
}
