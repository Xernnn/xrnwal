package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.AlreadyStored
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillCsv
import com.xern.xrnwal.data.BillTag
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Tag
import com.xern.xrnwal.domain.Csv
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDateTime

class CsvTest {
    @Test
    fun anImportFindsPeopleByNameButYourAccountWinsAShared() {
        val everyday = Account(id = 1, name = "Everyday")
        val riley = Account(id = 101, name = " Riley ", kind = AccountKind.PERSON)
        val samPerson = Account(id = 102, name = "Sam", kind = AccountKind.PERSON)
        val samAccount = Account(id = 2, name = "sam")
        val byName = BillCsv.accountsByName(listOf(samAccount, everyday, riley, samPerson))
        assertEquals(riley, byName["riley"])
        assertEquals(everyday, byName["everyday"])
        assertEquals(samAccount, byName["sam"])
    }

    @Test
    fun parserHandlesQuotesNewlinesAndBom() {
        val rows = Csv.parse("﻿a,b\r\n\"x,1\",\"say \"\"hi\"\"\"\n\"two\nlines\",z")
        assertEquals(listOf("a", "b"), rows[0])
        assertEquals(listOf("x,1", "say \"hi\""), rows[1])
        assertEquals(listOf("two\nlines", "z"), rows[2])
    }

    @Test
    fun writerRoundTripsAwkwardCells() {
        val table = listOf(listOf("Note", "Amount"), listOf("a, \"b\"\nc", "1.50"))
        assertEquals(table, Csv.parse(Csv.write(table)))
    }

    /** docs/cases/csv-guard.json: each cell's text and what it is in the file, which the laptop page checks too. */
    private val guarded: List<Pair<String, String>> =
        Json.parseToJsonElement(File("../docs/cases/csv-guard.json").readText()).jsonObject["cells"]!!.jsonArray
            .map { it.jsonObject }.map { it["text"]!!.jsonPrimitive.content to it["written"]!!.jsonPrimitive.content }

    @Test
    fun aCellASpreadsheetWouldWorkOutIsGuardedAndANumberIsNot() {
        assertTrue(guarded.size >= 25)
        for ((text, written) in guarded) {
            val file = Csv.write(listOf(listOf("x", text, "y")))
            assertEquals("\uFEFFx,$written,y\r\n", file)
            val cell = Csv.parse(file).single()[1]
            assertEquals(text, Csv.text(cell))
            // Versions before the guard trim every cell, and that is enough to be rid of it.
            assertEquals(text.trim(), cell.trim())
            assertFalse(written, cell.isNotEmpty() && cell[0] in "=+@\t\r")
        }
    }

    @Test
    fun billsThatLookLikeFormulasComeBackTheSame() {
        for (text in guarded.map { it.first }.filter { it.isNotEmpty() }) {
            val snapshot = Snapshot(
                ledgers = listOf(Ledger(id = 1, name = text)),
                accounts = listOf(Account(id = 1, name = text), Account(id = 2, name = text)),
                categories = listOf(
                    Category(id = 1, type = BillType.EXPENSE, name = text, icon = "x"),
                    Category(id = 2, type = BillType.EXPENSE, name = text, icon = "x", parentId = 1),
                ),
                tags = listOf(Tag(id = 1, name = "=a"), Tag(id = 2, name = "b")),
                billTags = listOf(BillTag(1, 1), BillTag(1, 2)),
                bills = listOf(
                    Bill(
                        id = 1, ledgerId = 1, type = BillType.EXPENSE, categoryId = 2, accountId = 1, toAccountId = 2,
                        amountCents = 1250, currency = "AUD", rate = 1.0, note = text,
                        atMillis = BillCsv.millisOf(LocalDateTime.of(2026, 10, 4, 7, 30)),
                    ),
                ),
            )
            val row = BillCsv.read(BillCsv.write(snapshot, snapshot.bills), "AUD").rows.single()
            assertEquals(List(6) { text }, listOf(row.note, row.category, row.subcategory, row.account, row.toAccount, row.ledger))
            assertEquals(listOf("=a", "b"), row.tags)
            assertEquals(1250L, row.cents)
            assertEquals(1.0, row.rate!!, 0.0)
        }
    }

    @Test
    fun aFileFromBeforeTheGuardOrFromAnotherAppReadsAsItDid() {
        val old = BillCsv.read(
            BillCsv.header.joinToString(",") + "\r\n2026-11-01,12:30:00,Expense,+Food,,18.95,AUD,1.0,@home,,0.00,Daily,-a;b,=1+1,Yes\r\n",
            "AUD",
        ).rows.single()
        assertEquals(listOf("+Food", "@home", "=1+1"), listOf(old.category, old.account, old.note))
        assertEquals(listOf("-a", "b"), old.tags)
        val other = BillCsv.read("Date,Amount,Category,Note\n2026-11-01,\u00A0-5.00,\u00A0\u00A0Food,\u00A0- milk\n", "AUD").rows.single()
        assertEquals(listOf("Food", "- milk"), listOf(other.category, other.note))
        assertEquals(500L, other.cents)
        assertEquals(BillType.EXPENSE, other.type)
    }

