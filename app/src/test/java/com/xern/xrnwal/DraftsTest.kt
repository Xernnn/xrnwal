package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AppChoice
import com.xern.xrnwal.data.AppDatabase
import com.xern.xrnwal.data.BACKUP_VERSION
import com.xern.xrnwal.data.Backup
import com.xern.xrnwal.data.BackupReader
import com.xern.xrnwal.data.BankNotice
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Draft
import com.xern.xrnwal.data.DraftState
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.NoticeSettings
import com.xern.xrnwal.data.Recorded
import com.xern.xrnwal.data.Recurring
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Shop
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Tag
import com.xern.xrnwal.data.UnusableBackup
import com.xern.xrnwal.data.Weighed
import com.xern.xrnwal.data.accountNamed
import com.xern.xrnwal.data.accountOfCard
import com.xern.xrnwal.data.after
import com.xern.xrnwal.data.answerTo
import com.xern.xrnwal.data.answered
import com.xern.xrnwal.data.billOf
import com.xern.xrnwal.data.choices
import com.xern.xrnwal.data.closings
import com.xern.xrnwal.data.draftOf
import com.xern.xrnwal.data.expired
import com.xern.xrnwal.data.filled
import com.xern.xrnwal.data.hasRate
import com.xern.xrnwal.data.learned
import com.xern.xrnwal.data.localOffset
import com.xern.xrnwal.data.mended
import com.xern.xrnwal.data.newBillLedger
import com.xern.xrnwal.data.recordsItself
import com.xern.xrnwal.data.reopened
import com.xern.xrnwal.data.takenBack
import com.xern.xrnwal.data.tooOld
import com.xern.xrnwal.data.weigh
import com.xern.xrnwal.domain.NoticeApp
import com.xern.xrnwal.domain.NoticeReader
import com.xern.xrnwal.domain.NoticeReading
import com.xern.xrnwal.domain.RepeatKind
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

private const val COMMBANK = "com.commbank.netbank"
private const val REVOLUT = "com.revolut.revolut"
private const val VCB = "com.VCB"
private const val WALLET = "com.google.android.apps.walletnfcrel"

class DraftsTest {
    private val food = Category(id = 1, type = BillType.EXPENSE, name = "Food", icon = "🍔")
    private val home = Category(id = 2, type = BillType.EXPENSE, name = "Household", icon = "🧻")
    private val pay = Category(id = 3, type = BillType.INCOME, name = "Salary", icon = "💰")
    private val everyday = Account(id = 1, name = "CommBank", currency = "AUD")
    private val revolut = Account(id = 2, name = "Revolut", currency = "AUD")
    private val dong = Account(id = 3, name = "Vietcombank", currency = "VND")
    private val old = Account(id = 4, name = "CommBank Old", archived = true)
    private val work = Tag(id = 4, name = "Work")

    private val noon = LocalDateTime.of(2026, 12, 11, 12, 30).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
    private val minute = 60_000L
    private val hour = 60 * minute
    private val day = 24 * hour

    private val choices = NoticeSettings(
        apps = mapOf(COMMBANK to AppChoice(accountId = 1), REVOLUT to AppChoice(accountId = 2), VCB to AppChoice(accountId = 3), WALLET to AppChoice()),
        cards = mapOf("1234" to 1L, "5678" to null),
    )

