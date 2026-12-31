package com.xern.xrnwal

import com.xern.xrnwal.domain.MoneyWay
import com.xern.xrnwal.domain.NoticeAmount
import com.xern.xrnwal.domain.NoticeApp
import com.xern.xrnwal.domain.NoticeReader
import com.xern.xrnwal.domain.NoticeReading
import com.xern.xrnwal.domain.ShopName
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * [NoticeReader] on the wording each bank was seen to use, with made-up shops, people and amounts.
 * A notice that lands under Not read on the phone belongs here, as its Copy wording gives it.
 */
class NoticesTest {
    private val commbank = NoticeApp.of("com.commbank.netbank")
    private val westpac = NoticeApp.of("org.westpac.bank")
    private val wallet = NoticeApp.of("com.google.android.apps.walletnfcrel")
    private val revolut = NoticeApp.of("com.revolut.revolut")
    private val vietcombank = NoticeApp.of("com.VCB")
    private val wise = NoticeApp.of("com.transferwise.android")

    private fun moved(app: NoticeApp, title: String, text: String): NoticeReading.Moved {
        val reading = NoticeReader.read(app, title, text)
        assertTrue("\"$title\" / \"$text\" read as $reading", reading is NoticeReading.Moved)
        return reading as NoticeReading.Moved
    }

    /** "OUT 15.00 $ Sandwich Co", for a table of notices. */
    private fun short(app: NoticeApp, title: String, text: String): String = when (val r = NoticeReader.read(app, title, text)) {
        NoticeReading.Nothing -> "nothing"
        is NoticeReading.Unread -> "unread"
        is NoticeReading.Moved -> listOfNotNull(r.way.name, show(r.amount), r.foreign?.let { "(${show(it)})" }, r.shop).joinToString(" ")
    }

    private fun show(amount: NoticeAmount) = "${amount.cents} ${amount.code ?: amount.mark}"

    // Each bank's wording

    @Test
    fun commBanksOwnExampleIsThePurchaseAndNotTheMonth() {
        val r = moved(commbank, "CommBank", "\$15 spend at Sandwich Co. So far this month you've spent \$40 on Food.")
        assertEquals(MoneyWay.OUT, r.way)
        assertEquals(NoticeAmount(1500, null, "$"), r.amount)
        assertEquals("Sandwich Co", r.shop)
        assertEquals("Food", r.category)
    }

    @Test
    fun googleWalletHasTheShopAsItsTitle() {
        val r = moved(wallet, "Corner Coffee", "A\$4.50 with Visa •••• 1234")
        assertEquals(NoticeAmount(450, "AUD"), r.amount)
        assertEquals("Corner Coffee", r.shop)
        assertEquals("1234", r.card)
        assertEquals("OUT 450 AUD Corner Coffee", short(wallet, "Corner Coffee", "A\$4.50"))
    }

    @Test
    fun revolutsPurchases() {
        assertEquals("OUT 137 EUR Harbour Grocer", short(revolut, "Harbour Grocer", "🛒 Paid €1.37 at Harbour Grocer\nBalance: €185.03"))
        assertEquals("OUT 137 EUR Harbour Grocer", short(revolut, "Harbour Grocer", "🛒 Paid €1.37 at Harbour Grocer Balance: €185.03"))
        assertEquals("OUT 5674 PLN Harbour Grocer", short(revolut, "Harbour Grocer", "🛒 You spent PLN56.74\nBalance: PLN2,012.75"))
        assertEquals("OUT 12300 SEK Harbour Grocer", short(revolut, "Harbour Grocer", "😉 Paid SEK 123.00 at Harbour Grocer\n😉 Spent today: SEK 100.00"))
        assertEquals("OUT 15000 EUR Harbour Fuel", short(revolut, "Harbour Fuel", "🚎️️ You spent 150 €\nAvailable credit: 1.288,73 €"))
        assertEquals("OUT 9900 kr Corner Coffee", short(revolut, "Corner Coffee", "🍽️ Paid 99 kr at Corner Coffee\nSEK Balance: 7 737,42 kr"))
        // A joint account, a child's card, and a balance whose shop is named like one.
        assertEquals("OUT 9857 EUR Harbour Grocer", short(revolut, "Joint · Harbour Grocer", "Alex B spent €98.57\nEUR balance: €2,952.60"))
        assertEquals("OUT 2599 EUR Harbour Grocer", short(revolut, "Joint · Harbour Grocer", "€25.99 spent EUR balance: €2,974.01"))
        assertEquals("OUT 265 EUR Harbour Grocer", short(revolut, "Alex 💳", "Spent €2.65 at Harbour Grocer Balance: €17.82"))
        assertEquals("OUT 12000 AUD New Balance", short(revolut, "New Balance", "🛍 Paid A\$120 at New Balance\nBalance: A\$45.10"))
    }

