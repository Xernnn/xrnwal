package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.BalanceAdjustment
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.NetPoint
import com.xern.xrnwal.data.SavingsDeposit
import com.xern.xrnwal.data.SavingsPlan
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.netWorth
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.ui.scaleSpan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

/** Net assets month by month on Accounts, from opening balances, corrections and bills. */
class NetWorthTest {
    private val zone = ZoneId.systemDefault()
    private val today = LocalDate.of(2026, 12, 10)
    private var nextId = 1L

    private fun millis(date: LocalDate, hour: Int = 12) = date.atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()

    private fun bill(date: LocalDate, cents: Long, account: Long, type: Int = BillType.EXPENSE, to: Long? = null, fee: Long = 0) = Bill(
        id = nextId++, ledgerId = 1, type = type, accountId = account, toAccountId = to, amountCents = cents, currency = "AUD",
        feeCents = fee, atMillis = millis(date),
    )

    private val everyday = Account(id = 1, name = "Everyday", openingCents = 100_000)
    private val saver = Account(id = 2, name = "Saver", openingCents = 500_000)
    private val card = Account(id = 3, name = "Card", kind = AccountKind.CREDIT)
    private val old = Account(id = 4, name = "Old", openingCents = 99_900, archived = true)
    private val dong = Account(id = 5, name = "Dong wallet", currency = "VND", openingCents = 100_000_000)

    private val s = Snapshot(
        accounts = listOf(everyday, saver, card, old, dong),
        rates = listOf(CurrencyRate("VND", 0.00006)),
        bills = listOf(
            bill(LocalDate.of(2026, 10, 5), 10_000, everyday.id),
            bill(LocalDate.of(2026, 11, 2), 50_000, everyday.id, type = BillType.INCOME),
            bill(LocalDate.of(2026, 11, 3), 20_000, everyday.id, type = BillType.TRANSFER, to = saver.id, fee = 100),
            bill(LocalDate.of(2026, 12, 1), 5_000, card.id),
            // Next month's rent, entered already.
            bill(LocalDate.of(2027, 1, 1), 150_000, everyday.id),
        ),
    )

    @Test
    fun eachMonthEndsWithWhatTheBalancesReadThenAndTheLastIsNow() {
        val points = s.netWorth(PeriodRules(), today).map { NetPoint(it.month, it.cents) }
        // Opening: $1.000 + $5.000 + ₫1.000.000 at $0,00006 = $60; the archived account never counts.
        val opening = 100_000L + 500_000 + 6_000
        assertEquals(
            listOf(
                NetPoint(YearMonth.of(2026, 10), opening - 10_000),
                // Pay in; the transfer only moves money, but its $1 fee leaves.
                NetPoint(YearMonth.of(2026, 11), opening - 10_000 + 50_000 - 100),
                // Now: the card's $50, and January's rent already entered, as Net Assets counts them.
                NetPoint(YearMonth.of(2026, 12), opening - 10_000 + 50_000 - 100 - 5_000 - 150_000),
            ),
            points,
        )
        assertEquals(s.netAssets().net, points.last().cents)
    }

    @Test
    fun aCorrectionSetsTheBalanceFromItsMonthOn() {
        // On Nov 20 Everyday was found to hold $700, not the $1.398 worked out.
        val corrected = s.copy(
            adjustments = listOf(BalanceAdjustment(id = 1, accountId = everyday.id, atMillis = millis(LocalDate.of(2026, 11, 20)), beforeCents = 139_900, afterCents = 70_000)),
        )
        val points = corrected.netWorth(PeriodRules(), today).associate { it.month to it.cents }
        assertEquals(100_000L - 10_000 + 500_000 + 6_000, points[YearMonth.of(2026, 10)])
        assertEquals(70_000L + 520_000 + 6_000, points[YearMonth.of(2026, 11)])
        assertEquals(70_000L - 150_000 + 520_000 - 5_000 + 6_000, points[YearMonth.of(2026, 12)])
    }

    @Test
    fun aSavingsDepositCountsFromTheMonthItWasMade() {
        val plan = SavingsPlan(id = 1, type = "FLEXIBLE", name = "Trip", icon = "🏖️", targetCents = 100_000, currency = "AUD", startEpochDay = 0, accountId = saver.id)
        val deposited = s.copy(
            plans = listOf(plan),
            // One from before deposits came out of an account: it added to Saver alone.
            deposits = listOf(SavingsDeposit(id = 1, planId = 1, amountCents = 30_000, atMillis = millis(LocalDate.of(2026, 11, 15)))),
        )
        val points = deposited.netWorth(PeriodRules(), today).associate { it.month to it.cents }
        val before = s.netWorth(PeriodRules(), today).associate { it.month to it.cents }
        assertEquals(before[YearMonth.of(2026, 10)], points[YearMonth.of(2026, 10)])
        assertEquals(before[YearMonth.of(2026, 11)]!! + 30_000, points[YearMonth.of(2026, 11)])
    }