    private val otherAppExport =
        "Date,Category,Subcategory,Bill type,Amount,Currency,Notes,Account,Ledger,Tags,Included in budget,Id,Image\r\n" +
            "2026-10-05 19:30:00,Food,,Expenses,18.95,AUD,Lunch,Revolut,General,,1,1_1,\r\n" +
            "2026-10-04 12:00:00,Gift,,Expenses,1200000.0,VND,,Bank,General,Data,0,1_2,\r\n" +
            "2026-10-03 09:00:00,\"Savings \nRevolut\",,Transfer,100.0,AUD,Top up,Savings ,,,,1_3,\r\n"

    @Test
    fun readsAnExportWithBothTransferAccountsInCategory() {
        val result = BillCsv.read(otherAppExport, "AUD")
        assertTrue(result.skipped.isEmpty())
        val (food, gift, transfer) = result.rows
        assertEquals(BillType.EXPENSE, food.type)
        assertEquals("Food", food.category)
        assertTrue(food.inBudget)
        assertEquals(120000000L, gift.cents)
        assertEquals(listOf("Data"), gift.tags)
        assertFalse(gift.inBudget)
        assertEquals(BillType.TRANSFER, transfer.type)
        assertEquals("Savings", transfer.account)
        assertEquals("Revolut", transfer.toAccount)
        assertEquals("", transfer.category)
        assertEquals("", transfer.ledger)
    }

    @Test
    fun aForeignBillNeedsARate() {
        val rows = BillCsv.read(otherAppExport, "AUD").rows
        assertEquals(listOf("VND"), BillCsv.missingRates(rows, "AUD", emptySet()))
        assertTrue(BillCsv.missingRates(rows, "AUD", setOf("VND")).isEmpty())
        assertTrue(BillCsv.missingRates(rows.map { it.copy(rate = 0.00005) }, "AUD", emptySet()).isEmpty())
        assertTrue(BillCsv.missingRates(rows, "VND", setOf("AUD")).isEmpty())
    }

    @Test
    fun aRateThatIsNotAPositiveNumberCountsAsMissing() {
        val file = "Date,Amount,Currency,Rate\r\n" +
            "2026-10-01,10,VND,0\r\n" +
            "2026-10-02,10,VND,-2\r\n" +
            "2026-10-03,10,VND,NaN\r\n" +
            "2026-10-04,10,VND,Infinity\r\n" +
            "2026-10-05,10,VND,\"0,00006\"\r\n"
        val rows = BillCsv.read(file, "AUD").rows
        assertEquals(listOf(null, null, null, null, 0.00006), rows.map { it.rate })
        // So the import asks for a rate first, instead of counting every bill as nothing, or not opening again.
        assertEquals(listOf("VND"), BillCsv.missingRates(rows, "AUD", emptySet()))
    }

    @Test
    fun aNewAccountTakesACurrencyOnlyWhenAllItsBillsAgree() {
        val rows = BillCsv.read(otherAppExport, "AUD").rows
        val paypal = rows[0].copy(account = "PayPal", currency = "USD")
        val mixed = rows[0].copy(account = "Bank", currency = "AUD")
        val found = BillCsv.accountCurrencies(rows + paypal + mixed, "AUD")
        assertEquals("USD", found["paypal"])
        assertEquals("AUD", found["bank"])
        assertEquals("AUD", found["revolut"])
    }

    @Test
    fun templateReadsBack() {
        val result = BillCsv.read(BillCsv.template(), "AUD")
        assertTrue(result.skipped.isEmpty())
        assertEquals(listOf(BillType.EXPENSE, BillType.INCOME, BillType.TRANSFER), result.rows.map { it.type })
        assertEquals(1895L, result.rows[0].cents)
        assertEquals("Savings", result.rows[2].toAccount)
    }

    @Test
    fun exportReadsBackExactly() {
        val snapshot = Snapshot(
            ledgers = listOf(Ledger(id = 1, name = "General")),
            accounts = listOf(Account(id = 1, name = "Bank", currency = "VND")),
            categories = listOf(
                Category(id = 1, type = BillType.EXPENSE, name = "Food", icon = "x"),
                Category(id = 2, type = BillType.EXPENSE, name = "Lunch", icon = "x", parentId = 1),
            ),
            bills = listOf(
                Bill(
                    id = 1, ledgerId = 1, type = BillType.EXPENSE, categoryId = 2, accountId = 1,
                    amountCents = 120_000_000, currency = "VND", rate = 0.00005548, note = "a, b",
                    atMillis = BillCsv.millisOf(LocalDateTime.of(2026, 10, 4, 7, 30)), inBudget = false,
                ),
            ),
        )
        val row = BillCsv.read(BillCsv.write(snapshot, snapshot.bills), "AUD").rows.single()
        assertEquals(LocalDateTime.of(2026, 10, 4, 7, 30), row.at)
        assertEquals("Food", row.category)
        assertEquals("Lunch", row.subcategory)
        assertEquals(120_000_000L, row.cents)
        assertEquals("VND", row.currency)
        assertEquals(0.00005548, row.rate!!, 1e-12)
        assertEquals("a, b", row.note)
        assertFalse(row.inBudget)
    }