    @Test
    fun abroadWhatTheAccountWasChargedIsTheAmount() {
        val r = moved(revolut, "Café Lune", "🛒 Paid €4.20 (A\$7.10) at Café Lune\n💸 Spent today: A\$7.10")
        assertEquals(NoticeAmount(710, "AUD"), r.amount)
        assertEquals(NoticeAmount(420, "EUR"), r.foreign)
        assertEquals("Café Lune", r.shop)
        assertEquals("OUT 883 EUR (1000 USD) Paper Cloud", short(revolut, "Paper Cloud", "⚒️ Paid US\$10 (€8.83) at Paper Cloud\n⚠️ EUR Balance: €1.08"))
        assertEquals(
            "OUT 1553 EUR (4530 GEL) Corner Coffee",
            short(wise, "Card payment", "45.30 GEL spent at Corner Coffee. That used 15.53 EUR. Want to split this bill? Tap to get started."),
        )
        // An amount in brackets in a unit this app doesn't have is left out.
        assertEquals("OUT 4956 PLN Corner Pizza", short(revolut, "Corner Pizza", "🍽️ Paid 49,56 PLN (13,62755 USDT) at Corner Pizza\nUSDT Balance: 0,95818 USDT"))
        assertEquals("OUT 4956 PLN Corner Pizza", short(revolut, "Corner Pizza", "🍽️ Paid 49,56 PLN (13,62755 USDT) at Corner Pizza USDT Balance: 0,95818 USDT"))
    }

    @Test
    fun revolutsTransfersAndRefunds() {
        assertEquals("OUT 12131 EUR Jane Citizen", short(revolut, "Transfer sent ✅", "You sent €121.31 to Jane Citizen. It will arrive in seconds"))
        assertEquals("OUT 2720 EUR Jane Citizen", short(revolut, "Revolut", "⚡️ Your €27.20 transfer to Jane Citizen has been sent. It will arrive in seconds."))
        assertEquals("IN 900 EUR Jane C", short(revolut, "Jane C", "Sent you €9. Tap to say thank you 💰"))
        assertEquals("IN 400 SEK Jane Citizen", short(revolut, "Revolut", "😉 Jane Citizen has sent you SEK4.00"))
        assertEquals("IN 20000 EUR Jane Citizen", short(revolut, "You've been sent money ✅", "You've received €200 from Jane Citizen. Tap to view"))
        assertEquals("IN 30000 EUR Jane Citizen", short(revolut, "Money received · Joint ✅", "You've received 300 € from Jane Citizen to your Joint account"))
        assertEquals("IN 7920 EUR Harbour Cars", short(revolut, "Refund arrived  🎉", "You've received a payment refund of €79.20 from Harbour Cars"))
        assertEquals("IN 13063 EUR Harbour Pay S.a.r.l. Et Cie", short(revolut, "Revolut", "You've just received €130.63 from Harbour Pay S.a.r.l. Et Cie 💸"))
        assertEquals("OUT 800 MYR JANE CITIZEN", short(wise, "That was fast", "Your transfer of 8 MYR is now in JANE CITIZEN's account."))
        assertEquals("IN 19836 PLN Harbour Bank S.A", short(revolut, "Transfer refund 💸", "Your transfer of 198.36 PLN to Harbour Bank S.A. has been refunded to your account"))
    }

    @Test
    fun whatRevolutSaysBeforeOrAfterAPurchaseIsNotAnother() {
        assertEquals("nothing", short(revolut, "Payment reminder ⏰", "Your 37.99 PLN payment to Harbour Music is due tomorrow. Tap for more"))
        assertEquals("nothing", short(revolut, "Verify a payment", "You're making an online card payment of £190 to HARBOUR CARS. Tap to verify"))
        assertEquals("unread", short(revolut, "Harbour Fuel", "🚎️️ Payment updated from 1 € to 4 €\nEUR balance: 1 010,85 €"))
        assertEquals("unread", short(revolut, "Card payment reverted 🚫", "Your payment of \$6.64 at Harbour Cars was reverted. Please contact the merchant before trying again"))
        assertEquals("unread", short(revolut, "34,53 € temporary hold ⛽", "Any unused balance will be returned to you once the transaction is settled. Tap for more"))
        assertEquals("unread", short(revolut, "Order executed ✅", "You bought 1,118 ABCD for a total of 66,83 US\$"))
    }

