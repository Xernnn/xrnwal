package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.TaxKind
import com.xern.xrnwal.data.TaxPack
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.ui.BillQuery
import com.xern.xrnwal.ui.labelFor
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import java.time.LocalDate
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream

/** The tax pack against docs/cases/taxpack.json, which the laptop page checks too, and the tax labels' own rules. */
class TaxPackTest {
    private val case: JsonObject = Json.parseToJsonElement(File("../docs/cases/taxpack.json").readText()).jsonObject

    private fun JsonElement?.longOrNull(): Long? = if (this == null || this is JsonNull) null else jsonPrimitive.long
    private fun JsonElement?.stringOrNull(): String? = if (this == null || this is JsonNull) null else jsonPrimitive.content

    private fun dayMillis(iso: String) = LocalDate.parse(iso).toEpochDay() * 86_400_000L + 12 * 3_600_000L

    private val input = case["input"]!!.jsonObject
    private val rules = PeriodRules(fyStartMonth = input["settings"]!!.jsonObject["fyStartMonth"]!!.jsonPrimitive.int)
    private val year = input["year"]!!.jsonPrimitive.int
    private val unreadable = input["unreadable"]!!.jsonArray.map { it.jsonPrimitive.content }.toSet()

    private val snapshot: Snapshot = run {
        val accounts = input["accounts"]!!.jsonArray.map { it.jsonObject }.map {
            Account(id = it["id"]!!.jsonPrimitive.long, name = it["name"]!!.jsonPrimitive.content, kind = it["kind"]!!.jsonPrimitive.int, currency = it["currency"]!!.jsonPrimitive.content)
        }
        Snapshot(
            baseCurrency = input["settings"]!!.jsonObject["baseCurrency"]!!.jsonPrimitive.content,
            accounts = accounts.filter { it.kind != AccountKind.PERSON },
            people = accounts.filter { it.kind == AccountKind.PERSON },
            categories = input["categories"]!!.jsonArray.map { it.jsonObject }.map {
                Category(
                    id = it["id"]!!.jsonPrimitive.long,
                    type = it["type"]!!.jsonPrimitive.int,
                    name = it["name"]!!.jsonPrimitive.content,
                    icon = "⭐",
                    parentId = it["parentId"].longOrNull(),
                    taxId = it["taxId"].longOrNull(),
                )
            },
            taxKinds = input["taxKinds"]!!.jsonArray.map { it.jsonObject }.map {
                TaxKind(it["id"]!!.jsonPrimitive.long, it["name"]!!.jsonPrimitive.content, it["sort"]!!.jsonPrimitive.int)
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
                    photo = it["photo"].stringOrNull(),
                    atMillis = dayMillis(it["day"]!!.jsonPrimitive.content),
                    offsetSeconds = 0,
                    taxId = it["taxId"].longOrNull(),
                )
            },
            billShares = input["billShares"]!!.jsonArray.map { it.jsonObject }.map {
                BillShare(it["billId"]!!.jsonPrimitive.long, it["accountId"]!!.jsonPrimitive.long, it["amountCents"]!!.jsonPrimitive.long)
            },
        )
    }

    private val pack = TaxPack.build(snapshot, year, rules) { it !in unreadable }
    private val expected = case["expected"]!!.jsonObject

    @Test
    fun aLabelledIncomeIsListedButNotInTheTotalWhichNeverGoesBelowZero() {
        val incomes = pack.labels.flatMap { it.lines }.filter { it.bill.type == BillType.INCOME }
        assertTrue(incomes.isNotEmpty())
        incomes.forEach { assertNull(it.counted) }
        pack.labels.forEach { label ->
            assertTrue(label.kind.name, label.total >= 0)
            assertEquals(label.lines.filter { it.bill.type == BillType.EXPENSE }.sumOf { it.counted!! }, label.total)
        }
        val only = TaxPack.Label(TaxKind(77, "Side work", 9), incomes.take(1))
        assertEquals(0L, only.total)
    }

    @Test
    fun thePackMatchesTheSharedCase() {
        assertEquals(expected["name"]!!.jsonPrimitive.content, pack.name)
        assertEquals(expected["label"]!!.jsonPrimitive.content, pack.label)
        val labels = expected["labels"]!!.jsonArray.map { it.jsonObject }
        assertEquals(labels.map { it["name"]!!.jsonPrimitive.content }, pack.labels.map { it.kind.name })
        labels.zip(pack.labels).forEach { (want, got) ->
            assertEquals(want["billIds"]!!.jsonArray.map { it.jsonPrimitive.long }, got.lines.map { it.bill.id })
            assertEquals(want["counted"]!!.jsonArray.map { it.longOrNull() }, got.lines.map { it.counted })
            assertEquals(want["total"]!!.jsonPrimitive.long, got.total)
        }
        assertEquals(expected["missing"]!!.jsonPrimitive.int, pack.missing)
        assertEquals(
            expected["income"]!!.jsonArray.map { (it as JsonArray).let { pair -> pair[0].jsonPrimitive.content to pair[1].jsonPrimitive.long } },
            pack.income.map { it.name to it.cents },
        )
        assertEquals(
            expected["receipts"]!!.jsonArray.map { (it as JsonArray).let { pair -> pair[0].jsonPrimitive.long to pair[1].jsonPrimitive.content } },
            pack.labels.flatMap { it.lines }.mapNotNull { line -> line.receipt?.let { line.bill.id to it } },
        )
    }

    @Test
    fun theCsvMatchesTheSharedCaseByteForByte() {
        val want = expected["csv"]!!.jsonPrimitive.content
        assertArrayEquals(want.toByteArray(Charsets.UTF_8), TaxPack.csv(snapshot, pack).toByteArray(Charsets.UTF_8))
    }

    @Test
    fun theZipHoldsEachReceiptStoredUnderItsName() {
        val folder = Files.createTempDirectory("taxpack").toFile()
        try {
            snapshot.bills.mapNotNull { it.photo }.filter { it !in unreadable && it.isNotEmpty() }.distinct().forEach {
                File(folder, it).writeBytes("photo $it".toByteArray())
            }
            val out = ByteArrayOutputStream()
            TaxPack.zip(pack, out) { File(folder, it) }
            val entries = mutableListOf<Pair<String, String>>()
            ZipInputStream(ByteArrayInputStream(out.toByteArray())).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    assertEquals(ZipEntry.STORED, entry.method)
                    entries += entry.name to zip.readBytes().toString(Charsets.UTF_8)
                }
            }
            val names = pack.labels.flatMap { it.lines }.mapNotNull { line -> line.receipt?.let { it to "photo ${line.bill.photo}" } }
            assertEquals(names, entries)
            // The same photo on two bills goes in twice.
            assertEquals(2, entries.count { it.second == "photo a1.JPG" })
        } finally {
            folder.deleteRecursively()
        }
    }

    @Test
    fun fileNamesAndWordsFollowTheRule() {
        assertEquals("xrnwal-tax-2026", TaxPack.fileName(PeriodRules(fyStartMonth = 1).fyLabel(2026)))
        assertEquals("xrnwal-tax-2099-00", TaxPack.fileName(PeriodRules().fyLabel(2099)))
        assertEquals("jpg", TaxPack.extensionOf("x."))
        assertEquals("jpg", TaxPack.extensionOf("noext"))
        assertEquals("jpg", TaxPack.extensionOf("a.toolong"))
        assertEquals("heic", TaxPack.extensionOf("a.b.HEIC"))
        assertEquals("a b c d", TaxPack.fileWords("  a\\b/c\u00a0\u0007 d  "))
        assertEquals("", TaxPack.fileWords(null))
        assertEquals(60, TaxPack.fileWords("x".repeat(80)).length)
        // Half away from zero, either way.
        assertEquals(2L, TaxPack.toBase(1, 1.5))
        assertEquals(-2L, TaxPack.toBase(-1, 1.5))
    }

    @Test
    fun aNewBillsLabelComesFromItsCategoryOrTheParentsWhileTheLabelExists() {
        val s = Snapshot(
            categories = listOf(
                Category(id = 1, type = BillType.EXPENSE, name = "Study", icon = "⭐", taxId = 20),
                Category(id = 2, type = BillType.EXPENSE, name = "Books", icon = "⭐", parentId = 1),
                Category(id = 3, type = BillType.EXPENSE, name = "Courses", icon = "⭐", parentId = 1, taxId = 10),
                Category(id = 4, type = BillType.EXPENSE, name = "Food", icon = "⭐", taxId = 99),
            ),
            taxKinds = listOf(TaxKind(10, "Work"), TaxKind(20, "Study")),
        )
        assertEquals(20L, s.labelFor(1))
        assertEquals(20L, s.labelFor(2))
        assertEquals(10L, s.labelFor(3))
        assertNull(s.labelFor(4))
        assertNull(s.labelFor(null))
    }

    @Test
    fun theFilterFindsBillsByTaxLabel() {
        val found = BillQuery(taxKinds = setOf(20L)).apply(snapshot).map { it.id }.sorted()
        assertEquals(listOf(6L, 14L, 16L, 17L), found)
        assertEquals(snapshot.bills.size, BillQuery().apply(snapshot).size)
    }
}