    @Test
    fun atMostTwelveMonthsEndingWithThisOne() {
        val long = s.copy(bills = s.bills + bill(LocalDate.of(2024, 3, 9), 1_000, everyday.id))
        val points = long.netWorth(PeriodRules(), today)
        assertEquals(12, points.size)
        assertEquals(YearMonth.of(2026, 1), points.first().month)
        assertEquals(YearMonth.of(2026, 12), points.last().month)
    }

    @Test
    fun monthsAreAccountingMonths() {
        // Months start on the 25th: "November" runs from Nov 25 to Dec 24, so the card's Dec 1 bill is in it.
        val points = s.netWorth(PeriodRules(startDay = 25), today).associate { it.month to it.cents }
        assertEquals(setOf(YearMonth.of(2026, 9), YearMonth.of(2026, 10), YearMonth.of(2026, 11)), points.keys)
        assertEquals(s.netAssets().net, points[YearMonth.of(2026, 11)])
    }

    @Test
    fun onReportsTheLineEndsWithTheMonthShown() {
        val opening = 100_000L + 500_000 + 6_000
        // November's page: November closes at its end, without December's card bill or January's rent.
        assertEquals(
            listOf(NetPoint(YearMonth.of(2026, 10), opening - 10_000), NetPoint(YearMonth.of(2026, 11), opening - 10_000 + 50_000 - 100)),
            s.netWorth(PeriodRules(), today, through = YearMonth.of(2026, 11)).map { NetPoint(it.month, it.cents) },
        )
        // A window running past this month stops at now.
        val toJanuary = s.netWorth(PeriodRules(), today, through = YearMonth.of(2027, 1))
        assertEquals(YearMonth.of(2026, 12), toJanuary.last().month)
        assertEquals(s.netAssets().net, toJanuary.last().cents)
        // Next year's page, or one from before the first bill, has no line.
        assertTrue(s.netWorth(PeriodRules(), today, through = YearMonth.of(2027, 12)).isEmpty())
        assertTrue(s.netWorth(PeriodRules(), today, through = YearMonth.of(2026, 9)).isEmpty())
    }

    @Test
    fun aWalletWithNothingRecordedHasNoLine() {
        assertTrue(Snapshot(accounts = listOf(everyday)).netWorth(PeriodRules(), today).isEmpty())
    }

    @Test
    fun theChartsScaleHoldsEveryPointOnRoundStepsAndCanGoBelowNothing() {
        listOf(2_050_000L to 3_640_000L, -150_000L to 600_000L, 500_000L to 500_000L, -90_000L to -10_000L).forEach { (low, high) ->
            val (bottom, top, step) = scaleSpan(low, high)
            assertTrue("$low..$high in $bottom..$top", bottom <= low && top >= high && top > bottom)
            assertEquals(0L, bottom % step)
            assertEquals(0L, top % step)
        }
        assertEquals(Triple(1_600_000L, 4_000_000L, 800_000L), scaleSpan(2_050_000, 3_640_000))
    }

    /** A balance looks only at its account's own bills, sorted out once, and reads what going through every bill did. */
    @Test
    fun aBalanceIsWhatEveryBillTogetherDoesToIt() {
        val random = java.util.Random(12)
        val accounts = listOf(everyday, saver, card, dong)
        val bills = List(600) {
            val type = random.nextInt(3)
            val from = random.nextInt(5).takeIf { it < 4 }?.let { accounts[it].id }
            // A bill of any type can hold a second account, and the same one twice.
            val to = random.nextInt(5).takeIf { it < 4 }?.let { accounts[it].id }
            bill(LocalDate.of(2026, 1, 1).plusDays(random.nextInt(340).toLong()), 1L + random.nextInt(90_000), from ?: 99, type, to, fee = random.nextInt(3).toLong())
        }
        val wallet = s.copy(bills = bills, adjustments = listOf(BalanceAdjustment(id = 1, accountId = saver.id, atMillis = millis(LocalDate.of(2026, 6, 1)), beforeCents = 0, afterCents = 7_000)))
        for (account in accounts) {
            val from = wallet.adjustmentsOf(account.id).firstOrNull()
            val counted = bills.filter { from == null || it.atMillis > from.atMillis }
            assertEquals(account.name, (from?.afterCents ?: account.openingCents) + counted.sumOf { wallet.effectOn(it, account) }, wallet.balance(account))
            assertEquals(bills.filter { it.accountId == account.id || it.toAccountId == account.id }, wallet.historyOf(account.id))
        }
    }
}