    @Test
    fun vietcombanksBalanceChanges() {
        val out = moved(
            vietcombank, "Thông báo VCB",
            "Số dư TK VCB 0123456789 -65,000 VND lúc 22-02-2026 11:31:18. Số dư 1,886,900 VND. " +
                "Ref MBVCB.1234567890.ALEX NGUYEN chuyen tien.CT tu 0123456789 ALEX NGUYEN toi 9876543210 TRAN THI BONG",
        )
        assertEquals(MoneyWay.OUT, out.way)
        assertEquals(NoticeAmount(6_500_000, "VND"), out.amount)
        assertEquals("TRAN THI BONG", out.shop)

        val into = moved(
            vietcombank, "Thông báo VCB",
            "Số dư TK VCB 0123456789 +1,500,000 VND lúc 10-12-2026 16:59:15. Số dư 2,136,052 VND. " +
                "Ref MBVCB.1234567890.012345.TRAN THI BONG chuyen tien.CT tu 9876543210 TRAN THI BONG toi 0123456789",
        )
        assertEquals(MoneyWay.IN, into.way)
        assertEquals(NoticeAmount(150_000_000, "VND"), into.amount)
        assertEquals("TRAN THI BONG", into.shop)
    }

    @Test
    fun vietcombankWithoutAccentsOrSpacesOrAName() {
        // As the text message has it, cut short by the bank.
        assertEquals("OUT 30300000 VND", short(vietcombank, "Vietcombank", "SD TK 0123456789 -303,000VND luc 05-03-2026 20:24:35. SD 301,211,180VND. Ref MBVCB.5439093730.070752.ALEX NGUYEN transfer.CT tu 0123456789 ALE..."))
        assertEquals("OUT 5500000 VND PHO BA MUOI", short(vietcombank, "Biến động số dư", "SD TK 0123456789 -55.000VND luc 07-12-2026 12:15:00. SD 12.450.000 VND. Ref MBVCB.88912. Thanh toan PHO BA MUOI"))
        assertEquals("OUT 86443900 VND", short(vietcombank, "VCB", "SD TK 0123456789 -864439VND luc 20-08-2026 19:39:54. SD 49124531VND. Ref MBVCB.1234567890.085523. Alex chuyen tien.CT tu 0123456..."))
        assertEquals("IN 1100000 VND", short(vietcombank, "VCB", "Số dư TK VCB 0123456789 + 11,000 VND lúc 03-11-2026 12:54:11. Số dư 599,511 VND."))
        assertEquals("OUT 2000000 VND", short(vietcombank, "VCB", "Số dư TK VCB 0123456789 -20.000đ lúc 03-11-2026 12:54:11. Số dư 599.511đ."))
    }

    @Test
    fun vietcombanksOwnNumbersAreNotTheName() {
        assertEquals(
            "IN 5823200 VND ZaloPay hoan tien VietQR",
            short(vietcombank, "Thông báo VCB", "Số dư TK VCB 0123456789 +58,232 VND lúc 13-02-2026 11:45:07. Số dư 416,259 VND. Ref 6044ABC1iJ9C4B1R.ZP260440257883 260213001785313 260202000075003 ZaloPay hoan tien VietQR.20260213.114507.212356786"),
        )
        assertEquals("OUT 5000000 VND", short(vietcombank, "VCB", "SD TK 0123456789 -50,000VND luc 07-12-2026 12:15:00. SD 1,000,000VND. Ref 6044ABC1iJ9C4B1R"))
    }

    @Test
    fun vietcombanksCardPurchases() {
        val r = moved(
            vietcombank, "Thông báo VCB",
            "Thẻ VCB MasterCard 222233...9672 sử dụng tại Harbour Music AMSTERDAM NLD số tiền 260,000 VND lúc 01-02-2026 02:44:24. " +
                "Số dư TK trích nợ tạm tính 0123456789: 17,704,287VND",
        )
        assertEquals(NoticeAmount(26_000_000, "VND"), r.amount)
        assertEquals("Harbour Music AMSTERDAM NLD", r.shop)
        assertEquals("9672", r.card)
        assertEquals("Harbour Music", ShopName.tidy(r.shop!!))
        assertEquals(
            "OUT 18000000 VND CORNER BAKERY VN HA NOI VN",
            short(vietcombank, "VCB", "The VCB Visa 411111...814 su dung tai CORNER BAKERY VN HA NOI VN so tien 180,000 VND luc 05-04-2026 10:15:12"),
        )
        assertEquals("nothing", short(vietcombank, "VCB", "Your OTP is 273415, valid in 1 minutes. Transaction details: Topup, amount 500,000 VND on Mobile of VCB Digibank"))
        assertEquals("nothing", short(vietcombank, "VCB", "Ma OTP xac thuc GD la 389235, hieu luc 1 phut. Chi tiet GD: Chuyen khoan nhanh qua so TK, so tien 864,439 VND"))
    }

