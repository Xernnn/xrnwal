package com.xern.xrnwal

import android.app.Notification
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AppChoice
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Draft
import com.xern.xrnwal.data.DraftState
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.NoticeSettings
import com.xern.xrnwal.data.Recorded
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Shop
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.work.DraftButton
import com.xern.xrnwal.work.DraftNote
import com.xern.xrnwal.work.NoticeListener
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

private const val BANK = "com.commbank.netbank"
private const val POSTED = 1_765_400_000_000L

/** What the listener takes of the phone's notifications, and what its own says. */
class NoticeListenerTest {
    private val on = NoticeSettings(apps = mapOf(BANK to AppChoice(accountId = 1), "com.VCB" to AppChoice(on = false)))

    private fun notice(app: String = BANK, flags: Int = 0, stamp: Long = POSTED, words: () -> Pair<String, String> = { "CommBank" to "Paid \$5 at Corner Coffee" }) =
        NoticeListener.noticeOf(on, app, flags, POSTED, stamp, words)

    @Test
    fun anotherAppsTextIsNeverRead() {
        val unread = { fail("read the text of an app that isn't switched on"); "" to "" }
        for (app in listOf("com.zing.zalo", "org.telegram.messenger", "com.VCB", "com.android.shell", "")) assertNull(app, notice(app, words = unread))
        assertNull(NoticeListener.noticeOf(NoticeSettings(), BANK, 0, POSTED, POSTED, unread))
    }

    @Test
    fun whatStaysUpOrSumsUpIsNoPurchase() {
        val unread = { fail("read it"); "" to "" }
        assertNull(notice(flags = Notification.FLAG_ONGOING_EVENT, words = unread))
        assertNull(notice(flags = Notification.FLAG_FOREGROUND_SERVICE, words = unread))
        assertNull(notice(flags = Notification.FLAG_GROUP_SUMMARY or Notification.FLAG_AUTO_CANCEL, words = unread))
        assertEquals("Paid \$5 at Corner Coffee", notice(flags = Notification.FLAG_AUTO_CANCEL)?.text)
        assertNull(notice { " " to "" })
    }

    @Test
    fun aNoticeHasItsOwnTimeWhereThatMakesSense() {
        assertEquals(POSTED - 90_000, notice(stamp = POSTED - 90_000)?.atMillis)
        // Left out, next week's, or from another year.
        for (stamp in listOf(0L, POSTED + 7 * 86_400_000L, POSTED - 400 * 86_400_000L)) assertEquals(POSTED, notice(stamp = stamp)?.atMillis)
    }

    @Test
    fun onlyADebugBuildTakesTheShellsWord() {
        assertEquals(BANK, NoticeListener.appOf("com.android.shell", BANK, debug = true))
        assertEquals("com.android.shell", NoticeListener.appOf("com.android.shell", BANK, debug = false))
        assertEquals("com.zing.zalo", NoticeListener.appOf("com.zing.zalo", BANK, debug = true))
    }

