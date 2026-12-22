package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.BalanceAdjustment
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillCsv
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Budget
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Insights
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Stats
import com.xern.xrnwal.data.inRange
import com.xern.xrnwal.data.netWorth
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.domain.DateRange
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.ui.BillQuery
import com.xern.xrnwal.work.WidgetFigures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth
import java.time.ZoneOffset

/**
 * Split and shared bills in every figure (docs/next.md part 3), on a made-up November worked out by
 * hand: only your own part counts in totals, budgets and reports; your account loses the whole bill;
 * people's balances follow their shares, the bills they paid and settling up.
 */
class SplitFiguresTest {
    private fun at(day: Int, hour: Int = 12) = LocalDateTime.of(2026, 11, day, hour, 0).toInstant(ZoneOffset.UTC).toEpochMilli()
    private fun bill(id: Long, day: Int, cents: Long, category: Long?, account: Long? = 1, type: Int = BillType.EXPENSE, to: Long? = null) =
        Bill(id = id, ledgerId = 1, type = type, categoryId = category, accountId = account, toAccountId = to, amountCents = cents, currency = "AUD", atMillis = at(day), offsetSeconds = 0)

    private val everyday = Account(id = 1, name = "Everyday", openingCents = 100_000)
    private val sam = Account(id = 101, name = "Sam", kind = AccountKind.PERSON)
    private val riley = Account(id = 102, name = "Riley", kind = AccountKind.PERSON)
    private val food = Category(id = 10, type = BillType.EXPENSE, name = "Food", icon = "🍔")
    private val groceries = Category(id = 11, type = BillType.EXPENSE, name = "Groceries", icon = "🛒", parentId = 10)
    private val household = Category(id = 12, type = BillType.EXPENSE, name = "Household", icon = "🧺")
    private val salary = Category(id = 20, type = BillType.INCOME, name = "Salary", icon = "💰")

    private val pay = bill(1, 1, 500_000, 20, type = BillType.INCOME)
    private val supermarket = bill(2, 3, 12_480, 10) // parts: Food 90.00, Household 34.80
    private val dinner = bill(3, 5, 9_000, 10) // shared evenly with Sam and Riley
    private val shop = bill(4, 8, 6_000, 11) // parts: Groceries 40.00, Household 20.00; Sam owes 20.00
    private val present = bill(5, 10, 4_500, 10, account = 102) // Riley paid it
    private val settle = bill(6, 12, 3_000, null, account = 101, type = BillType.TRANSFER, to = 1) // Sam pays back 30.00
    private val coffee = bill(7, 12, 450, 10)