    /** Westpac publishes none of its wording, so these are the ways a bank here would say it. */
    @Test
    fun likelyWordingOfABankThatPublishesNone() {
        assertEquals("OUT 1250 \$ Corner Coffee", short(westpac, "Purchase alert", "You've made a purchase of \$12.50 at Corner Coffee with card ending 1234."))
        assertEquals("OUT 5000 \$ Harbour Grocer", short(westpac, "Westpac", "\$50.00 was withdrawn from your account ending 1234 at Harbour Grocer on 12 Dec."))
        assertEquals("OUT 1250 \$ CORNER COFFEE SYDNEY AU", short(westpac, "Transaction alert", "Debit of \$12.50 from account xx1234 to CORNER COFFEE SYDNEY AU"))
        assertEquals("IN 200000 \$ HARBOUR PAYROLL", short(westpac, "Deposit", "A deposit of \$2,000.00 was made into your account from HARBOUR PAYROLL"))
        assertEquals("IN 3000 \$ Jane", short(westpac, "Payment received", "\$30.00 from Jane"))
        assertEquals("OUT 2250 \$ St. Alma Cafe", short(commbank, "CommBank", "You paid \$22.50 at St. Alma Cafe. Not you? Call us"))
        assertEquals("OUT 2250 \$ J. Smith Butcher", short(commbank, "CommBank", "You paid \$22.50 at J. Smith Butcher. Your balance is \$120"))
        assertEquals("OUT 2000 \$ Jane Citizen", short(commbank, "CommBank", "You paid \$20 to Jane Citizen at 5:30pm"))
        assertEquals("OUT 2000 \$ Harbour Grocer", short(commbank, "CommBank", "\$20 has been paid at Harbour Grocer"))
        assertEquals("OUT 2000 \$ Harbour Grocer", short(commbank, "Purchase approved", "\$20 at Harbour Grocer"))
        assertEquals("IN 2000 \$ Jane Citizen", short(commbank, "Incoming transfer", "\$20 from Jane Citizen received on your account"))
    }

    // The rules

    @Test
    fun withoutMoneyNothingIsKept() {
        assertEquals("nothing", short(commbank, "CommBank", "You have a new message"))
        assertEquals("nothing", short(commbank, "Statement ready", "Your October statement is ready to view"))
        assertEquals("nothing", short(commbank, "", ""))
        assertEquals("nothing", short(commbank, "CommBank", "Your card ending 1234 was added to a new phone"))
        assertEquals("nothing", short(commbank, "CommBank", "Refund of \$0.00"))
    }

    @Test
    fun aCodeIsDroppedEvenWithAnAmountBesideIt() {
        for (text in listOf(
            "Your code is 123456 to pay \$50.00 at Amazon",
            "Use code 1234 to approve \$50.00 to Harbour Cars. Don't share it.",
            "123456 is your NetCode for a payment of \$50.00 to Jane",
            "Approve this payment of \$50.00 at Harbour Cars?",
            "Your one-time passcode for \$50 paid to Harbour Cars is 1234",
        )) assertEquals(text, "nothing", short(commbank, "CommBank", text))
    }

    @Test
    fun askingWhetherItWasYouIsNoSecret() {
        for (text in listOf(
            "You spent \$25.00 at Harbour Grocer. Not you? Verify this in the app",
            "You spent \$25.00 at Harbour Grocer. If this wasn't you, confirm it in the app",
            "You spent \$25.00 at Harbour Grocer. Don't recognise it? Approve or block your card in the app",
        )) assertEquals(text, "OUT 2500 \$ Harbour Grocer", short(commbank, "CommBank", text))
        for (text in listOf(
            "Verify your payment of \$25.00 at Harbour Grocer. Not you? Call us",
            "\$25.00 at Harbour Grocer. Not you? Don't share your code 123456",
            "You're paying \$25.00 at Harbour Grocer. Not you? Ignore 482913",
        )) assertEquals(text, "nothing", short(commbank, "CommBank", text.replace("Ignore", "Verify with")))
    }