    @Test
    fun aCurrencyWithoutCentsReadsOneMarkAsThousands() {
        val file = "Date,Amount,Currency,Fee,Type\r\n" +
            "2026-10-01,500.000,VND,1.000,Transfer\r\n" +
            "2026-10-02,\"1,500\",VND,0,Expense\r\n" +
            "2026-10-03,1200000.0,VND,0,Expense\r\n" +
            "2026-10-04,500.000,AUD,0,Expense\r\n" +
            "2026-10-05,\"1,500\",AUD,0,Expense\r\n" +
            "2026-10-06,\"1,500\",,0,Expense\r\n"
        val rows = BillCsv.read(file, "VND").rows
        // 500,000 and 1,500 dong, with a fee of 1,000; a decimal written out stays one.
        assertEquals(listOf(50_000_000L, 150_000L, 120_000_000L), rows.take(3).map { it.cents })
        assertEquals(100_000L, rows[0].feeCents)
        // Dollars have cents, so a file's single mark is a decimal, as before: 500 and 1.50.
        assertEquals(listOf(50_000L, 150L), rows.drop(3).take(2).map { it.cents })
        // No currency given: the base's, here the dong.
        assertEquals(150_000L, rows[5].cents)
        assertEquals(150L, BillCsv.read(file, "AUD").rows[5].cents)
    }

    @Test
    fun columnsAreFoundByNameInAnyOrder() {
        val text = "Note,Money,Bill Date,Ledger Name\nLunch,-12.50,2026/10/04 07:30,General\nPay,650,2026/10/05,General\n"
        val rows = BillCsv.read(text, "AUD").rows
        assertEquals(2, rows.size)
        assertEquals(BillType.EXPENSE, rows[0].type)
        assertEquals(1250L, rows[0].cents)
        assertEquals(BillType.INCOME, rows[1].type)
    }

    @Test
    fun unreadableRowsAreReportedNotDropped() {
        val result = BillCsv.read("Date,Amount\n2026-10-04,5\nnonsense,5\n2026-10-05,abc\n", "AUD")
        assertEquals(1, result.rows.size)
        assertEquals(2, result.skipped.size)
    }

    @Test
    fun identicalRowsInOneFileAreBothKept() {
        val empty = AlreadyStored(emptyList<String>())
        assertFalse(empty.claim("coffee"))
        assertFalse(empty.claim("coffee"))
    }

    @Test
    fun importingTheSameFileTwiceAddsNothing() {
        val stored = AlreadyStored(listOf("coffee", "coffee", "rent"))
        assertTrue(stored.claim("coffee"))
        assertTrue(stored.claim("coffee"))
        assertTrue(stored.claim("rent"))
        assertFalse("a third identical row is new", stored.claim("coffee"))
    }

    /** Each date is tried in the form the last one had first: the others are still read, wherever they come. */
    @Test
    fun everyFormOfDateIsReadInOneFile() {
        val written = listOf(
            "2026-12-05 08:09:10" to LocalDateTime.of(2026, 12, 5, 8, 9, 10), "2026/12/05 08:09" to LocalDateTime.of(2026, 12, 5, 8, 9),
            "05/12/2026" to LocalDateTime.of(2026, 12, 5, 0, 0), "20261205" to LocalDateTime.of(2026, 12, 5, 0, 0),
            "05/12/2026 08:09" to LocalDateTime.of(2026, 12, 5, 8, 9), "2026-12-05" to LocalDateTime.of(2026, 12, 5, 0, 0),
            "2026/12/05 08:09:10" to LocalDateTime.of(2026, 12, 5, 8, 9, 10), "2026-12-05 08:09" to LocalDateTime.of(2026, 12, 5, 8, 9),
            "2026/12/05" to LocalDateTime.of(2026, 12, 5, 0, 0),
        )
        for (order in listOf(written, written.reversed(), written.sortedBy { it.first })) {
            val read = BillCsv.read("Date,Amount\n" + order.joinToString("\n") { "${it.first},12" }, "AUD")
            assertEquals(order.map { it.second }, read.rows.map { it.at })
        }
        assertEquals(1, BillCsv.read("Date,Amount\n05-12-2026,12\n05/12/2026,12", "AUD").skipped.size)
    }
}