    private val s = Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "Daily")),
        accounts = listOf(everyday),
        people = listOf(sam, riley),
        categories = listOf(food, groceries, household, salary),
        bills = listOf(pay, supermarket, dinner, shop, present, settle, coffee),
        billParts = listOf(BillPart(2, 10, 9_000), BillPart(2, 12, 3_480), BillPart(4, 11, 4_000), BillPart(4, 12, 2_000)),
        billShares = listOf(BillShare(3, 101, 3_000), BillShare(3, 102, 3_000), BillShare(4, 101, 2_000)),
        budgets = listOf(Budget(id = 1, categoryId = null, amountCents = 50_000), Budget(id = 2, categoryId = 10, amountCents = 30_000)),
    )
    private val november = YearMonth.of(2026, 11)
    private val range = DateRange(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30))
    private val today = LocalDate.of(2026, 11, 20)

    @Test
    fun onlyYourOwnPartIsSpent() {
        // 124.80 + (90 − 60 shared) + (60 − 20 Sam's) + 45 Riley paid + 4.50 = 244.30.
        val totals = s.bills.totals(s.allocations)
        assertEquals(24_430L, totals.expense)
        assertEquals(500_000L, totals.income)
        assertEquals(500_000L - 24_430L, Stats.carriedBalance(s.bills, range.endInclusive, s.allocations))
    }

    @Test
    fun aListOfOneCategoryShowsThePartInIt() {
        assertEquals(3_480L, s.partIn(supermarket, setOf(12)))
        assertEquals(4_000L, s.partIn(shop, setOf(10, 11)))
        // All of it, or a bill that isn't split, is the whole bill.
        assertNull(s.partIn(supermarket, setOf(10, 12)))
        assertNull(s.partIn(coffee, setOf(10)))
        assertNull(s.partIn(supermarket, emptySet()))
        // Its days add up as Reports ranks it: 34.80 and your 13.33 of 20.00.
        assertEquals(4_813L, s.totals(listOf(supermarket, shop), setOf(12)).expense)
    }

    @Test
    fun aSplitBillIsNamedByItsLargestParts() {
        assertEquals("Food + Household", s.billTitle(supermarket))
        assertEquals("Food", s.billTitle(coffee))
        assertEquals("Food + 2", s.copy(billParts = s.billParts + BillPart(2, 11, 100)).billTitle(supermarket))
    }

    @Test
    fun theGroceriesShareComesOutOfEachPartInProportion() {
        // Own 40.00 of 60.00: Groceries 26.666…, Household 13.333…; the cent left goes to the larger remainder.
        assertEquals(listOf<Pair<Long?, Long>>(11L to 2_667L, 12L to 1_333L), s.allocations.byCategory(shop))
        assertEquals(4_000L, s.allocations.ownBase(shop))
    }

    @Test
    fun budgetsCountTheirCategoriesPartsOnly() {
        val rules = PeriodRules()
        // Food and its Groceries: 90 + 30 + 26.67 + 45 + 4.50.
        val foodStatus = Stats.budget(s, november, rules, today, 30_000, true, categoryId = 10)
        assertEquals(19_617L, foodStatus.spentCents)
        assertEquals(4_813L, Stats.budget(s, november, rules, today, 10_000, true, categoryId = 12).spentCents)
        assertEquals(24_430L, Stats.overall(s, Settings(), november, today)!!.spentCents)
        // Rollover carries what was left after your own part only.
        val december = Stats.carried(s, YearMonth.of(2026, 12), rules, LocalDate.of(2026, 12, 2), 50_000, true, november)
        assertEquals(50_000L - 24_430L, december)
    }

    @Test
    fun theRankingPutsEachPartUnderItsCategory() {
        val top = Stats.ranking(s, s.bills, BillType.EXPENSE, topLevel = true)
        assertEquals(listOf(10L to 19_617L, 12L to 4_813L), top.map { it.category!!.id to it.cents })
        assertEquals(listOf(5, 2), top.map { it.count })
        assertEquals(100.0, top.sumOf { it.share }, 0.0001)
        val all = Stats.ranking(s, s.bills, BillType.EXPENSE, topLevel = false)
        assertEquals(listOf(10L to 16_950L, 12L to 4_813L, 11L to 2_667L), all.map { it.category!!.id to it.cents })
        assertEquals(listOf(supermarket, present, shop, dinner, coffee), Stats.top(s.bills, BillType.EXPENSE, by = s.allocations))
    }

    @Test
    fun trendDaysFlowsAndMixCountYourPart() {
        val points = Stats.trend(s.bills, Period.Month(november), range, BillType.EXPENSE, PeriodRules(), s.allocations)
        assertEquals(
            mapOf(3 to 12_480L, 5 to 3_000L, 8 to 4_000L, 10 to 4_500L, 12 to 450L),
            points.filter { it.cents != 0L }.associate { it.date.dayOfMonth to it.cents },
        )
        val daily = Insights.daily(s.bills, range, by = s.allocations)
        assertEquals(3_000L, daily[LocalDate.of(2026, 11, 5)])
        val flows = Insights.flows(s.bills, listOf(november), PeriodRules(), s.allocations)
        assertEquals(24_430L, flows.single().expense)
        val mix = Insights.mix(s, s.bills, listOf(november), PeriodRules())
        assertEquals(listOf(10L to 19_617L, 12L to 4_813L), mix.map { it.category!!.id to it.total })
        // Thursday 5 November: dinner, 30.00 of yours, over the one Thursday by the 6th.
        val weekdays = Insights.weekdayAverages(s.bills, DateRange(range.start, LocalDate.of(2026, 11, 6)), LocalDate.of(2026, 11, 6), by = s.allocations)
        assertEquals(3_000L, weekdays[java.time.DayOfWeek.THURSDAY])
    }

    @Test
    fun theWidgetsCountYourPart() {
        val figures = WidgetFigures.of(s, Settings(), LocalDate.of(2026, 11, 5))
        assertEquals(3_000L, figures.today.expense)
        assertEquals(24_430L, figures.month.expense)
    }

    @Test
    fun yourAccountLosesTheWholeBill() {
        // 1,000 + 5,000 − 124.80 − 90 − 60 + 30 (Sam) − 4.50; Riley's present isn't on it.
        assertEquals(575_070L, s.balance(everyday))
    }

    @Test
    fun aPersonsBalanceIsTheirSharesLessWhatTheyPaidAndSettled() {
        assertEquals(2_000L, s.balance(sam)) // 30 + 20 owed, 30 paid back
        assertEquals(-1_500L, s.balance(riley)) // 30 owed, 45 paid for you
        assertEquals(listOf(settle, shop, dinner), s.betweenYouAnd(sam))
        assertEquals(listOf(-3_000L, 2_000L, 3_000L), s.betweenYouAnd(sam).map { s.personEffect(it, sam) })
        assertEquals(listOf(present, dinner), s.betweenYouAnd(riley))
        assertEquals(listOf(-4_500L, 3_000L), s.betweenYouAnd(riley).map { s.personEffect(it, riley) })
    }

    @Test
    fun netAssetsCountWhatPeopleOweAsAssetsAndWhatYouOweAsDebts() {
        val summary = s.netAssets()
        assertEquals(575_070L + 2_000L, summary.assets)
        assertEquals(-1_500L, summary.debts)
        assertEquals(575_570L, summary.net)
        // Archived, or left out of the total: not counted.
        val quiet = s.copy(people = listOf(sam.copy(archived = true), riley.copy(includeInTotal = false)))
        assertEquals(575_070L, quiet.netAssets().net)
        // Month by month: before the dinner nobody owed anything.
        val points = s.netWorth(PeriodRules(), LocalDate.of(2026, 12, 5)).associate { it.month to it.cents }
        assertEquals(575_570L, points[november])
    }

    @Test
    fun aShareInAnotherCurrencyIsOwedInThePersonsOwn() {
        val kai = Account(id = 103, name = "Kai", kind = AccountKind.PERSON, currency = "USD")
        val lunch = bill(8, 6, 9_000, 10)
        val w = s.copy(
            people = s.people + kai,
            bills = s.bills + lunch,
            billShares = s.billShares + BillShare(8, 103, 3_000),
            rates = listOf(CurrencyRate("USD", 1.5)),
        )
        assertEquals(2_000L, w.balance(kai)) // 30.00 AUD at 1.5
        assertEquals(3_000L, w.balanceInBase(kai))
        assertEquals(575_570L - 9_000L + 3_000L, w.netAssets().net)
    }

    @Test
    fun aCorrectionOfAPersonHoldsTheirBalanceFromThen() {
        val corrected = s.copy(adjustments = listOf(BalanceAdjustment(id = 1, accountId = 101, atMillis = at(6), beforeCents = 3_000, afterCents = 0, offsetSeconds = 0)))
        // From 0 on the 6th: Sam's 20.00 of the shopping, then the 30.00 paid back.
        assertEquals(-1_000L, corrected.balance(sam))
    }

    @Test
    fun settlingUpIsATransferBetweenThePersonAndYourAccount() {
        val fromSam = s.settleUp(sam, everyday, 1, at(20))!!
        assertEquals(BillType.TRANSFER, fromSam.type)
        assertEquals(listOf(101L, 1L, 2_000L), listOf(fromSam.accountId, fromSam.toAccountId, fromSam.amountCents))
        val toRiley = s.settleUp(riley, everyday, 1, at(20))!!
        assertEquals(listOf(1L, 102L, 1_500L), listOf(toRiley.accountId, toRiley.toAccountId, toRiley.amountCents))
        val settled = s.copy(bills = s.bills + fromSam.copy(id = 9) + toRiley.copy(id = 10))
        assertEquals(0L, settled.balance(sam))
        assertEquals(0L, settled.balance(riley))
        assertNull(settled.settleUp(sam, everyday, 1, at(21)))
    }

    @Test
    fun aBillAPersonPaidNamesThemNotDeleted() {
        assertEquals("Riley", s.accountName(102))
        assertEquals("Everyday", s.accountName(1))
        assertEquals("Deleted", s.accountName(999))
        // The export names them too.
        val line = BillCsv.write(s, listOf(present)).lines()[1]
        assertTrue(line, ",Riley," in line)
    }

    @Test
    fun aCategoryOnlyAPartUsesIsInUse() {
        assertFalse(s.bills.any { it.categoryId == 12L })
        assertTrue(s.categoryInUse(household))
        assertFalse(s.copy(billParts = emptyList()).categoryInUse(household))
    }

    @Test
    fun theFilterFindsPartsAndTotalsTheChosenCategories() {
        val query = BillQuery(categories = setOf(12))
        val found = query.apply(s)
        assertEquals(listOf(supermarket, shop), found.sortedBy { it.id })
        assertEquals(4_813L, query.totals(s, found).expense)
        assertEquals(setOf(supermarket, shop), BillQuery(text = "household").apply(s).toSet())
        // Without a category, your own part of each.
        assertEquals(24_430L, BillQuery().totals(s, s.bills).expense)
        assertEquals(s.bills.inRange(range).totals(s.allocations), BillQuery().totals(s, s.bills.inRange(range)))
    }
}