    @Test
    fun wordsInAShopsNameMeanNothing() {
        assertEquals("OUT 500 \$ Code Black Coffee", short(commbank, "CommBank", "Paid \$5 at Code Black Coffee"))
        assertEquals("OUT 500 AUD Code Black Coffee", short(wallet, "Code Black Coffee", "A\$5 with Visa •••• 1234"))
        assertEquals("OUT 500 \$ Refund Cafe", short(commbank, "CommBank", "Paid \$5 at Refund Cafe"))
        assertEquals("OUT 500 \$ The Win Deli", short(commbank, "CommBank", "Paid \$5 at The Win Deli"))
        assertEquals("OUT 500 \$ Transfer Station Bar", short(commbank, "CommBank", "Paid \$5 at Transfer Station Bar"))
        assertEquals("OUT 500 AUD Transfer Station Bar", short(wallet, "Transfer Station Bar", "A\$5 with Visa •••• 1234"))
    }

    @Test
    fun moneyToYourAccountCameIn() {
        assertEquals("IN 50000 \$", short(commbank, "CommBank", "\$500 has been transferred to your account"))
        assertEquals("IN 50000 \$", short(commbank, "CommBank", "Jane transferred \$500 to your account"))
        assertEquals("IN 50000 \$ Jane Citizen", short(commbank, "CommBank", "Payment of \$500 to your account from Jane Citizen"))
        assertEquals("IN 200000 \$ HARBOUR PAYROLL", short(commbank, "CommBank", "\$2,000 was paid to your account by HARBOUR PAYROLL"))
        assertEquals("IN 200000 \$ HARBOUR PAYROLL", short(commbank, "CommBank", "\$2,000 paid into your Smart Access account from HARBOUR PAYROLL"))
        assertEquals("IN 2000 \$", short(commbank, "CommBank", "Jane paid \$20 to you"))
        assertEquals("IN 5000 \$ Jane", short(commbank, "CommBank", "Account 1234 - \$50.00 deposit received from Jane"))
        // What the owner sends to another account of theirs left this one, and so did what was charged to it.
        assertEquals("OUT 5000 \$", short(commbank, "CommBank", "You've transferred \$50 to your Savings account"))
        assertEquals("OUT 5000 \$", short(commbank, "CommBank", "Your transfer of \$50 to your Savings account is complete"))
        assertEquals("OUT 5000 \$ Harbour Grocer", short(commbank, "CommBank", "Paid \$50 at Harbour Grocer with the card linked to your Everyday account"))
        assertEquals("OUT 5000 \$ Harbour Grocer", short(commbank, "CommBank", "A purchase of \$50 at Harbour Grocer was charged to your account"))
        assertEquals("OUT 5000000 VND", short(vietcombank, "VCB", "TK 0123456789 - 50,000 VND"))
    }

    @Test
    fun declinedIsNoBill() {
        for (text in listOf(
            "Your payment of \$50.00 at Harbour Cars was declined",
            "Your card was declined. \$50.00 at Harbour Cars",
            "Payment of \$50.00 to Jane was unsuccessful",
            "Payment of \$50.00 to Jane failed. Try again",
            "We couldn't process your payment of \$50.00 to Jane",
            "Giao dich 50,000 VND tai HARBOUR CARS khong thanh cong",
        )) assertEquals(text, "nothing", short(commbank, "CommBank", text))
    }

    @Test
    fun offersLimitsAndWhatIsDueAreNoBills() {
        for (text in listOf(
            "Spend \$50 at Harbour Grocer and get \$10 back",
            "Get \$20 when you spend \$50 at Harbour Grocer",
            "Earn 2,000 points when you've spent \$100",
            "Your balance is \$120.50",
            "Balance below \$30. Top up to keep paying",
            "Your card limit is now \$2,000",
            "Your minimum payment of \$25 is due on 12 Dec",
            "A payment of \$25 to Harbour Music is scheduled for tomorrow",
            "Jane requested \$25 from you",
            "You've spent \$340 this week. See where it went",
            "You spent \$1,234.50 last month",
            "Premium for only \$7.99 a month",
        )) assertEquals(text, "nothing", short(commbank, "CommBank", text))
    }

