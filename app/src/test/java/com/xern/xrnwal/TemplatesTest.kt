package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AppDatabase
import com.xern.xrnwal.data.BACKUP_VERSION
import com.xern.xrnwal.data.Backup
import com.xern.xrnwal.data.BackupReader
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillTemplate
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Tag
import com.xern.xrnwal.data.UnusableBackup
import com.xern.xrnwal.data.fill
import com.xern.xrnwal.data.named
import com.xern.xrnwal.data.templateIcon
import com.xern.xrnwal.data.templateLabel
import com.xern.xrnwal.work.TemplateShortcuts
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class TemplatesTest {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private val food = Category(id = 1, type = BillType.EXPENSE, name = "Food", icon = "🍔")
    private val pay = Category(id = 2, type = BillType.INCOME, name = "Salary", icon = "💰")
    private val card = Account(id = 1, name = "Card", currency = "AUD")
    private val dong = Account(id = 2, name = "Dong wallet", currency = "VND")
    private val old = Account(id = 3, name = "Old card", archived = true)
    private val work = Tag(id = 4, name = "Work")
    private val snapshot = Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "General"), Ledger(id = 2, name = "Trip")),
        accounts = listOf(card, dong, old),
        categories = listOf(food, pay),
        tags = listOf(work),
    )

    private val coffee = Bill(
        id = 9, ledgerId = 1, type = BillType.EXPENSE, categoryId = food.id, accountId = card.id, amountCents = 550,
        currency = "AUD", note = " Coffee ", photo = "/photos/receipt.jpg", atMillis = 1_700_000_000_000, inBudget = false,
        recurringId = 3,
    )

    @Test
    fun aTemplateKeepsWhatThePageHoldsButTheDateThePhotoAndTheLedger() {
        val template = BillTemplate.of(coffee, listOf(work.id, work.id), sort = 2)
        assertEquals(
            BillTemplate(
                type = BillType.EXPENSE, categoryId = food.id, accountId = card.id, amountCents = 550, currency = "AUD",
                note = "Coffee", inBudget = false, tagIds = "4", sort = 2,
            ),
            template,
        )
        // A transfer keeps its receiving account and fee, and has no category; an expense neither.
        val transfer = coffee.copy(type = BillType.TRANSFER, toAccountId = dong.id, feeCents = 120)
        val kept = BillTemplate.of(transfer, emptyList(), sort = 0)
        assertEquals(dong.id, kept.toAccountId)
        assertEquals(120L, kept.feeCents)
        assertNull(kept.categoryId)
        assertNull(BillTemplate.of(coffee.copy(toAccountId = dong.id, feeCents = 120), emptyList(), 0).toAccountId)
        assertEquals(0L, BillTemplate.of(coffee.copy(feeCents = 120), emptyList(), 0).feeCents)
    }

    @Test
    fun aTemplateFillsThePageWithWhatTheWalletStillHas() {
        val template = BillTemplate.of(coffee, listOf(work.id, 77), sort = 0)
        val filled = snapshot.fill(template)
        assertEquals(BillType.EXPENSE, filled.type)
        assertEquals(food.id, filled.categoryId)
        assertEquals(card.id, filled.accountId)
        assertEquals("5.5", filled.amount)
        assertEquals("AUD", filled.currency)
        assertEquals("Coffee", filled.note)
        assertFalse(filled.inBudget)
        // A tag deleted since is left out.
        assertEquals(listOf(work.id), filled.tagIds)

        // A category deleted, or of the other type, and an account archived or deleted are left to the page.
        val gone = snapshot.fill(template.copy(categoryId = pay.id, accountId = old.id))
        assertNull(gone.categoryId)
        assertNull(gone.accountId)
        assertNull(snapshot.fill(template.copy(categoryId = 99, accountId = 99)).accountId)
        // A transfer's receiving account is checked the same way.
        val transfer = BillTemplate(type = BillType.TRANSFER, accountId = card.id, toAccountId = dong.id, amountCents = 100_000, currency = "AUD", feeCents = 50)
        assertEquals(dong.id, snapshot.fill(transfer).toAccountId)
        assertEquals(50L, snapshot.fill(transfer).feeCents)
        assertNull(snapshot.fill(transfer.copy(toAccountId = old.id)).toAccountId)
        // Whole dong amounts come back as typed.
        assertEquals("1700000", snapshot.fill(transfer.copy(amountCents = 170_000_000, currency = "VND")).amount)
    }

    @Test
    fun aTemplateIsNamedByItsNoteElseItsCategoryElseItsAccounts() {
        val template = BillTemplate.of(coffee, emptyList(), 0)
        assertEquals("Coffee", snapshot.templateLabel(template))
        assertEquals("Food", snapshot.templateLabel(template.copy(note = "")))
        val transfer = BillTemplate(type = BillType.TRANSFER, accountId = card.id, toAccountId = dong.id, amountCents = 1, currency = "AUD")
        assertEquals("Card » Dong wallet", snapshot.templateLabel(transfer))
        assertEquals("🍔", snapshot.templateIcon(template))
        assertEquals("🪙", snapshot.templateIcon(transfer))
        assertEquals("⭐", snapshot.templateIcon(template.copy(categoryId = 99)))
    }

    @Test
    fun aNameAndIconGivenToATemplateComeFirst() {
        val template = BillTemplate.of(coffee, emptyList(), 0).copy(id = 7)
        val named = snapshot.named(template, " Morning cup ", "☕", 0)
        assertEquals("Morning cup", snapshot.templateLabel(named))
        assertEquals("☕", snapshot.templateIcon(named))
        // With no amount, the page it fills asks for one.
        assertEquals("0", snapshot.fill(named).amount)
        // What it shows anyway isn't kept as its name, nor is an empty one, so it follows its note and category.
        assertEquals(template, snapshot.named(named, "Coffee", "🍔", 550))
        assertEquals(template, snapshot.named(named, "  ", "🍔", 550))
        // The same bill under another name is still the same template.
        assertTrue(named.copy(amountCents = 550).sameAs(template))
    }

    @Test
    fun theSameBillSavedTwiceIsOneTemplate() {
        val template = BillTemplate.of(coffee, emptyList(), 0)
        assertTrue(template.copy(id = 5, sort = 3).sameAs(template))
        assertFalse(template.copy(amountCents = 600).sameAs(template))
        assertFalse(template.copy(note = "Tea").sameAs(template))
    }

    private fun backup(templates: List<BillTemplate>) = Backup(
        settings = json.encodeToString(Settings()),
        ledgers = listOf(Ledger(id = 1, name = "General")),
        accounts = emptyList(), categories = emptyList(), tags = emptyList(), bills = emptyList(), billTags = emptyList(),
        budgets = emptyList(), recurring = emptyList(), plans = emptyList(), deposits = emptyList(), checklists = emptyList(),
        checklistItems = emptyList(), reminders = emptyList(), rates = emptyList(), templates = templates,
    )

    @Test
    fun templatesGoWithTheCopyAndAWalletWithoutThemWritesTheCopyItDidBefore() {
        // Without templates the copy has no key for them: an update alone changes no hash and sends nothing.
        val none = json.encodeToString(backup(emptyList()))
        assertFalse("templates" in none)
        assertTrue("\"adjustments\":[],\"billParts\":[]" in none)

        val template = BillTemplate.of(coffee, listOf(work.id), 0).copy(id = 1)
        val text = json.encodeToString(backup(listOf(template)))
        assertTrue("\"templates\":[" in text)
        assertEquals(listOf(template), BackupReader.read(text).templates)
        // Templates raised no version (4 came with docs/next.md's "New data", 5 with archived ledgers):
        // older apps read past a key they lack, as this one does.
        assertEquals(5, BACKUP_VERSION)
        val unknown = text.replace("\"templates\":", "\"somethingNewer\":")
        assertEquals(emptyList<BillTemplate>(), BackupReader.read(unknown).templates)
        // A copy edited by hand with a type past the page's tabs is refused, as other values out of range are.
        val broken = json.encodeToString(backup(listOf(template.copy(type = 7))))
        val refusal = runCatching { BackupReader.read(broken) }.exceptionOrNull()
        assertTrue(refusal is UnusableBackup)
        assertEquals("a template is of the type 7, which this app doesn't have", refusal?.message)
    }

    @Test
    fun theUpgradeMakesTheTemplatesTableAsTheSchemaHasIt() {
        // Room checks the table against the schema after an upgrade and stops the app on a mismatch.
        val schema = Json.parseToJsonElement(File("schemas/com.xern.xrnwal.data.AppDatabase/7.json").readText())
        val entities = schema.jsonObject["database"]!!.jsonObject["entities"]!!.jsonArray.map { it.jsonObject }
        val table = entities.single { it["tableName"]!!.jsonPrimitive.content == "BillTemplate" }
        assertEquals(table["createSql"]!!.jsonPrimitive.content.replace("\${TABLE_NAME}", "BillTemplate"), AppDatabase.CREATE_TEMPLATES)
        val run = mutableListOf<String>()
        val db = java.lang.reflect.Proxy.newProxyInstance(
            javaClass.classLoader,
            arrayOf(androidx.sqlite.db.SupportSQLiteDatabase::class.java),
        ) { _, method, args ->
            if (method.name == "execSQL") run += args[0] as String
            null
        } as androidx.sqlite.db.SupportSQLiteDatabase
        AppDatabase.ADD_TEMPLATES.migrate(db)
        assertEquals(listOf(AppDatabase.CREATE_TEMPLATES), run)
        assertEquals(6, AppDatabase.ADD_TEMPLATES.startVersion)
        assertEquals(7, AppDatabase.ADD_TEMPLATES.endVersion)
    }

    @Test
    fun theIconsMenuOffersTheFirstTemplatesOfTheRowAndNoneBehindALock() {
        val row = listOf(5L to 2, 3L to 0, 9L to 1, 1L to 3, 2L to 4).map { (id, sort) -> BillTemplate(id = id, type = BillType.EXPENSE, amountCents = 100, currency = "AUD", sort = sort) }
        assertEquals(listOf(3L, 9L, 5L, 1L), TemplateShortcuts.chosen(row, locked = false).map { it.id })
        assertEquals(listOf(3L, 9L), TemplateShortcuts.chosen(row, locked = false, room = 2).map { it.id })
        // A launcher allowing more still gets the four; one reporting nothing gets none.
        assertEquals(4, TemplateShortcuts.chosen(row, locked = false, room = 15).size)
        assertEquals(emptyList<BillTemplate>(), TemplateShortcuts.chosen(row, locked = false, room = 0))
        assertEquals(emptyList<BillTemplate>(), TemplateShortcuts.chosen(row, locked = true))
    }
}