    private val wallet = Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "General"), Ledger(id = 2, name = "Trip")),
        accounts = listOf(everyday, revolut, dong, old),
        categories = listOf(food, home, pay),
        tags = listOf(work),
        rates = listOf(CurrencyRate("VND", 0.00006), CurrencyRate("EUR", 1.65), CurrencyRate("USD", 1.5)),
        baseCurrency = "AUD",
    )

    /** A wallet notices are given to one by one, as the phone does, its drafts numbered as the database would. */
    private inner class Phone(var s: Snapshot) {
        fun hear(app: String, title: String, text: String, at: Long = noon, stamp: Long = at): Draft? {
            val notice = BankNotice(app, title, text, at, stamp)
            val read = NoticeReader.read(NoticeApp.of(app), title, text) as NoticeReading.Moved
            return when (val weighed = s.weigh(notice, s.draftOf(notice, read, choices))) {
                Weighed.Seen -> null
                is Weighed.Joined -> weighed.draft.also { d -> s = s.copy(drafts = s.drafts.map { if (it.id == d.id) d else it }) }
                is Weighed.Fresh -> weighed.draft.copy(id = s.drafts.size + 1L).also { s = s.copy(drafts = s.drafts + it) }
            }
        }

        fun commbank(text: String, at: Long = noon) = hear(COMMBANK, "CommBank", text, at)

        fun type(bill: Bill): Bill = bill.copy(id = s.bills.size + 1L).also { s = s.copy(bills = s.bills + it) }

        /** Records [draft] as [bill], learning its shop, as the repository does. */
        fun record(draft: Draft, bill: Bill = s.billOf(draft, 1), tags: List<Long> = draft.tags): Bill {
            val shop = s.learned(draft, bill, tags)
            val saved = type(bill)
            val drafts = s.drafts.map { if (it.id == draft.id) draft.after(saved, saved.id) else it }
            val shops = if (shop == null) s.shops else s.shops.filter { it.id != shop.id } + shop.copy(id = if (shop.id == 0L) s.shops.size + 1L else shop.id)
            s = s.copy(drafts = drafts, shops = shops)
            return saved
        }

        /** As [com.xern.xrnwal.data.Repository.closeAnswered]. */
        fun reconcile() {
            val closed = s.closings().associateBy { it.id }
            s = s.copy(drafts = s.drafts.map { closed[it.id] ?: it })
        }
    }

    private fun bill(cents: Long, at: Long = noon, account: Long? = 1, category: Long? = 1, note: String = "", type: Int = BillType.EXPENSE, currency: String = "AUD") =
        Bill(ledgerId = 1, type = type, categoryId = category, accountId = account, amountCents = cents, currency = currency, note = note, atMillis = at)

    // Reading a notice into a draft

    @Test
    fun aNoticeBecomesADraftOnItsAccount() {
        val draft = Phone(wallet).commbank("\$15 spend at SANDWICH CO SYDNEY AU. So far this month you've spent \$40 on Food.")!!
        assertEquals(DraftState.WAITING, draft.state)
        assertEquals(1500L to "AUD", draft.amountCents to draft.currency)
        assertEquals(everyday.id, draft.accountId)
        assertEquals("Sandwich Co", draft.note)
        assertEquals("SANDWICH CO SYDNEY AU", draft.shop)
        // The bank's own category, as the wallet has one of that name.
        assertEquals(food.id, draft.categoryId)
        assertTrue(wallet.copy(drafts = listOf(draft)).bills.isEmpty())
    }

    @Test
    fun aVietnameseTransferIsWholeDong() {
        val phone = Phone(wallet)
        val draft = phone.hear(VCB, "Thông báo VCB", "Số dư TK VCB 0123456789 -65,000 VND lúc 11-12-2026 11:31:18. Số dư 1,886,900 VND. Ref MBVCB.1.2.Thanh toan PHO BA MUOI")!!
        assertEquals(6_500_000L to "VND", draft.amountCents to draft.currency)
        assertEquals(dong.id, draft.accountId)
        assertEquals("Pho Ba Muoi", draft.note)
        val recorded = phone.record(draft)
        assertEquals(0.00006, recorded.rate, 0.0)
        assertNull(recorded.toAmountCents)
    }

    @Test
    fun abroadTheBillIsWhatTheAccountWasCharged() {
        val phone = Phone(wallet)
        val draft = phone.hear(REVOLUT, "Café Lune", "🛒 Paid €4.20 (A\$7.10) at Café Lune\nBalance: A\$50")!!
        assertEquals(710L to "AUD", draft.amountCents to draft.currency)
        assertEquals(420L to "EUR", draft.foreignCents to draft.foreignCurrency)
        // The other way round, the account's own currency is still the charge.
        val turned = phone.hear(REVOLUT, "Café Nuit", "🛒 Paid A\$7.10 (€4.20) at Café Nuit\nBalance: A\$50")!!
        assertEquals(710L to "AUD", turned.amountCents to turned.currency)
        assertEquals(420L to "EUR", turned.foreignCents to turned.foreignCurrency)
    }

    @Test
    fun aCardSaysWhoseMoneyItWas() {
        val phone = Phone(wallet)
        assertEquals(1L, phone.hear(WALLET, "Corner Coffee", "A\$4.50 with Visa •••• 1234")!!.accountId)
        // A card without an account yet, and a notice without a card.
        assertNull(phone.hear(WALLET, "Corner Books", "A\$9 with Visa •••• 5678")!!.accountId)
        assertNull(phone.hear(WALLET, "Corner Flowers", "A\$7")!!.accountId)
        assertEquals(revolut, wallet.accountOfCard("A\$12.50 with Revolut Debit •••• 9999"))
        assertNull(wallet.accountOfCard("A\$12.50 with Visa •••• 9999"))
    }

    @Test
    fun anAppsAccountIsFoundByItsName() {
        assertEquals(everyday, wallet.accountNamed(NoticeApp.of(COMMBANK)))
        assertEquals(dong, wallet.accountNamed(NoticeApp.of(VCB)))
        assertEquals(dong.copy(name = "VCB lương"), wallet.copy(accounts = listOf(dong.copy(name = "VCB lương"))).accountNamed(NoticeApp.of(VCB)))
        assertNull(wallet.accountNamed(NoticeApp.of("org.westpac.bank")))
        assertNull(wallet.copy(accounts = listOf(Account(id = 9, name = "Google Wallet"))).accountNamed(NoticeApp.of(WALLET)))
    }

    @Test
    fun aCurrencyWithoutARateWaits() {
        val phone = Phone(wallet)
        val draft = phone.hear(REVOLUT, "Tram", "Paid CHF 3.80 at Tram")!!
        assertFalse(phone.s.hasRate(draft))
        assertTrue(phone.s.hasRate(draft.copy(currency = "EUR")))
        assertTrue(phone.s.hasRate(draft.copy(currency = "AUD")))
    }

    // One purchase, one bill: each row of the spec's table, and the other order

    @Test
    fun theSameNoticeAgainIsNothingNew() {
        val phone = Phone(wallet)
        val text = "Paid \$5 at Corner Coffee"
        assertNotNull(phone.commbank(text))
        assertNull("read again from the shade", phone.hear(COMMBANK, "CommBank", text, noon))
        assertNull("posted again by the bank", phone.hear(COMMBANK, "CommBank", text, noon + 3 * hour, stamp = noon))
        assertNull("twice in a minute", phone.hear(COMMBANK, "CommBank", text, noon + 40_000))
        assertEquals(1, phone.s.drafts.size)
        // Still known once it is recorded or turned down.
        phone.record(phone.s.drafts.single())
        assertNull(phone.hear(COMMBANK, "CommBank", text, noon))
    }

    @Test
    fun twoCoffeesAtOnePriceAreTwo() {
        val phone = Phone(wallet)
        phone.commbank("Paid \$5 at Corner Coffee", noon)
        phone.commbank("Paid \$5 at Corner Coffee", noon + 4 * minute)
        assertEquals(2, phone.s.waiting.size)
        // And when the first was recorded before the second was bought.
        val other = Phone(wallet)
        other.record(other.commbank("Paid \$5 at Corner Coffee", noon)!!)
        assertEquals(DraftState.WAITING, other.commbank("Paid \$5 at Corner Coffee", noon + 4 * hour)!!.state)
    }

    private val tap = listOf(WALLET, "Corner Coffee", "A\$4.50 with Visa •••• 1234")
    private val bank = listOf(COMMBANK, "CommBank", "\$4.50 spend at CORNER COFFEE 0412 SYDNEY AU.")
    private fun Phone.hear(notice: List<String>, at: Long) = hear(notice[0], notice[1], notice[2], at)

    @Test
    fun googleWalletAndTheBankTellOfOnePurchase() {
        for ((first, second) in listOf(tap to bank, bank to tap)) {
            val phone = Phone(wallet)
            phone.hear(first, noon)
            val one = phone.hear(second, noon + 2 * minute)!!
            assertEquals(1, phone.s.drafts.size)
            assertEquals("Corner Coffee", one.note)
            assertEquals(everyday.id, one.accountId)
            assertEquals(noon, one.atMillis)
            assertEquals("1234", one.card)
            // Each of them is known again.
            assertNull(phone.hear(first, noon))
            assertNull(phone.hear(second, noon + 2 * minute))
        }
    }

    @Test
    fun theyFindEachOtherOnceTheFirstIsDealtWith() {
        for ((first, second) in listOf(tap to bank, bank to tap)) {
            val phone = Phone(wallet)
            phone.record(phone.hear(first, noon)!!)
            assertEquals(DraftState.RECORDED, phone.hear(second, noon + minute)!!.state)
            assertEquals(1, phone.s.bills.size)

            val not = Phone(wallet)
            val draft = not.hear(first, noon)!!
            not.s = not.s.copy(drafts = listOf(draft.closed(DraftState.TURNED_DOWN)))
            assertEquals(DraftState.TURNED_DOWN, not.hear(second, noon + minute)!!.state)
        }
    }

    @Test
    fun twoTapsAndTwoNoticesAreTwoPurchases() {
        val phone = Phone(wallet)
        phone.hear(tap, noon)
        phone.hear(tap, noon + 3 * minute)
        phone.hear(bank, noon + minute)
        phone.hear(bank, noon + 4 * minute)
        assertEquals(2, phone.s.drafts.size)
        assertTrue(phone.s.drafts.all { it.toldBy(WALLET) && it.toldBy(COMMBANK) })
    }

    @Test
    fun tooFarApartOrOnAnotherAccountTheyAreTwo() {
        val late = Phone(wallet)
        late.hear(tap, noon)
        late.commbank("\$4.50 spend at HARBOUR KIOSK", noon + 11 * minute)
        assertEquals(2, late.s.waiting.size)
        val other = Phone(wallet)
        other.hear(tap, noon)
        other.hear(REVOLUT, "Corner Coffee", "Paid A\$4.50 at Corner Coffee", noon + minute)
        assertEquals(2, other.s.waiting.size)
        // Money in and money out of one amount are never one.
        val back = Phone(wallet)
        back.commbank("Paid \$4.50 at Corner Coffee", noon)
        back.hear(WALLET, "Corner Coffee", "Refund of A\$4.50 with Visa •••• 1234", noon + minute)
        assertEquals(2, back.s.waiting.size)
    }

    @Test
    fun theBankAnHourLaterIsStillThatPurchase() {
        // The phone had no signal at the till. Both name the shop.
        for (recorded in listOf(false, true)) {
            val phone = Phone(wallet)
            val first = phone.hear(tap, noon)!!
            if (recorded) phone.record(first, phone.s.billOf(first, 1, food.id))
            phone.hear(bank, noon + 70 * minute)
            assertEquals(1, phone.s.drafts.size)
            // The afternoon's coffee, told by both again, is the next one.
            phone.hear(tap, noon + 4 * hour)
            phone.hear(bank, noon + 4 * hour + minute)
            assertEquals(2, phone.s.drafts.size)
        }
    }

    @Test
    fun withoutAnAccountTwoShopsAreTwoPurchases() {
        val phone = Phone(wallet)
        phone.hear(WALLET, "Harbour Kiosk", "A\$5.00 with Visa •••• 5678", noon)
        phone.commbank("\$5.00 spend at CORNER COFFEE", noon + 9 * minute)
        assertEquals(2, phone.s.waiting.size)
        // One name that holds the other is one shop.
        val one = Phone(wallet)
        one.hear(WALLET, "Harbour Kiosk", "A\$5.00 with Visa •••• 5678", noon)
        one.commbank("\$5.00 spend at HARBOUR KIOSK WHARF 3", noon + minute)
        assertEquals(1, one.s.waiting.size)
    }

    @Test
    fun abroadTheBanksAmountWins() {
        val euros = listOf(WALLET, "Café Lune", "€4.20 with Visa •••• 1234")
        val dollars = listOf(COMMBANK, "CommBank", "\$7.10 spend at CAFE LUNE PARIS FR.") // 4.20 at 1.65 is 6.93, 2% less
        for ((first, second) in listOf(euros to dollars, dollars to euros)) {
            val phone = Phone(wallet)
            phone.hear(first, noon)
            val one = phone.hear(second, noon + minute)!!
            assertEquals(1, phone.s.drafts.size)
            assertEquals(710L to "AUD", one.amountCents to one.currency)
            assertEquals(420L to "EUR", one.foreignCents to one.foreignCurrency)
            assertEquals("Café Lune", one.note)
        }
        // Not when the amounts are further apart, the card's account isn't known, or it's past three minutes.
        fun apart(a: List<String>, b: List<String>, after: Long): Int = Phone(wallet).apply { hear(a, noon); hear(b, noon + after) }.s.waiting.size
        assertEquals(2, apart(euros, listOf(COMMBANK, "CommBank", "\$7.90 spend at CAFE LUNE."), minute))
        assertEquals(2, apart(listOf(WALLET, "Café Lune", "€4.20 with Visa •••• 5678"), dollars, minute))
        assertEquals(2, apart(euros, dollars, 4 * minute))
        // Revolut names both amounts itself, so there an equal one is enough, card known or not.
        assertEquals(1, apart(listOf(WALLET, "Café Lune", "€4.20 with Visa •••• 5678"), listOf(REVOLUT, "Café Lune", "Paid €4.20 (A\$7.30) at Café Lune"), 9 * minute))
    }

    @Test
    fun aBillTypedFirstIsTheNotices() {
        val phone = Phone(wallet)
        val typed = phone.type(bill(1500, at = noon - 5 * hour, note = "lunch"))
        val draft = phone.commbank("Paid \$15 at Sandwich Co")!!
        assertEquals(DraftState.MATCHED, draft.state)
        assertEquals(listOf(typed.id), draft.bills)
        assertEquals("", draft.text)
        // Listed under Already in by its shop and amount.
        assertEquals("Sandwich Co", draft.note)
        // That bill answers one notice. The next coffee at the price waits.
        assertEquals(DraftState.WAITING, phone.commbank("Paid \$15 at Sandwich Co", noon + hour)!!.state)
    }

    @Test
    fun yesterdaysBillIsNotTodaysPurchase() {
        val yesterday = noon - 24 * hour + 5 * minute
        val phone = Phone(wallet)
        phone.type(bill(1500, at = yesterday, note = "Sandwich Co"))
        assertEquals(DraftState.WAITING, phone.commbank("Paid \$15 at Sandwich Co")!!.state)
        // Nor is one typed tomorrow at noon, but a late dinner is, typed after midnight.
        val later = Phone(wallet)
        later.commbank("Paid \$15 at Sandwich Co")
        later.type(bill(1500, at = noon + 24 * hour)); later.reconcile()
        assertEquals(1, later.s.waiting.size)
        val dinner = Phone(wallet)
        dinner.commbank("Paid \$15 at Sandwich Co", noon + 10 * hour)
        dinner.type(bill(1500, at = noon + 12 * hour)); dinner.reconcile()
        assertEquals(0, dinner.s.waiting.size)
        // Money on its way between two accounts may take the night.
        val transfer = Phone(wallet)
        transfer.type(bill(1500, at = yesterday, category = null, type = BillType.TRANSFER).copy(toAccountId = 2))
        assertEquals(DraftState.MATCHED, transfer.hear(REVOLUT, "Revolut", "You've topped up A\$15")!!.state)
    }

    @Test
    fun ofTwoAtOneAmountTheNearestOrTheNamedIsClosed() {
        fun two() = Phone(wallet).apply {
            commbank("Paid \$5 at Corner Coffee", noon - 4 * hour)
            commbank("Paid \$5 at Harbour Kiosk", noon + 3 * hour)
        }
        val near = two()
        near.type(bill(500, at = noon + 3 * hour + 2 * minute)); near.reconcile()
        assertEquals("Corner Coffee", near.s.waiting.single().note)
        val named = two()
        named.type(bill(500, at = noon + 3 * hour + 2 * minute, note = "corner coffee")); named.reconcile()
        assertEquals("Harbour Kiosk", named.s.waiting.single().note)
        // One bill typed for each, both at the end of the day.
        val both = two()
        both.type(bill(500, at = noon + 8 * hour, note = "coffee")); both.type(bill(500, at = noon + 8 * hour + minute)); both.reconcile()
        assertEquals(0, both.s.waiting.size)
        assertEquals(setOf(listOf(1L), listOf(2L)), both.s.drafts.map { it.bills }.toSet())
    }

    @Test
    fun aBillMadeOfAnUnreadNoticeAnswersTheOtherApp() {
        val phone = Phone(wallet)
        phone.hear(tap, noon)
        // The bank's words weren't understood, and it was recorded from its amount under Not read.
        val typed = phone.type(bill(450, at = noon + minute, note = "Corner Coffee"))
        val unread = Draft(id = 2, state = DraftState.UNREAD, apps = COMMBANK, seen = "", atMillis = noon + minute, amountCents = 450, currency = "AUD", accountId = 1, billIds = "${typed.id}")
        phone.s = phone.s.copy(drafts = phone.s.drafts + unread)
        phone.reconcile()
        assertEquals(0, phone.s.waiting.size)
        // But the bank's next notice at that price is another purchase.
        assertEquals(DraftState.WAITING, phone.commbank("Paid \$4.50 at Corner Coffee", noon + day)!!.state)
    }

    @Test
    fun aBillTypedWhileTheDraftWaitsClosesIt() {
        val phone = Phone(wallet)
        phone.commbank("Paid \$15 at Sandwich Co")
        phone.reconcile()
        assertEquals(1, phone.s.waiting.size)
        val typed = phone.type(bill(1500, at = noon - 5 * minute))
        phone.reconcile()
        assertTrue(phone.s.waiting.isEmpty())
        assertEquals(listOf(typed.id), phone.s.drafts.single().bills)
    }

    @Test
    fun anotherAmountDayAccountOrDirectionIsAnotherPurchase() {
        fun state(typed: Bill) = Phone(wallet).apply { type(typed) }.commbank("Paid \$15 at Sandwich Co")!!.state
        assertEquals(DraftState.WAITING, state(bill(1501)))
        assertEquals(DraftState.WAITING, state(bill(1500, at = noon - 25 * hour)))
        assertEquals(DraftState.WAITING, state(bill(1500, account = 2)))
        assertEquals(DraftState.WAITING, state(bill(1500, type = BillType.INCOME, category = 3)))
        assertEquals(DraftState.WAITING, state(bill(1500, currency = "EUR")))
        // On no account it can be this one.
        assertEquals(DraftState.MATCHED, state(bill(1500, account = null)))
    }

    @Test
    fun aNoticeWithoutAnAccountMatchesABillOnAny() {
        val phone = Phone(wallet)
        phone.type(bill(700, account = 2))
        assertEquals(DraftState.MATCHED, phone.hear(WALLET, "Corner Flowers", "A\$7")!!.state)
    }

    @Test
    fun aBillInTheShopsCurrencyIsTheSamePurchase() {
        val phone = Phone(wallet)
        val typed = bill(420, account = 2, currency = "EUR")
        phone.type(typed.copy(rate = 1.65, toAmountCents = phone.s.fixedAmount(typed)))
        assertEquals(DraftState.MATCHED, phone.hear(REVOLUT, "Café Lune", "Paid €4.20 (A\$7.10) at Café Lune")!!.state)
    }

    @Test
    fun aReceiptTypedAsSeveralBillsIsOnePurchase() {
        val phone = Phone(wallet)
        phone.type(bill(3000, note = "Harbour Grocer", category = 1))
        phone.type(bill(2000, note = "harbour grocer ", category = 2))
        phone.type(bill(500, note = "Harbour Grocer", at = noon - 3 * minute))
        val draft = phone.commbank("Paid \$50 at Harbour Grocer", noon + 2 * minute)!!
        assertEquals(DraftState.MATCHED, draft.state)
        assertEquals(listOf(1L, 2L), draft.bills)
        // Those parts, each with a note of its own, at one minute.
        val noted = Phone(wallet)
        noted.type(bill(3000, note = "fruit"))
        noted.type(bill(2000, note = "soap", category = 2))
        assertEquals(listOf(1L, 2L), noted.commbank("Paid \$50 at Harbour Grocer")!!.bills)
        // And typed while the draft waits, part by part.
        val after = Phone(wallet)
        after.commbank("Paid \$50 at Harbour Grocer")
        after.type(bill(3000)); after.reconcile()
        assertEquals(1, after.s.waiting.size)
        after.type(bill(2000, category = 2)); after.reconcile()
        assertTrue(after.s.waiting.isEmpty())
    }

    private val music = Recurring(
        id = 7, ledgerId = 1, type = BillType.EXPENSE, categoryId = 1, accountId = 1, amountCents = 1299, currency = "AUD", note = "Music",
        startEpochDay = LocalDateTime.of(2026, 10, 13, 0, 0).toLocalDate().toEpochDay(), repeatKind = RepeatKind.MONTHLY.name, repeatValue = 13, times = 0,
        generated = 2,
    )

    @Test
    fun aRecurringRuleRecordsItAlready() {
        // Its bill came two days before the bank's notice.
        val recorded = Phone(wallet.copy(recurring = listOf(music)))
        recorded.type(bill(1299, at = noon - 2 * day, note = "Music").copy(recurringId = 7))
        assertEquals(DraftState.MATCHED, recorded.commbank("Paid \$12.99 at Harbour Music")!!.state)

        // Or is due two days after it, on the 13th.
        val due = Phone(wallet.copy(recurring = listOf(music)))
        val draft = due.commbank("Paid \$12.99 at Harbour Music")!!
        assertEquals(DraftState.MATCHED, draft.state)
        assertEquals(7L, draft.ruleId)
        assertEquals(emptyList<Long>(), draft.bills)
        // That day answers one notice only, also once its bill is there.
        assertEquals(DraftState.WAITING, due.commbank("Paid \$12.99 at Harbour Music", noon + hour)!!.state)
        due.type(bill(1299, at = noon + 2 * day, note = "Music").copy(recurringId = 7))
        due.s = due.s.copy(recurring = listOf(music.copy(generated = 3)))
        due.reconcile()
        assertEquals(1, due.s.waiting.size)

        // Four days off, or another amount, it isn't the rule's.
        assertEquals(DraftState.WAITING, Phone(wallet.copy(recurring = listOf(music))).commbank("Paid \$12.99 at Harbour Music", noon - 2 * day)!!.state)
        assertEquals(DraftState.WAITING, Phone(wallet.copy(recurring = listOf(music))).commbank("Paid \$13.99 at Harbour Music")!!.state)
    }

    @Test
    fun aRuleTakesNoOtherShopsPurchase() {
        val gym = music.copy(amountCents = 2000, note = "Harbour Gym")
        fun state(text: String, at: Long) = Phone(wallet.copy(recurring = listOf(gym))).commbank(text, at)!!.state
        assertEquals(DraftState.WAITING, state("Paid \$20 at Corner Grocer", noon))
        assertEquals(DraftState.MATCHED, state("Paid \$20 at HARBOUR GYM SYDNEY AU", noon))
        // On its own day it may go by another name.
        assertEquals(DraftState.MATCHED, state("Paid \$20 at Strong Pty Ltd", noon + 2 * day))
        // The same of the bill the rule has recorded.
        val recorded = Phone(wallet.copy(recurring = listOf(gym)))
        recorded.type(bill(2000, at = noon - day, note = "Harbour Gym").copy(recurringId = 7))
        assertEquals(DraftState.WAITING, recorded.commbank("Paid \$20 at Corner Grocer")!!.state)
        assertEquals(DraftState.MATCHED, recorded.commbank("Paid \$20 at Harbour Gym")!!.state)
    }

    @Test
    fun aRuleInAnotherCurrencyIsTheSameWithinTheRate() {
        val dollars = music.copy(amountCents = 2000, currency = "USD") // 30.00 at today's rate
        assertEquals(DraftState.MATCHED, Phone(wallet.copy(recurring = listOf(dollars))).commbank("Paid \$30.71 at Paper Music")!!.state)
        assertEquals(DraftState.WAITING, Phone(wallet.copy(recurring = listOf(dollars))).commbank("Paid \$33 at Paper Music")!!.state)
    }

    @Test
    fun aTransferTypedIsBothBanksNotice() {
        val topUp = bill(10_000, account = 1, category = null, type = BillType.TRANSFER).copy(toAccountId = 2)
        val phone = Phone(wallet)
        phone.type(topUp)
        assertEquals(DraftState.MATCHED, phone.hear(REVOLUT, "Revolut", "You've topped up A\$100", noon + minute)!!.state)
        // The bill answered the money arriving. The money leaving is the other side of it, from another bank.
        assertEquals(DraftState.MATCHED, phone.commbank("You paid \$100 to Revolut", noon + 2 * minute)!!.state)
        // Into another currency it is what arrived that counts, and out of it the fee may be in the amount.
        val abroad = Phone(wallet)
        abroad.type(topUp.copy(toAccountId = 3, toAmountCents = 165_000_000, feeCents = 250))
        assertEquals(DraftState.MATCHED, abroad.hear(VCB, "VCB", "Số dư TK VCB 0123456789 +1,650,000 VND lúc 11-12-2026 12:54:11")!!.state)
        assertEquals(DraftState.MATCHED, abroad.commbank("You paid \$102.50 to Harbour Transfers", noon + minute)!!.state)
    }

    // Shops

    @Test
    fun billsAlreadyThereTeachAShopTheFirstTime() {
        val phone = Phone(wallet)
        phone.type(bill(900, at = noon - 9 * day, note = "sandwich co", category = 2))
        val draft = phone.commbank("Paid \$15 at SANDWICH CO 0412 SYDNEY AU")!!
        assertEquals(home.id, draft.categoryId)
    }

    @Test
    fun aShopIsAsItWasRecordedLast() {
        val phone = Phone(wallet)
        val first = phone.commbank("Paid \$15 at SQ *SANDWICH CO")!!
        assertNull(first.categoryId)
        phone.record(first, phone.s.billOf(first, 1).copy(categoryId = food.id, note = "Sandwiches", inBudget = false), listOf(work.id))
        val next = phone.commbank("Paid \$16 at SQ *SANDWICH CO", noon + day)!!
        assertEquals("Sandwiches", next.note)
        assertEquals(food.id, next.categoryId)
        assertEquals(listOf(work.id), next.tags)
        assertFalse(next.inBudget)
        // A note for one day isn't the shop's name.
        phone.record(next, phone.s.billOf(next, 1).copy(note = "with Jane"))
        assertEquals("Sandwiches", phone.commbank("Paid \$17 at SQ *SANDWICH CO", noon + 2 * day)!!.note)
    }

    @Test
    fun aSupermarketsCategoryIsAskedEachTime() {
        val phone = Phone(wallet)
        val first = phone.commbank("Paid \$50 at Harbour Grocer")!!
        phone.record(first, phone.s.billOf(first, 1, food.id))
        val second = phone.commbank("Paid \$20 at Harbour Grocer", noon + day)!!
        assertEquals(food.id, second.categoryId)
        phone.record(second, phone.s.billOf(second, 1, home.id))
        val third = phone.commbank("Paid \$30 at Harbour Grocer", noon + 2 * day)!!
        assertNull(third.categoryId)
        assertEquals(listOf(home.id, food.id), phone.s.choices(third))
        // Five of one kind settle it, and so does choosing one on the Shops page.
        assertEquals(food.id, phone.s.copy(shops = phone.s.shops.map { it.under(food.id) }).filled(third).categoryId)
    }

    @Test
    fun aReceiptRecordedInPartsLeavesTheRest() {
        val phone = Phone(wallet)
        val draft = phone.commbank("Paid \$50 at Harbour Grocer")!!
        phone.record(draft, phone.s.billOf(draft, 1, food.id).copy(amountCents = 3000))
        val rest = phone.s.waiting.single()
        assertEquals(2000L, rest.amountCents)
        assertEquals(5000L, rest.toldCents)
        // Its own first part doesn't answer it, and the bank's second notice still knows it.
        phone.reconcile()
        assertEquals(1, phone.s.waiting.size)
        assertEquals(2000L, phone.hear(WALLET, "Harbour Grocer", "A\$50 with Visa •••• 1234", noon + minute)!!.amountCents)
        val left = phone.s.waiting.single()
        phone.record(left, phone.s.billOf(left, 1, home.id))
        assertTrue(phone.s.waiting.isEmpty())
        assertEquals(listOf(1L, 2L), phone.s.drafts.single().bills)
        assertEquals(5000L, phone.s.bills.sumOf { it.amountCents })
    }

    @Test
    fun aTransfersFeeIsPartOfWhatLeft() {
        val phone = Phone(wallet)
        val draft = phone.commbank("You paid \$50 to Jane Citizen")!!
        phone.record(draft, phone.s.billOf(draft, 1).copy(type = BillType.TRANSFER, categoryId = null, toAccountId = 2, amountCents = 4900, feeCents = 100))
        assertEquals(0, phone.s.waiting.size)
    }

    @Test
    fun aTransferIsLearnedOnBothSides() {
        val phone = Phone(wallet)
        val out = phone.commbank("You paid \$100 to Revolut")!!
        phone.record(out, phone.s.billOf(out, 1).copy(type = BillType.TRANSFER, categoryId = null, toAccountId = 2))
        val next = phone.commbank("You paid \$200 to Revolut", noon + day)!!
        assertEquals(BillType.TRANSFER, next.type)
        val sent = phone.s.billOf(next, 1)
        assertEquals(1L to 2L, sent.accountId to sent.toAccountId)
        assertNull(sent.categoryId)
        // Money coming in from that name is another thing until it is learned too.
        val into = phone.commbank("You received \$50 from Revolut", noon + day)!!
        assertEquals(BillType.INCOME, into.type)
        phone.record(into, phone.s.billOf(into, 1).copy(type = BillType.TRANSFER, categoryId = null, accountId = 2, toAccountId = 1))
        val again = phone.s.billOf(phone.commbank("You received \$60 from Revolut", noon + 3 * day)!!, 1)
        assertEquals(2L to 1L, again.accountId to again.toAccountId)
        // The account gone, it's an expense to be looked at.
        val gone = phone.s.copy(accounts = listOf(everyday))
        assertEquals(BillType.EXPENSE, gone.filled(next).type)
    }

    @Test
    fun threeUnchangedBillsOfferToRecordByItself() {
        val phone = Phone(wallet)
        fun buy(days: Int, change: (Bill) -> Bill = { it }): Shop {
            val draft = phone.commbank("Paid \$5 at Corner Coffee", noon + days * day)!!
            phone.record(draft, change(phone.s.billOf(draft, 1)))
            return phone.s.shops.single()
        }
        // The first has no category to leave unchanged.
        assertEquals(0, buy(0) { it.copy(categoryId = food.id) }.unchanged)
        assertFalse(buy(1).offered)
        assertFalse(buy(2).offered)
        assertTrue(buy(3).offered)
        assertFalse(phone.s.shops.single().copy(declined = true).offered)
        assertFalse(phone.s.shops.single().copy(byItself = true).offered)
        // A change starts the count again.
        assertEquals(0, buy(4) { it.copy(amountCents = 300) }.unchanged)
    }

    @Test
    fun onlyASettledDraftIsRecordedByItself() {
        val shop = Shop(id = 1, key = "cornercoffee", name = "Corner Coffee", type = BillType.EXPENSE, recent = "1", byItself = true)
        val phone = Phone(wallet.copy(shops = listOf(shop)))
        val draft = phone.commbank("Paid \$5 at Corner Coffee")!!
        assertTrue(phone.s.recordsItself(draft))
        assertFalse("off", phone.s.copy(shops = listOf(shop.copy(byItself = false))).recordsItself(draft))
        assertFalse("no category", phone.s.recordsItself(draft.copy(categoryId = null)))
        assertFalse("no account", phone.s.recordsItself(draft.copy(accountId = null)))
        assertFalse("no rate", phone.s.recordsItself(draft.copy(currency = "CHF")))
        assertFalse("in already", phone.s.recordsItself(draft.copy(state = DraftState.MATCHED)))
        // Another app told of this money before, under a name of its own: it may be this very purchase.
        val told = draft.copy(id = 9, apps = WALLET, shop = "CC Holdings", atMillis = noon - 2 * hour)
        assertFalse("told already", phone.s.copy(drafts = phone.s.drafts + told).recordsItself(draft))
        assertTrue("told by both, so another one", phone.s.copy(drafts = phone.s.drafts + told.copy(apps = "$WALLET,$COMMBANK")).recordsItself(draft))
    }

    @Test
    fun undoTakesBackOnlyTheBillItMade() {
        val phone = Phone(wallet)
        val draft = phone.hear(tap, noon)!!.copy(categoryId = 1)
        val made = phone.record(draft)
        val recorded = Recorded(draft, made.id, 1, null, null, made.amountCents, made.atMillis)
        assertEquals(draft, phone.s.takenBack(recorded))
        // The bank told of it meanwhile, and is still known after Undo.
        phone.hear(bank, noon + minute)
        assertEquals("$WALLET,$COMMBANK", phone.s.takenBack(recorded)!!.apps)
        // Its bill was changed since: still its own. Gone by hand: the draft waits again.
        fun with(bills: List<Bill>) = phone.s.copy(bills = bills).takenBack(recorded)
        assertNotNull(with(listOf(made.copy(amountCents = 400))))
        assertNotNull(with(emptyList()))
        // The wallet was replaced by one where another bill has that number.
        assertNull(with(listOf(bill(99_900, at = noon - 3 * day).copy(id = made.id))))
        assertNull(phone.s.copy(drafts = phone.s.drafts.map { it.copy(billIds = "") }).takenBack(recorded))
        assertNull(phone.s.copy(drafts = emptyList()).takenBack(recorded))
    }

    @Test
    fun aRestoreWithoutItsBillHasTheDraftWaitAgain() {
        val phone = Phone(wallet)
        val draft = phone.commbank("Paid \$50 at Harbour Grocer")!!
        phone.record(draft, phone.s.billOf(draft, 1, food.id).copy(amountCents = 3000))
        phone.record(phone.s.waiting.single().copy(categoryId = 2))
        val closed = phone.s.drafts.single()
        assertEquals(DraftState.RECORDED, closed.state)
        val before = phone.s.bills.associateBy { it.id }
        assertEquals(closed, phone.s.reopened(closed, before))
        val again = phone.s.copy(bills = emptyList()).reopened(closed, before)
        assertEquals(DraftState.WAITING to 5000L, again.state to again.amountCents)
        assertEquals(emptyList<Long>(), again.bills)
        // With one of its two bills there it stays dealt with, and another bill under its number isn't its own.
        assertEquals(DraftState.RECORDED, phone.s.copy(bills = phone.s.bills.take(1)).reopened(closed, before).state)
        val others = phone.s.bills.map { it.copy(amountCents = 1, atMillis = noon - 9 * day) }
        assertEquals(DraftState.WAITING, phone.s.copy(bills = others).reopened(closed, before).state)
        // A bill deleted by hand before isn't the restore's doing.
        assertEquals(closed, phone.s.copy(bills = emptyList()).reopened(closed, emptyMap()))
        val not = closed.copy(state = DraftState.TURNED_DOWN)
        assertEquals(not, phone.s.copy(bills = emptyList()).reopened(not, before))
    }

    // Keeping them

    @Test
    fun aDraftGoesIntoTheLedgerANewBillWould() {
        // Recorded from Home: the ledger picked there; from its notification, the default ledger.
        assertEquals(2L, wallet.newBillLedger(2))
        assertEquals(1L, wallet.newBillLedger(null))
        assertEquals(1L, wallet.newBillLedger(99))
        // The default ledger is the first by sort, whatever Home showed before.
        val tripFirst = wallet.copy(ledgers = wallet.ledgers.map { if (it.id == 2L) it.copy(sort = -1) else it })
        assertEquals(2L, tripFirst.newBillLedger(null))
    }

    @Test
    fun dealtWithDraftsForgetWhatTheySaid() {
        val draft = Phone(wallet).commbank("Paid \$5 at Corner Coffee")!!
        for (state in listOf(DraftState.RECORDED, DraftState.TURNED_DOWN)) {
            val closed = draft.closed(state, listOf(3))
            assertEquals("", closed.text + closed.note + closed.shop)
            assertEquals(listOf(3L), closed.bills)
        }
        assertFalse("Corner" in draft.seen)
    }

    @Test
    fun eachKindIsKeptItsTime() {
        fun gone(state: Int, days: Long) = expired(listOf(Draft(state = state, apps = COMMBANK, seen = "", atMillis = noon, amountCents = 1, currency = "AUD")), noon + days * day + 1).isNotEmpty()
        assertFalse(gone(DraftState.WAITING, 400))
        assertFalse(gone(DraftState.RECORDED, 6)); assertTrue(gone(DraftState.RECORDED, 7))
        assertFalse(gone(DraftState.TURNED_DOWN, 6)); assertTrue(gone(DraftState.TURNED_DOWN, 7))
        assertFalse(gone(DraftState.MATCHED, 29)); assertTrue(gone(DraftState.MATCHED, 30))
        assertFalse(gone(DraftState.UNREAD, 29)); assertTrue(gone(DraftState.UNREAD, 30))
    }

    /** One left in the shade after "Not a bill" was a new bill again a week later, at the app's next update. */
    @Test
    fun aNoticeIsForgottenNoSoonerThanItIsTooOldToTake() {
        val notice = BankNotice(COMMBANK, "CommBank", "Paid \$5 at Corner Coffee", noon, noon)
        val turnedDown = Draft(state = DraftState.TURNED_DOWN, apps = COMMBANK, seen = notice.mark, atMillis = noon, amountCents = 500, currency = "AUD")
        for (hours in 0L..30 * 24) {
            val now = noon + hours * 3_600_000
            val known = expired(listOf(turnedDown), now).isEmpty()
            assertTrue("$hours", known || tooOld(notice, now))
            assertEquals("$hours", hours > 7 * 24, tooOld(notice, now))
        }
    }

    @Test
    fun aRestoreLeavesADraftWithoutWhatIsGone() {
        val draft = Phone(wallet).commbank("Paid \$5 at Corner Coffee")!!.copy(categoryId = 1, tagIds = "4")
        assertEquals(draft, wallet.mended(draft))
        val bare = Snapshot(ledgers = wallet.ledgers).mended(draft)
        assertEquals(draft.copy(accountId = null, categoryId = null, tagIds = ""), bare)
        val transfer = draft.copy(type = BillType.TRANSFER, otherAccountId = 2, categoryId = null)
        assertEquals(transfer, wallet.mended(transfer))
        assertEquals(BillType.EXPENSE, wallet.copy(accounts = listOf(everyday)).mended(transfer).type)
        // So does deleting one while it waits.
        assertNull(wallet.copy(categories = listOf(home), drafts = listOf(draft)).mended().waiting.single().categoryId)
    }

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private fun backup(shops: List<Shop>) = Backup(
        settings = json.encodeToString(Settings()),
        ledgers = listOf(Ledger(id = 1, name = "General")),
        accounts = emptyList(), categories = emptyList(), tags = emptyList(), bills = emptyList(), billTags = emptyList(),
        budgets = emptyList(), recurring = emptyList(), plans = emptyList(), deposits = emptyList(), checklists = emptyList(),
        checklistItems = emptyList(), reminders = emptyList(), rates = emptyList(), shops = shops,
    )

    @Test
    fun shopsGoWithTheCopyAndDraftsNever() {
        val none = json.encodeToString(backup(emptyList()))
        assertFalse("shops" in none)
        assertFalse("raft" in none)
        val shop = Shop(id = 1, key = "cornercoffee", name = "Corner Coffee", type = BillType.EXPENSE, recent = "1,2", tagIds = "4", unchanged = 2)
        val text = json.encodeToString(backup(listOf(shop)))
        assertEquals(listOf(shop), BackupReader.read(text).shops)
        // Shops raised no version: 4 came with the tables of docs/next.md's "New data", 5 with archived ledgers.
        assertEquals(5, BACKUP_VERSION)
        val refusal = runCatching { BackupReader.read(json.encodeToString(backup(listOf(shop.copy(type = 7))))) }.exceptionOrNull()
        assertTrue(refusal is UnusableBackup)
    }

    @Test
    fun theUpgradeMakesTheTablesAsTheSchemaHasThem() {
        // Room checks the tables against the schema after an upgrade and stops the app on a mismatch.
        val schema = Json.parseToJsonElement(File("schemas/com.xern.xrnwal.data.AppDatabase/8.json").readText())
        val entities = schema.jsonObject["database"]!!.jsonObject["entities"]!!.jsonArray.map { it.jsonObject }
        val wanted = listOf("Shop", "Draft").flatMap { name ->
            val table = entities.single { it["tableName"]!!.jsonPrimitive.content == name }
            (listOf(table) + table["indices"]!!.jsonArray.map { it.jsonObject })
                .map { it["createSql"]!!.jsonPrimitive.content.replace("\${TABLE_NAME}", name) }
        }
        assertEquals(wanted, AppDatabase.CREATE_DRAFTS)
        assertEquals(7, AppDatabase.ADD_DRAFTS.startVersion)
        assertEquals(8, AppDatabase.ADD_DRAFTS.endVersion)
    }

    @Test
    fun aDraftIsDatedWhereItWasBought() {
        val draft = Draft(apps = COMMBANK, seen = "", atMillis = noon, amountCents = 1, currency = "AUD")
        assertEquals(localOffset(noon), draft.offsetSeconds)
        assertEquals(Snapshot().billOf(draft, 1).date, draft.date)
        val elsewhere = draft.copy(atMillis = 0, offsetSeconds = -3600)
        assertEquals(-1L, elsewhere.date.toEpochDay())
    }

    /** On a locked phone the lock screen's buttons recorded a bill, or took one back, for whoever held it. */
    @Test
    fun aButtonThatChangesTheWalletAsksToUnlockThePhone() {
        val source = File("src/main/java/com/xern/xrnwal/work/DraftNotes.kt").readText()
        val buttons = Regex("""addAction\((.*)""").findAll(source).map { it.groupValues[1] }.toList()
        val changing = buttons.filter { "broadcast(" in it || "undo(" in it }
        assertEquals("a category, and Undo", 2, changing.size)
        assertTrue(changing.toString(), changing.all { it.startsWith("unlockedAction(") })
        assertTrue(Regex("""fun unlockedAction\((?s:.*?)setAuthenticationRequired\(true\)""").containsMatchIn(source))
    }
}