    /** A month's or a year's total, a budget's state: each was drafted as one more bill of that amount. */
    @Test
    fun whatAMonthOrAYearCameToIsNoBill() {
        for ((title, text) in listOf(
            "CommBank" to "You spent \$2,310 in December",
            "CommBank" to "In December you spent \$2,310",
            "CommBank" to "You've spent \$400 on Food in December",
            "CommBank" to "You spent \$2,310 in total",
            "CommBank" to "Your December spending summary: you spent \$2,310.40",
            "CommBank" to "You've spent \$400 of your \$500 Food budget",
            "CommBank" to "You've spent 80% of your \$500 budget",
            "CommBank" to "You spent \$50 more than usual on Food",
            "CommBank" to "Total spent yesterday: \$54.20",
            "CommBank" to "Your monthly spend was \$2,310. See where it went",
            "Your 2026 in review" to "You spent \$12,345 across 214 purchases",
            "Spending summary" to "You spent \$340 between 1 Dec and 7 Dec",
            "Your monthly report" to "You spent \$1,240 and received \$3,000",
        )) assertEquals("$title / $text", "nothing", short(commbank, title, text))
        assertEquals("nothing", short(vietcombank, "VCB", "Tổng chi tiêu tháng 12/2026 của bạn là 5.000.000 VND"))
        // Beside a purchase, or in a shop's name, the same words take nothing away.
        assertEquals("OUT 2500 \$ Harbour Grocer", short(commbank, "CommBank", "You spent \$25 at Harbour Grocer. You spent \$2,310 in December"))
        assertEquals("OUT 2500 \$ Harbour Grocer", short(commbank, "CommBank", "You spent \$25 on Food at Harbour Grocer. You've spent 80% of your \$500 budget"))
        assertEquals("OUT 2500 \$ December Cafe", short(commbank, "CommBank", "You spent \$25 at December Cafe"))
        assertEquals("OUT 2500 \$ Budget Pet", short(commbank, "Budget Pet", "You spent \$25 at Budget Pet Products"))
        assertEquals("OUT 2500 AUD Monthly Report Books", short(wallet, "Monthly Report Books", "A\$25 with Visa •••• 1234"))
    }

    @Test
    fun whatIsStillToBePaidIsNoBill() {
        for (text in listOf(
            "Payment due: \$250",
            "Payment of \$120.50 due 12 Jan",
            "Amount due \$500. Minimum payment \$25",
            "Your minimum payment is \$25, due 12 Jan",
            "You'll be charged \$9.99 on 12 Jan",
            "Your payment of \$50 to Harbour Music goes out tomorrow",
            "You have a payment of \$50 to Harbour Music coming up",
            "Direct debit of \$50 to Harbour Gym tomorrow",
            "Your payment of \$20.00 to Harbour Books will be processed soon",
            "You've set up a payment of \$50 to Jane",
            "Your payment limit was changed to \$2,000",
            "Split your \$40 payment at Corner Pizza with friends",
        )) assertEquals(text, "nothing", short(commbank, "CommBank", text))
        assertEquals("OUT 5000 \$ Harbour Gym", short(commbank, "CommBank", "Direct debit of \$50 to Harbour Gym"))
        assertEquals("OUT 2500 \$", short(commbank, "CommBank", "Your minimum payment was made: \$25"))
    }

    /** One set up beforehand is a bill once it has gone out: the word "scheduled" had it dropped without a trace. */
    @Test
    fun aScheduledPaymentThatWasMadeIsABill() {
        assertEquals("OUT 5000 \$ Jane", short(commbank, "CommBank", "Your scheduled payment of \$50 to Jane was made"))
        assertEquals("OUT 5000 \$ Harbour Music", short(commbank, "CommBank", "Your scheduled payment of \$50 to Harbour Music is complete"))
        assertEquals("nothing", short(commbank, "CommBank", "A payment of \$50 to Harbour Music is scheduled for tomorrow"))
        assertEquals("nothing", short(commbank, "CommBank", "Your scheduled payment of \$50 to Jane will be made tomorrow"))
    }

    @Test
    fun theSameWordsAfterAPurchaseLeaveItOne() {
        assertEquals("OUT 450 \$ Corner Coffee", short(commbank, "CommBank", "Paid \$4.50 at Corner Coffee. Your balance is \$120"))
        assertEquals("OUT 450 \$ Corner Coffee", short(commbank, "CommBank", "Paid \$4.50 at Corner Coffee, available balance \$120"))
        assertEquals("OUT 450 \$ Corner Coffee", short(commbank, "CommBank", "Paid \$4.50 at Corner Coffee. Earn points on your next one"))
        assertEquals("OUT 450 \$ Corner Coffee", short(commbank, "CommBank", "Paid \$4.50 at Corner Coffee. Your next payment is due on 12 Dec"))
        assertEquals("OUT 450 \$ Corner Coffee", short(commbank, "CommBank", "Paid \$4.50 at Corner Coffee. If you couldn't recognise it, call us"))
    }