    private val wallet = Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "General")),
        accounts = listOf(Account(id = 1, name = "Everyday "), Account(id = 2, name = "Revolut")),
        categories = listOf(
            Category(id = 1, type = BillType.EXPENSE, name = "Food", icon = "🍔"),
            Category(id = 2, type = BillType.EXPENSE, name = "Household", icon = "🧻"),
            Category(id = 3, type = BillType.EXPENSE, name = "Pets", icon = "🐾"),
        ),
        rates = listOf(CurrencyRate("EUR", 2.0)),
    )
    private val lunch = Draft(id = 5, apps = BANK, seen = "", atMillis = POSTED, amountCents = 1500, currency = "AUD", accountId = 1, categoryId = 1, note = "Sandwich Co", shop = "SANDWICH CO")

    private fun note(vararg drafts: Draft, shops: List<Shop> = emptyList(), settings: Settings = Settings(), notices: NoticeSettings = on) =
        DraftNote.of(wallet.copy(drafts = drafts.toList(), shops = shops), settings, notices)

    @Test
    fun oneBillHasItsCategoryAsTheButton() {
        val note = note(lunch)!!
        assertEquals("Sandwich Co  \$15", note.title)
        assertEquals("Food  Everyday", note.text)
        assertEquals(listOf(DraftButton("Food", 1)), note.buttons)
        assertEquals(5L, note.draftId)
    }

    @Test
    fun aSupermarketsTwoNewestCategoriesAreButtons() {
        val shop = Shop(id = 1, key = "sandwichco", name = "Sandwich Co", type = BillType.EXPENSE, recent = "2,1,2,3")
        assertEquals(listOf("Household", "Food"), note(lunch.copy(categoryId = null), shops = listOf(shop))!!.buttons.map { it.label })
        // Nothing to go by: Edit only.
        assertEquals(emptyList<DraftButton>(), note(lunch.copy(categoryId = null))!!.buttons)
        // As with a currency that has no rate yet.
        assertEquals(emptyList<DraftButton>(), note(lunch.copy(currency = "CHF"))!!.buttons)
    }

    @Test
    fun aTransferNamesBothAccounts() {
        val note = note(lunch.copy(type = BillType.TRANSFER, categoryId = null, otherAccountId = 2))!!
        assertEquals("Everyday → Revolut", note.text)
        assertEquals(listOf(DraftButton("Transfer", null)), note.buttons)
        assertEquals("Revolut → Everyday", note(lunch.copy(type = BillType.TRANSFER, categoryId = null, otherAccountId = 2, out = false))!!.text)
    }

    @Test
    fun severalAreCountedWithTheirTotal() {
        val note = note(
            lunch, lunch.copy(id = 6, amountCents = 350, currency = "EUR"), lunch.copy(id = 7, currency = "CHF"),
            lunch.copy(id = 8, out = false, type = BillType.INCOME, amountCents = 2000), lunch.copy(id = 9, state = DraftState.MATCHED),
        )!!
        assertEquals("4 to confirm  \$22  +\$20", note.title)
        assertEquals(4, note.lines.size)
        assertEquals(0L, note.draftId)
        assertTrue(note.buttons.isEmpty())
        assertEquals(8L, note.upTo)
    }

    @Test
    fun withALockOnlyTheCountShows() {
        val locked = Settings(pinHash = "x")
        for (note in listOf(note(lunch, settings = locked)!!, note(lunch, lunch.copy(id = 6), settings = locked)!!)) {
            assertTrue(note.title in listOf("1 to confirm", "2 to confirm"))
            assertEquals("", note.text)
            assertTrue(note.lines.isEmpty() && note.buttons.isEmpty() && note.draftId == 0L)
        }
    }

    @Test
    fun whatWasClearedStaysAway() {
        assertNull(note(lunch, notices = on.copy(clearedId = 5)))
        // The next one is shown by itself, with its button.
        assertEquals(6L, note(lunch, lunch.copy(id = 6), notices = on.copy(clearedId = 5))!!.draftId)
        assertNull(note(lunch, notices = on.copy(notify = NoticeSettings.NOTIFY_OFF)))
        assertNull(note())
    }

    @Test
    fun undoComesBackWhole() {
        val shop = Shop(id = 1, key = "sandwichco", name = "Sandwich Co", type = BillType.EXPENSE, recent = "1")
        val recorded = Recorded(lunch.copy(text = "Paid \$15 at \"Sandwich Co\"\n…"), billId = 41, categoryId = 1, shopBefore = null, shopAfter = shop, cents = 1500, atMillis = 5, taught = 2)
        assertEquals(recorded, Json.decodeFromString<Recorded>(Json.encodeToString(recorded)))
    }

    @Test
    fun theAccountPickedForANewCardIsItsFromThenOn() {
        val tap = lunch.copy(apps = "com.google.android.apps.walletnfcrel", card = "1234", accountId = null)
        val asked = on.copy(cards = mapOf("1234" to null))
        assertEquals(2L, asked.learned(tap, 2).accountFor("com.google.android.apps.walletnfcrel", "1234"))
        assertEquals(asked, asked.learned(tap, null))
        // Undo has it forgotten, unless another account was chosen since.
        assertEquals(asked, asked.learned(tap, 2).forgot(tap, 2))
        assertEquals(1L, asked.copy(cards = mapOf("1234" to 1L)).forgot(tap, 2).cards["1234"])
        // The bank telling of the same tap says whose card it was, without a bill.
        val both = tap.copy(apps = "com.google.android.apps.walletnfcrel,$BANK", accountId = 1)
        val knows = asked.copy(apps = mapOf(BANK to AppChoice(accountId = 1)))
        assertEquals(1L, knows.joined(both).cards["1234"])
        assertEquals(knows, knows.joined(both.copy(accountId = 2)))
        assertEquals(knows, knows.joined(tap))
        assertEquals(knows, knows.joined(both.copy(card = "")))
        val chosen = knows.copy(cards = mapOf("1234" to 2L))
        assertEquals(chosen, chosen.joined(both))
        // One on an account that is gone takes the next.
        assertEquals(2L, asked.copy(cards = mapOf("1234" to 1L)).learned(tap, 2) { it == 1L }.cards["1234"])
        assertEquals("a card that has one keeps it", asked.copy(cards = mapOf("1234" to 1L)), asked.copy(cards = mapOf("1234" to 1L)).learned(tap, 2))
        // Google Wallet itself has no account, and a bank's is asked once.
        assertEquals(on, on.learned(tap.copy(card = ""), 2))
        val bank = NoticeSettings(apps = mapOf(BANK to AppChoice()))
        assertEquals(1L, bank.learned(lunch.copy(accountId = null), 1).apps[BANK]?.accountId)
        assertFalse(bank.learned(lunch, 2).apps[BANK]?.accountId == 2L)
    }
}