    @Test
    fun moneyWithoutAMeaningIsShownAndNotLost() {
        val reading = NoticeReader.read(commbank, "CommBank", "Harbour Grocer \$12.50 A\$3")
        assertEquals(NoticeReading.Unread(listOf(NoticeAmount(1250, null, "$"), NoticeAmount(300, "AUD"))), reading)
        // A balance beside it doesn't make it one.
        assertEquals("unread", short(commbank, "CommBank", "HARBOUR GROCER 1234 SYDNEY \$12.50. Available balance: \$100.00"))
        assertEquals("nothing", short(commbank, "CommBank", "Account 1234. Available balance: \$100.00. So far this month: \$40"))
        // Another language: the words aren't known, the amount is.
        assertEquals("unread", short(revolut, "Harbour Grocer", "🛍 Wydano 133,90 zł\nSaldo PLN: 175,34 zł"))
    }

    // Amounts

    private fun amounts(text: String) = NoticeReader.amounts(text).joinToString { show(it) }

    @Test
    fun aNumberIsReadByItsOwnMarks() {
        assertEquals("123456 \$", amounts("\$1,234.56"))
        assertEquals("123456 EUR", amounts("1.234,56 €"))
        assertEquals("773742 kr", amounts("7 737,42 kr"))
        assertEquals("773742 kr", amounts("7 737,42 kr"))
        assertEquals("123400 \$", amounts("\$1,234"))
        assertEquals("123400 EUR", amounts("€1.234"))
        assertEquals("1250 AUD", amounts("AUD 12.5"))
        assertEquals("123456700 VND", amounts("1.234.567đ"))
        assertEquals("5000000 VND", amounts("50.000 đồng"))
        assertEquals("5000000 VND", amounts("50,000 VNĐ"))
        assertEquals("123450 JPY", amounts("JPY 1,234.50"))
        assertEquals("351 BHD", amounts("BHD 3.505"))
        assertEquals("123451 KWD", amounts("1,234.505 KWD"))
        assertEquals("", amounts("13,62755 USDT"))
        assertEquals("", amounts("\$123456789012345678901234567890"))
    }

    @Test
    fun theCurrencyIsTheCodeOrMarkBesideIt() {
        assertEquals("1250 AUD", amounts("A\$12.50"))
        assertEquals("1250 USD", amounts("US\$12.50"))
        assertEquals("1250 NZD", amounts("\$12.50 NZD"))
        assertEquals("1250 AUD", amounts("AUD \$12.50"))
        assertEquals("1250 GBP", amounts("12.50 GBP"))
        assertEquals("1200 PLN, 500 EUR", amounts("12 zł, €5"))
        // A card number, a time, a date, a points total.
        assertEquals("", amounts("Card 1234 at 12:30 on 10-12-2026, 2,000 points, 5% off"))
    }

    @Test
    fun aCardATimeOrADateBeforeAMarkIsNoAmount() {
        assertEquals("OUT 1250 \$ Harbour Grocer", short(commbank, "CommBank", "Card ending 1234 \$12.50 spent at Harbour Grocer"))
        assertEquals("OUT 450 AUD Corner Coffee", short(wallet, "Corner Coffee", "Visa •••• 1234 A\$4.50"))
        assertEquals("OUT 450 \$ Corner Coffee", short(wallet, "Corner Coffee", "Visa •••• 1234 \$4.50"))
        assertEquals("1250 \$", amounts("10:32 \$12.50 spent at Harbour Grocer"))
        assertEquals("1250 \$", amounts("Purchase 11/12 \$12.50 at Harbour Grocer"))
        assertEquals("1250 AUD", amounts("Card 1234 AUD 12.50 spent"))
        assertEquals("500 AUD", amounts("Visa xx1234 AUD 5 spent"))
        assertEquals("5000000 VND", amounts("The 1234 VND 50,000 tai HARBOUR GROCER"))
        // But a mark after its number stays that number's, whatever follows.
        assertEquals("5000000 VND, 495000000 VND", amounts("TK 0123 50,000 VND 4,950,000 VND"))
        assertEquals("5000000 VND", amounts("-50.000 VND 11.12.2026 12:10"))
        assertEquals("1250 EUR, 10000 EUR", amounts("12,50 € 100,00 €"))
        assertEquals("1250 EUR, 10000 EUR", amounts("12,50 €, 100,00 €"))
    }

    @Test
    fun aMarkSeveralCurrenciesShareIsTheAccounts() {
        val dollars = NoticeAmount(1250, null, "$")
        assertEquals("NZD", dollars.codeFor("NZD", "AUD"))
        assertEquals("AUD", dollars.codeFor("EUR", "AUD"))
        assertEquals("AUD", dollars.codeFor(null, "AUD"))
        assertEquals("USD", dollars.codeFor("EUR", "EUR"))
        assertEquals("CNY", NoticeAmount(1250, null, "¥").codeFor("CNY", "AUD"))
        assertEquals("JPY", NoticeAmount(1250, null, "¥").codeFor("AUD", "AUD"))
        assertEquals("EUR", NoticeAmount(1250, "EUR").codeFor("AUD", "AUD"))
    }

    // Text from outside

    @Test
    fun hostileTextIsCutAndRead() {
        val long = "Paid \$5 at " + "A".repeat(5_000)
        assertEquals(ShopName.MAX_LENGTH, moved(commbank, "CommBank", long).shop!!.length)
        val marks = moved(commbank, "CommBank", "Paid \$5 at Cor\u0000ner‮ Coffee​")
        assertEquals("Corner Coffee", marks.shop)
        // Nothing here may take long, whatever a bank, or someone paying you, writes.
        val started = System.nanoTime()
        for (text in listOf("\$1 ".repeat(3_000), "1 111 ".repeat(3_000), "balance ".repeat(3_000), "at to from ".repeat(3_000), "a".repeat(20_000), "toi 1234567 a ".repeat(2_000), "x has ".repeat(3_000) + "sent you \$5")) {
            NoticeReader.read(vietcombank, text, "Ref $text")
        }
        assertTrue((System.nanoTime() - started) / 1_000_000 < 3_000)
    }

    @Test
    fun copiedWordingGivesNoPurchaseAway() {
        assertEquals("\$00.00 taken by SHOP, ref 0000", NoticeReader.wording("\$12.50 taken by Corner Coffee, ref 8841", "corner coffee"))
        assertEquals("\$00.00 taken", NoticeReader.wording("\$12.50 taken", ""))
        // Google Wallet's spelling of the shop, in the bank's words.
        assertEquals("\$0.00 at SHOP, SHOP", NoticeReader.wording("\$7.10 at CAFE LUNE, Cafe Lune", "Café Lune"))
    }

    // Shops' names

    @Test
    fun aTerminalsNameIsMadeReadable() {
        assertEquals("Sandwich Co", ShopName.tidy("SQ *SANDWICH CO 0412 SYDNEY AU"))
        assertEquals("Corner Coffee", ShopName.tidy("  CORNER   COFFEE  "))
        assertEquals("Cafe Sydney", ShopName.tidy("CAFE SYDNEY"))
        assertEquals("Cafe Sydney", ShopName.tidy("CAFE SYDNEY SYDNEY AU"))
        assertEquals("Corner Bakery", ShopName.tidy("CORNER BAKERY VN HA NOI VN"))
        assertEquals("KFC", ShopName.tidy("KFC 2041"))
        assertEquals("Sport 2000", ShopName.tidy("Sport 2000"))
        assertEquals("IKEA", ShopName.tidy("IKEA"))
        assertEquals("JB Hi-Fi", ShopName.tidy("JB HI-FI"))
        assertEquals("7-Eleven", ShopName.tidy("7-ELEVEN 2041"))
        assertEquals("eBay", ShopName.tidy("eBay"))
        assertEquals("Domino's", ShopName.tidy("DOMINO'S"))
        assertEquals("Phở Ba Mươi", ShopName.tidy("PHỞ BA MƯƠI"))
        assertEquals("0412", ShopName.tidy("0412"))
        assertEquals("AU", ShopName.tidy("AU"))
    }

    @Test
    fun oneShopHoweverItIsWritten() {
        assertEquals(ShopName.key("Harbour Grocer"), ShopName.key("SQ *HARBOUR GROCER 0412 SYDNEY AU"))
        assertEquals(ShopName.key("Phở Ba Mươi"), ShopName.key("PHO BA MUOI"))
        assertEquals("", ShopName.key(" - "))
    }

    @Test
    fun theNameThatReadsBetterWins() {
        assertEquals("Harbour Grocer", ShopName.cleaner("HARBOUR GROCER 0412", "Harbour Grocer"))
        assertEquals("Harbour Grocer", ShopName.cleaner("Harbour Grocer", "HARBOUR GROCER"))
        assertEquals("Harbour Grocer", ShopName.cleaner("Harbour Grocer", "The Harbour Grocer"))
        assertEquals("HARBOUR", ShopName.cleaner(null, "HARBOUR"))
        assertNull(ShopName.cleaner("", null))
    }
}
