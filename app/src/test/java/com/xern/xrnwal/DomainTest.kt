package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.Allocations
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonArray
import androidx.sqlite.db.SupportSQLiteDatabase
import com.xern.xrnwal.data.AppDatabase
import com.xern.xrnwal.data.BalanceAdjustment
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillCsv
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Budget
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.MarketRates
import com.xern.xrnwal.data.PhotoFiles
import com.xern.xrnwal.data.Rebased
import com.xern.xrnwal.data.Recurring
import com.xern.xrnwal.data.SavingsDeposit
import com.xern.xrnwal.data.SavingsPlan
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Stats
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.domain.Belonging
import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Dates
import com.xern.xrnwal.domain.DecimalMode
import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.domain.MoneyFormat
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.domain.RepeatKind
import com.xern.xrnwal.domain.RepeatRule
import com.xern.xrnwal.domain.RepeatUnit
import com.xern.xrnwal.domain.Savings
import com.xern.xrnwal.domain.SeparatorStyle
import com.xern.xrnwal.domain.WeekendRule
import com.xern.xrnwal.ui.AppUi
import com.xern.xrnwal.ui.BillStart
import com.xern.xrnwal.ui.Fmt
import com.xern.xrnwal.ui.accountLogo
import com.xern.xrnwal.ui.billStart
import com.xern.xrnwal.ui.currencyChoices
import com.xern.xrnwal.ui.firstSteps
import com.xern.xrnwal.work.WidgetFigures
import java.io.File
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DomainTest {
    @get:Rule val folder = TemporaryFolder()

    private val format = MoneyFormat(SeparatorStyle.DOT_COMMA, DecimalMode.ADAPTIVE)

    private fun bill(
        date: LocalDate,
        cents: Long,
        type: Int = BillType.EXPENSE,
        inBudget: Boolean = true,
        account: Long? = null,
        currency: String = "AUD",
        rate: Double = 1.0,
    ) = Bill(
        ledgerId = 1,
        type = type,
        amountCents = cents,
        currency = currency,
        rate = rate,
        accountId = account,
        inBudget = inBudget,
        atMillis = date.atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(),
    )

    @Test
    fun adaptiveFormattingTrimsTrailingZeros() {
        assertEquals("$12.345,67", format.money(1234567, "$"))
        assertEquals("$9.876,5", format.money(987650, "$"))
        assertEquals("$1.000", format.money(100000, "$"))
        assertEquals("-$321,45", format.money(-32145, "$"))
        assertEquals("$0", format.money(0, "$"))
        assertEquals("₫6.700.265", format.money(670026500, "₫"))
        assertEquals("+$650", format.signed(65000, "$"))
    }

    @Test
    fun fixedDecimalsAndSeparators() {
        val two = MoneyFormat(SeparatorStyle.COMMA_DOT, DecimalMode.TWO)
        assertEquals("$1,000.10", two.money(100010, "$"))
        val one = MoneyFormat(SeparatorStyle.COMMA_DOT, DecimalMode.ONE)
        assertEquals("$3.8", one.money(380, "$"))
        assertEquals("$3.99", one.money(399, "$"))
        assertEquals("$4.0", one.money(400, "$"))
    }

    @Test
    fun parsesEitherDecimalConvention() {
        assertEquals(123450L, Money.parse("1.234,50"))
        assertEquals(123450L, Money.parse("1,234.50"))
        assertEquals(1250L, Money.parse("12,5"))
        assertEquals(1250L, Money.parse("12.5"))
        assertNull(Money.parse("abc"))
    }

    @Test
    fun thousandsMarkedTheWayAmountsAreShownAreRead() {
        assertEquals(150000000L, Money.parse("1.500.000"))
        assertEquals(150000000L, Money.parse("1,500,000"))
        assertEquals(-150000000L, Money.parse("-1.500.000"))
        assertNull(Money.parse("1.2.3"))
        assertNull(Money.parse("1.500.00"))
    }

    @Test
    fun aTypedAmountFollowsTheChosenDecimalMarkAndTheDongHasNoCents() {
        // The default format, $1.000,01: a point marks thousands.
        assertEquals(50_000_000L, Money.parse("500.000", decimalMark = ','))
        assertEquals(150_000L, Money.parse("1.500", decimalMark = ','))
        assertEquals(-150_000L, Money.parse("-1.500", decimalMark = ','))
        assertEquals(50_000L, Money.parse("500,000", decimalMark = ','))
        // $1,000.01, the other way round.
        assertEquals(150_000L, Money.parse("1,500", decimalMark = '.'))
        assertEquals(150L, Money.parse("1.500", decimalMark = '.'))
        // The dong has no cents, so three digits after either mark are thousands.
        assertEquals(50_000_000L, Money.parse("500,000", decimalMark = ',', wholeUnits = true))
        assertEquals(50_000_000L, Money.parse("500.000", decimalMark = '.', wholeUnits = true))
        assertEquals(Money.parse("500.000", decimalMark = ',', wholeUnits = Money.wholeUnits("VND")), Money.parse("500,000", decimalMark = ',', wholeUnits = Money.wholeUnits("VND")))
        assertEquals(listOf(true, true, false, false), listOf("VND", "JPY", "AUD", "QQQ").map(Money::wholeUnits))
        // What never could be thousands reads as it did, such as a field filled in with an amount.
        assertEquals(1250L, Money.parse("12.5", decimalMark = ','))
        assertEquals(123450L, Money.parse("1234.50", decimalMark = ','))
        assertEquals(123457L, Money.parse("1234.567", decimalMark = ','))
        assertEquals(123450L, Money.parse("1.234,50", decimalMark = ','))
        assertEquals(50L, Money.parse("0.500", decimalMark = ','))
        assertEquals(150000000L, Money.parse("1.500.000", decimalMark = '.'))
        // A file says nothing of its marks, so it reads as before.
        assertEquals(50_000L, Money.parse("500.000"))
        assertEquals(150L, Money.parse("1,500"))
    }

    @Test
    fun aNumberTooLargeForAnAmountIsRefusedNotThrown() {
        assertNull(Money.parse("99999999999999999999"))
        assertNull(Money.parse("1e30"))
        assertNull(Money.parse("1e999999999"))
        assertNull(Money.parse("1e-999999999"))
        assertEquals(1500000000L, Money.parse("1.5E+7"))
    }

    @Test
    fun calculatorRespectsPrecedence() {
        assertEquals("15.00", Calculator.evaluate("12+3").toString())
        assertEquals("14.00", Calculator.evaluate("2+3×4").toString())
        assertEquals("2.50", Calculator.evaluate("10÷4").toString())
        assertEquals("7.00", Calculator.evaluate("10-3").toString())
        assertEquals("12.00", Calculator.evaluate("12+").toString())
        assertNull(Calculator.evaluate("5÷0"))
    }

    @Test
    fun theKeypadAmountShowsGroupedInThreesAsTheReferenceDoes() {
        // As the reference showed them on the phone, typed with dots for thousands and a decimal comma.
        assertEquals("0", Calculator.display("0", '.', ','))
        assertEquals("123", Calculator.display("123", '.', ','))
        assertEquals("1.234", Calculator.display("1234", '.', ','))
        assertEquals("12.345", Calculator.display("12345", '.', ','))
        assertEquals("123.456.789.012", Calculator.display("123456789012", '.', ','))
        assertEquals("1.234,5+6.789", Calculator.display("1234.5+6789", '.', ','))
        // Every number of a sum is grouped, and an operator just pressed or a mark just typed stays.
        assertEquals("999×1.000", Calculator.display("999×1000", '.', ','))
        assertEquals("1.234+", Calculator.display("1234+", '.', ','))
        assertEquals("1.234,", Calculator.display("1234.", '.', ','))
        assertEquals("0,05", Calculator.display("0.05", '.', ','))
        // A sum that came out negative keeps its sign in front.
        assertEquals("-5.000", Calculator.display("-5000", '.', ','))
        // The other way round, for the other number format.
        assertEquals("1,234.5", Calculator.display("1234.5", ',', '.'))
    }

    @Test
    fun aKeypadSumTooLargeForAnAmountIsNoAmountNotACrash() {
        // Twelve digits are the most the keypad takes for each number.
        assertEquals("999999999998000000000001.00", Calculator.evaluate("999999999999×999999999999").toString())
        assertNull(Calculator.cents("999999999999×999999999999"))
        assertNull(Calculator.cents("999999999999×99999999"))
        assertEquals(9_999_999_999_900L, Calculator.cents("99999999999+0"))
        assertEquals(1500L, Calculator.cents("12+3"))
        assertNull(Calculator.cents("5÷0"))
    }

    @Test
    fun keypadBehaviour() {
        assertEquals("5", Calculator.press("0", '5'))
        assertEquals("12+", Calculator.press("12-", '+'))
        assertEquals("12.34", Calculator.press("12.34", '5'))
        assertEquals("12.5", Calculator.press("12.", '5'))
        assertEquals("0.", Calculator.press("0", '.'))
        assertEquals("0", Calculator.backspace("5"))
        assertTrue(Calculator.hasPendingSum("12+3"))
        assertFalse(Calculator.hasPendingSum("12"))
    }

    @Test
    fun octoberHasThirtyOneDaysDespiteDaylightSaving() {
        val rules = PeriodRules()
        val range = rules.monthRange(YearMonth.of(2026, 10))
        assertEquals(31L, range.days)
        val period = Period.Month(YearMonth.of(2026, 10))
        assertEquals(31L, Stats.averageUnits(period, range, LocalDate.of(2026, 11, 6)))
    }

    @Test
    fun averageUnitsMatchReference() {
        val rules = PeriodRules()
        val today = LocalDate.of(2026, 11, 6)
        val sep = Period.Month(YearMonth.of(2026, 9))
        assertEquals(30L, Stats.averageUnits(sep, sep.range(rules), today))
        val aug = Period.Month(YearMonth.of(2026, 8))
        assertEquals(31L, Stats.averageUnits(aug, aug.range(rules), today))
        val year = Period.Year(2026)
        assertEquals(11L, Stats.averageUnits(year, year.range(rules), today))
        assertEquals(89787L, Stats.average(987654L, Stats.averageUnits(year, year.range(rules), today)))
    }

    @Test
    fun customStartDayAndBelonging() {
        val rules = PeriodRules(startDay = 15)
        val range = rules.monthRange(YearMonth.of(2026, 3))
        assertEquals(LocalDate.of(2026, 3, 15), range.start)
        assertEquals(LocalDate.of(2026, 4, 14), range.endInclusive)
        assertEquals(YearMonth.of(2026, 3), rules.monthOf(LocalDate.of(2026, 4, 2)))
        val ending = PeriodRules(startDay = 15, belonging = Belonging.END_MONTH)
        assertEquals(LocalDate.of(2026, 2, 15), ending.monthRange(YearMonth.of(2026, 3)).start)
    }

    @Test
    fun aWeekendCanMoveADateTwoMonthsFromItsCalendarMonth() {
        // 2026-02-28 is a Saturday, so with Backward February starts on Mar 2 and March 1 is still January's.
        val backward = PeriodRules(startDay = 28, weekend = WeekendRule.LATER)
        assertEquals(YearMonth.of(2026, 1), backward.monthOf(LocalDate.of(2026, 3, 1)))
        // 2026-11-01 is a Sunday, so with Forward November starts on Oct 30, labelled December.
        val forward = PeriodRules(startDay = 1, weekend = WeekendRule.EARLIER, belonging = Belonging.END_MONTH)
        assertEquals(YearMonth.of(2026, 12), forward.monthOf(LocalDate.of(2026, 10, 30)))
    }

    @Test
    fun everyDayBelongsToExactlyOneMonthWhateverTheSettings() {
        val first = LocalDate.of(2024, 1, 1)
        val last = LocalDate.of(2032, 12, 31)
        for (startDay in 1..28) for (weekend in WeekendRule.entries) for (belonging in Belonging.entries) {
            val rules = PeriodRules(startDay = startDay, weekend = weekend, belonging = belonging)
            var date = first
            while (date <= last) {
                val calendar = YearMonth.from(date)
                val holding = (-3L..3L).map { calendar.plusMonths(it) }.filter { date in rules.monthRange(it) }
                assertEquals("$date in $rules", listOf(rules.monthOf(date)), holding)
                date = date.plusDays(1)
            }
        }
    }

    @Test
    fun homeAndReportsOpenOnTheAccountingMonthOfToday() {
        // With Start of Month 15, November 9 is still in October's month, as the widget and Budget say.
        val ui = AppUi(LocalDate.of(2026, 11, 9), PeriodRules(startDay = 15))
        assertEquals(Period.Month(YearMonth.of(2026, 10)), ui.homePeriod)
        assertEquals(Period.Month(YearMonth.of(2026, 10)), ui.reportPeriod)
    }

    @Test
    fun weekendRuleMovesStart() {
        // 2026-11-01 is a Sunday.
        val earlier = PeriodRules(weekend = WeekendRule.EARLIER)
        assertEquals(LocalDate.of(2026, 10, 30), earlier.monthRange(YearMonth.of(2026, 11)).start)
        val later = PeriodRules(weekend = WeekendRule.LATER)
        assertEquals(LocalDate.of(2026, 11, 2), later.monthRange(YearMonth.of(2026, 11)).start)
    }

    @Test
    fun weekRangeFollowsFirstDay() {
        val range = PeriodRules().weekRange(LocalDate.of(2026, 11, 6))
        assertEquals(LocalDate.of(2026, 11, 2), range.start)
        assertEquals(LocalDate.of(2026, 11, 8), range.endInclusive)
    }

    @Test
    fun recurrenceDates() {
        val sunday = RepeatRule(RepeatKind.WEEKLY, 7)
        assertEquals(LocalDate.of(2026, 5, 24), sunday.occurrence(LocalDate.of(2026, 5, 24), 0))
        assertEquals(LocalDate.of(2026, 5, 31), sunday.occurrence(LocalDate.of(2026, 5, 24), 1))
        val thirty = RepeatRule(RepeatKind.EVERY_N_DAYS, 30)
        assertEquals(LocalDate.of(2026, 3, 31), thirty.occurrence(LocalDate.of(2026, 3, 1), 1))
        val monthly = RepeatRule(RepeatKind.MONTHLY, 31)
        assertEquals(LocalDate.of(2026, 2, 28), monthly.occurrence(LocalDate.of(2026, 1, 31), 1))
    }

    @Test
    fun savingsMaths() {
        assertEquals(1378000L, Savings.incrementTarget(1000, 52))
        assertEquals(2000L, Savings.incrementDeposit(1000, 1))
        assertEquals(10000L, Savings.fixedDeposit(120000, 12))
        assertEquals(3334L, Savings.fixedDeposit(10000, 3))
    }

    @Test
    fun budgetSkipsBillsMarkedOutside() {
        val today = LocalDate.of(2026, 11, 6)
        val oct = LocalDate.of(2026, 10, 4)
        val snapshot = Snapshot(
            bills = listOf(
                bill(oct, 39202),
                bill(oct, 21000, inBudget = false),
            ),
        )
        val status = Stats.budget(snapshot, YearMonth.of(2026, 10), PeriodRules(), today, 80000, true)
        assertEquals(40798L, status.remainingCents)
        assertEquals(50, status.remainingPercent)
        assertEquals(0L, status.dailyAverageCents)
    }

    @Test
    fun dailyAverageCountsToday() {
        val today = LocalDate.of(2026, 11, 6)
        val status = Stats.budget(Snapshot(), YearMonth.of(2026, 11), PeriodRules(), today, 80000, true)
        assertEquals(3200L, status.dailyAverageCents)
    }

    @Test
    fun firstStepsTickThemselvesOffFromTheData() {
        val cash = Account(id = 1, name = "Cash", currency = "AUD")
        val fresh = Snapshot(accounts = listOf(cash))
        assertEquals(listOf(false, false, false), firstSteps.map { it.done(fresh) })
        val started = Snapshot(
            accounts = listOf(cash, Account(id = 2, name = "Bank", currency = "AUD")),
            bills = listOf(bill(LocalDate.of(2026, 10, 1), 1000)),
            budgets = listOf(Budget(amountCents = 50000)),
        )
        assertEquals(listOf(true, true, true), firstSteps.map { it.done(started) })
    }

    @Test
    fun carriedBalanceIsLifetimeNet() {
        val bills = listOf(
            bill(LocalDate.of(2026, 5, 1), 1234567),
            bill(LocalDate.of(2026, 6, 1), 1202422, BillType.INCOME),
        )
        assertEquals(-32145L, Stats.carriedBalance(bills, LocalDate.of(2026, 11, 30), Allocations.NONE))
    }

    @Test
    fun foreignAccountsKeepNativeBalance() {
        val abroad = Account(id = 3, name = "Abroad", currency = "VND", openingCents = 620_000_000)
        val snapshot = Snapshot(
            accounts = listOf(abroad),
            rates = listOf(CurrencyRate("VND", 0.00005569)),
            bills = listOf(bill(LocalDate.of(2026, 10, 1), 130_000_000, account = 3, currency = "VND", rate = 0.00005548)),
        )
        assertEquals(490_000_000L, snapshot.balance(abroad))
        assertEquals(27288L, snapshot.balanceInBase(abroad))
        assertEquals(7212L, snapshot.bills.totals(snapshot.allocations).expense)
    }

    @Test
    fun aNewBillStartsInTheCurrencyOfItsAccount() {
        val cash = Account(id = 1, name = "Cash", currency = "AUD")
        val card = Account(id = 2, name = "US card", currency = "USD")
        val s = Snapshot(
            accounts = listOf(cash, card),
            rates = listOf(CurrencyRate("USD", 1.53)),
            bills = listOf(bill(LocalDate.of(2026, 11, 8), 1500, account = 2, currency = "USD", rate = 1.53)),
        )
        // Typing 20 on the US card must record US$20, not A$20.
        assertEquals(BillStart(2, "USD"), s.billStart("AUD"))
        assertEquals(BillStart(1, "AUD"), s.copy(bills = emptyList()).billStart("AUD"))
        assertEquals(BillStart(null, "EUR"), Snapshot().billStart("EUR"))
    }

    @Test
    fun moneyIsOnlyKeptInCurrenciesWithARate() {
        // With no VND rate, a VND account holding 25,000,000 would add A$25M to net assets.
        val s = Snapshot(rates = listOf(CurrencyRate("USD", 1.53), CurrencyRate("EUR", 1.78)))
        assertEquals(listOf("AUD", "USD", "EUR"), s.currencyChoices("AUD"))
    }

    @Test
    fun aCategoryIsInUseWhileAnythingUsesItOrItsSubcategories() {
        val food = Category(id = 1, type = BillType.EXPENSE, name = "Food", icon = "🍔")
        val groceries = Category(id = 2, type = BillType.EXPENSE, name = "Groceries", icon = "🛒", parentId = 1)
        val travel = Category(id = 3, type = BillType.EXPENSE, name = "Travel", icon = "✈️")
        val s = Snapshot(
            categories = listOf(food, groceries, travel),
            bills = listOf(bill(LocalDate.of(2026, 11, 2), 4500).copy(categoryId = 2)),
        )
        // Deleting Food takes Groceries with it, which would leave that bill Uncategorised for good.
        assertTrue(s.categoryInUse(food))
        assertTrue(s.categoryInUse(groceries))
        assertFalse(s.categoryInUse(travel))
        val rule = Recurring(ledgerId = 1, type = BillType.EXPENSE, categoryId = 3, amountCents = 900, currency = "AUD", startEpochDay = 0)
        assertTrue(s.copy(recurring = listOf(rule)).categoryInUse(travel))
    }

    @Test
    fun theLastLedgerCantBeDeleted() {
        // With no ledger left, a new bill went into ledger 0, shown in no ledger, and the next start seeded
        // a second Cash account and every category again.
        val general = Ledger(id = 1, name = "General", currency = "AUD")
        val trip = Ledger(id = 2, name = "Trip", currency = "AUD")
        assertFalse(Snapshot(ledgers = listOf(general)).canDeleteLedger(1))
        assertTrue(Snapshot(ledgers = listOf(general, trip)).canDeleteLedger(2))
        assertTrue(Snapshot(ledgers = listOf(general, trip)).canDeleteLedger(1))
        assertFalse("one that isn't there", Snapshot(ledgers = listOf(general, trip)).canDeleteLedger(3))
    }

    @Test
    fun changingTheBaseConvertsBudgetsAndKeepsBillsAlreadyInItAsTheyAre() {
        // A euro is A$1.65 today. It was A$1.50 when the euro bill was recorded.
        val day = LocalDate.of(2026, 10, 5)
        val rebased = Rebased.of(
            previous = "AUD",
            code = "EUR",
            bills = listOf(
                bill(day, 10000, currency = "EUR", rate = 1.50),
                bill(day, 16500),
                bill(day, 1000, currency = "USD", rate = 1.53),
            ),
            rates = listOf(CurrencyRate("EUR", 1.65), CurrencyRate("USD", 1.53, 1)),
            budgets = listOf(Budget(id = 1, amountCents = 82500), Budget(id = 2, categoryId = 5, amountCents = 16500)),
        )!!
        // €100 counts as €100, not €91. The others keep their rate, rescaled as before.
        assertEquals(listOf(10000L, 10000L, 927L), rebased.bills.map { it.baseCents })
        assertEquals(listOf(50000L, 10000L), rebased.budgets.map { it.amountCents })
        assertEquals(listOf("USD", "AUD"), rebased.rates.map { it.code })
        assertEquals(1 / 1.65, rebased.rates.last().rate, 1e-12)
        assertNull(Rebased.of("AUD", "JPY", rebased.bills, rebased.rates, rebased.budgets))
    }

    @Test
    fun rankingSharesAddUp() {
        val snapshot = Snapshot(
            bills = listOf(bill(LocalDate.of(2026, 10, 1), 21000), bill(LocalDate.of(2026, 10, 2), 18975)),
        )
        val ranks = Stats.ranking(snapshot, snapshot.bills, BillType.EXPENSE, true)
        assertEquals(1, ranks.size)
        assertEquals(2, ranks[0].count)
        assertEquals(100.0, ranks[0].share, 0.001)
    }

    @Test
    fun everyNWeeksSkipsWeeks() {
        val rule = RepeatRule.ofWheel(2, RepeatUnit.WEEKS, LocalDate.of(2026, 11, 6))
        assertEquals(RepeatKind.WEEKLY, rule.kind)
        assertEquals(
            listOf(LocalDate.of(2026, 11, 6), LocalDate.of(2026, 11, 20), LocalDate.of(2026, 12, 4)),
            rule.occurrences(LocalDate.of(2026, 11, 6), 3),
        )
        assertEquals("Every 2 Weeks", rule.shortLabel)
    }

    @Test
    fun everyNMonthsKeepsTheDayAndClampsShortMonths() {
        val start = LocalDate.of(2026, 12, 31)
        val rule = RepeatRule.ofWheel(2, RepeatUnit.MONTHS, start)
        assertEquals(
            listOf(LocalDate.of(2026, 12, 31), LocalDate.of(2027, 2, 28), LocalDate.of(2027, 4, 30), LocalDate.of(2027, 6, 30)),
            rule.occurrences(start, 4),
        )
        assertEquals("Every 2 Months on day 31", rule.longLabel)
    }

    @Test
    fun everyNYearsAndTheWheelRoundTrip() {
        val start = LocalDate.of(2024, 2, 29)
        val rule = RepeatRule.ofWheel(3, RepeatUnit.YEARS, start)
        assertEquals(LocalDate.of(2027, 2, 28), rule.occurrence(start, 1))
        assertEquals(3, rule.wheelCount)
        assertEquals(RepeatUnit.YEARS, rule.wheelUnit)
        // Rules saved before the wheel existed keep their meaning and labels.
        assertEquals("Every 30 Days", RepeatRule(RepeatKind.EVERY_N_DAYS, 30).shortLabel)
        assertEquals(30, RepeatRule(RepeatKind.EVERY_N_DAYS, 30).wheelCount)
        assertEquals(RepeatUnit.DAYS, RepeatRule(RepeatKind.EVERY_N_DAYS, 30).wheelUnit)
        assertEquals("Weekly", RepeatRule(RepeatKind.WEEKLY, 1).shortLabel)
        assertEquals("Monthly on day 5", RepeatRule(RepeatKind.MONTHLY, 5).longLabel)
        assertEquals(RepeatKind.DAILY, RepeatRule.ofWheel(1, RepeatUnit.DAYS, start).kind)
    }

    @Test
    fun aCorrectedBalanceHoldsAgainstEarlierBillsAndDeletingItUndoesIt() {
        val savings = Account(id = 1, name = "Savings", currency = "AUD", openingCents = 10_000)
        val cash = Account(id = 2, name = "Cash", currency = "AUD")
        fun bill(id: Long, at: Long, cents: Long, type: Int = BillType.EXPENSE, to: Long? = null) =
            Bill(id = id, ledgerId = 1, type = type, accountId = 1, toAccountId = to, amountCents = cents, currency = "AUD", atMillis = at)
        val spent = bill(1, at = 1_000, cents = 5_000)
        val before = Snapshot(accounts = listOf(savings, cash), bills = listOf(spent))
        assertEquals(5_000L, before.balance(savings))

        // The bank says 250, where the bills say 50, as tried on the reference.
        val correction = BalanceAdjustment(id = 1, accountId = 1, atMillis = 2_000, beforeCents = 5_000, afterCents = 25_000)
        val corrected = before.copy(adjustments = listOf(correction))
        assertEquals(20_000L, correction.differenceCents)
        assertEquals(25_000L, corrected.balance(savings))

        // Bills after it count. Ones before it, edited, added late or at that very moment, don't.
        val later = bill(2, at = 3_000, cents = 1_000)
        val moved = bill(3, at = 4_000, cents = 4_000, type = BillType.TRANSFER, to = 2)
        val after = corrected.copy(
            bills = listOf(
                spent.copy(amountCents = 6_000),
                bill(4, at = 1_500, cents = 900),
                bill(5, at = 2_000, cents = 700),
                later,
                moved,
            ),
        )
        assertEquals(25_000L - 1_000 - 4_000, after.balance(savings))
        assertEquals(4_000L, after.balance(cash))

        // The latest correction is the one that holds.
        val again = BalanceAdjustment(id = 2, accountId = 1, atMillis = 3_500, beforeCents = 24_000, afterCents = 30_000)
        assertEquals(30_000L - 4_000, after.copy(adjustments = listOf(again, correction)).balance(savings))
        assertEquals(listOf(again, correction), after.copy(adjustments = listOf(correction, again)).adjustmentsOf(1))

        // Deleting it gives every bill back its say.
        assertEquals(10_000L - 6_000 - 900 - 700 - 1_000 - 4_000, after.copy(adjustments = emptyList()).balance(savings))

        // A deposit counts only after it.
        val plan = SavingsPlan(id = 7, name = "Trip", targetCents = 100_000, currency = "AUD", startEpochDay = 0, accountId = 1)
        val deposits = listOf(SavingsDeposit(planId = 7, amountCents = 300, atMillis = 1_800), SavingsDeposit(planId = 7, amountCents = 200, atMillis = 2_500))
        assertEquals(25_200L, corrected.copy(plans = listOf(plan), deposits = deposits).balance(savings))

        // Neither spending nor income: the month's figures leave it out.
        assertEquals(5_000L, corrected.bills.totals(corrected.allocations).expense)
        assertEquals(0L, corrected.bills.totals(corrected.allocations).income)
    }

    @Test
    fun aCorrectedBalanceReadsWhatWasTypedWithABillDatedNextWeek() {
        val savings = Account(id = 1, name = "Savings", currency = "AUD", openingCents = 100_000)
        val now = 1_000_000L
        val week = 7 * 24 * 60 * 60 * 1000L
        val bought = Bill(id = 1, ledgerId = 1, type = BillType.EXPENSE, accountId = 1, amountCents = 5_000, currency = "AUD", atMillis = now - week)
        val rent = Bill(id = 2, ledgerId = 1, type = BillType.EXPENSE, accountId = 1, amountCents = 10_000, currency = "AUD", atMillis = now + week)
        val s = Snapshot(accounts = listOf(savings), bills = listOf(bought, rent))
        // 1000 - 50 - next week's 100.
        assertEquals(85_000L, s.balance(savings))

        // Typed 1000: that is what the account shows, next week's rent and all.
        val correction = s.correction(savings, wanted = 100_000, atMillis = now)
        val corrected = s.copy(adjustments = listOf(correction))
        assertEquals(100_000L, corrected.balance(savings))
        assertEquals(15_000L, correction.differenceCents)
        // Held at its own moment, before next week's rent.
        assertEquals(95_000L, correction.beforeCents)
        assertEquals(110_000L, correction.afterCents)

        // A bill added later, dated between the correction and the rent, still counts.
        val coffee = Bill(id = 3, ledgerId = 1, type = BillType.EXPENSE, accountId = 1, amountCents = 500, currency = "AUD", atMillis = now + 1_000)
        assertEquals(99_500L, corrected.copy(bills = listOf(bought, rent, coffee)).balance(savings))

        // A second correction on top of the first reads as typed too.
        val again = corrected.correction(savings, wanted = 120_000, atMillis = now + 2_000)
        assertEquals(120_000L, corrected.copy(adjustments = listOf(correction, again)).balance(savings))
        assertEquals(20_000L, again.differenceCents)

        // With nothing dated later, it is what was typed.
        val plain = Snapshot(accounts = listOf(savings), bills = listOf(bought)).correction(savings, wanted = 90_000, atMillis = now)
        assertEquals(95_000L, plain.beforeCents)
        assertEquals(90_000L, plain.afterCents)
    }

    @Test
    fun aCorrectedAccountMovedToAnotherCurrencyReadsTheBalanceTyped() {
        // One pound is two dollars.
        val rates = listOf(CurrencyRate("GBP", 2.0))
        val wallet = Account(id = 1, name = "Wallet", currency = "AUD")
        fun bill(id: Long, at: Long, cents: Long, type: Int) =
            Bill(id = id, ledgerId = 1, type = type, accountId = 1, amountCents = cents, currency = "AUD", atMillis = at)
        val paid = bill(1, at = 1_000, cents = 50_000, type = BillType.INCOME)
        val spent = bill(2, at = 3_000, cents = 10_000, type = BillType.EXPENSE)
        val correction = BalanceAdjustment(id = 5, accountId = 1, atMillis = 2_000, beforeCents = 50_000, afterCents = 100_000)
        val s = Snapshot(accounts = listOf(wallet), bills = listOf(paid, spent), rates = rates, baseCurrency = "AUD", adjustments = listOf(correction))
        assertEquals(90_000L, s.balance(wallet))

        fun applied(change: com.xern.xrnwal.data.CurrencyChange) = s.copy(
            accounts = listOf(change.account),
            bills = s.bills.map { b -> change.bills.firstOrNull { it.id == b.id } ?: b },
            adjustments = change.adjustments,
        )

        // $900 is £450: the correction is converted with the rest, and nothing more is needed.
        val converted = s.changeCurrency(wallet, "GBP", wanted = 45_000, atMillis = 4_000)
        assertEquals(45_000L, applied(converted).balance(converted.account))
        assertEquals(listOf(correction.copy(beforeCents = 25_000, afterCents = 50_000)), converted.adjustments)

        // £500 typed with the change: a new correction makes it so.
        val typed = s.changeCurrency(wallet, "GBP", wanted = 50_000, atMillis = 4_000)
        assertEquals(50_000L, applied(typed).balance(typed.account))
        assertEquals(BalanceAdjustment(accountId = 1, atMillis = 4_000, beforeCents = 45_000, afterCents = 50_000), typed.adjustments.last())

        // Without a correction the opening balance carries it, as before: 600 kept as £600.
        val plain = Snapshot(accounts = listOf(wallet.copy(openingCents = 10_000)), bills = listOf(paid), rates = rates, baseCurrency = "AUD")
        val kept = plain.changeCurrency(wallet.copy(openingCents = 10_000), "GBP", wanted = 60_000, atMillis = 4_000)
        assertEquals(35_000L, kept.account.openingCents)
        assertEquals(emptyList<BalanceAdjustment>(), kept.adjustments)
    }

    @Test
    fun aBillAddedAgainTodayTakesTodaysRate() {
        // One US dollar was 1.40 last year and is 1.50 today.
        val s = Snapshot(
            accounts = listOf(Account(id = 1, name = "Bank", currency = "AUD")),
            rates = listOf(CurrencyRate("USD", 1.5), CurrencyRate("EUR", 1.6)),
            baseCurrency = "AUD",
        )
        val lastYear = Bill(
            id = 9, ledgerId = 1, type = BillType.EXPENSE, accountId = 1, amountCents = 10_000, currency = "USD",
            rate = 1.4, toAmountCents = 14_000, atMillis = 1_000, recurringId = 3,
        )
        val now = 2_000_000_000_000L
        val again = s.againToday(lastYear, now)
        assertEquals(1.5, again.rate, 0.0)
        assertEquals(15_000L, again.toAmountCents)
        assertEquals(15_000L, again.baseCents)
        assertEquals(listOf(0L, now, null), listOf(again.id, again.atMillis, again.recurringId))
        // A currency with no rate left here keeps the one it had, rather than counting one to one.
        assertEquals(1.2, s.againToday(lastYear.copy(currency = "GBP", rate = 1.2, toAmountCents = 12_000), now).rate, 0.0)
        // In the account's own currency nothing is fixed.
        assertNull(s.againToday(lastYear.copy(currency = "AUD", rate = 1.0, toAmountCents = null), now).toAmountCents)
    }

    @Test
    fun aDepositRaisesItsReceiveAccountOnly() {
        val into = Account(id = 1, name = "Savings", currency = "AUD")
        val other = Account(id = 2, name = "Cash", currency = "AUD")
        val foreign = Account(id = 3, name = "Abroad", currency = "USD", openingCents = 100)
        val plan = SavingsPlan(id = 7, name = "Trip", targetCents = 100000, currency = "AUD", startEpochDay = 0, accountId = 1)
        val abroad = plan.copy(id = 8, accountId = 3)
        val loose = plan.copy(id = 9, accountId = null)
        val s = Snapshot(
            accounts = listOf(into, other, foreign),
            plans = listOf(plan, abroad, loose),
            deposits = listOf(
                SavingsDeposit(planId = 7, amountCents = 2500, atMillis = 0),
                SavingsDeposit(planId = 7, amountCents = 500, atMillis = 0),
                SavingsDeposit(planId = 8, amountCents = 2000, atMillis = 0),
                SavingsDeposit(planId = 9, amountCents = 9900, atMillis = 0),
            ),
            rates = listOf(CurrencyRate("USD", 2.0, 0)),
        )
        assertEquals(3000L, s.balance(into))
        assertEquals(0L, s.balance(other))
        assertEquals(1100L, s.balance(foreign))
    }

    @Test
    fun widgetFiguresFollowTheHomeHeader() {
        val today = LocalDate.of(2026, 11, 6)
        fun bill(id: Long, date: LocalDate, type: Int, cents: Long) = Bill(
            id = id, ledgerId = 1, type = type, amountCents = cents, currency = "AUD",
            atMillis = date.atTime(9, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(),
        )
        val s = Snapshot(
            ledgers = listOf(Ledger(id = 1, name = "General", currency = "AUD")),
            bills = listOf(
                bill(1, today, BillType.EXPENSE, 1000),
                bill(2, today.minusDays(1), BillType.EXPENSE, 2000),
                bill(3, today.minusMonths(1), BillType.INCOME, 50000),
                bill(4, today.plusDays(1), BillType.EXPENSE, 700),
            ),
        )
        val settings = Settings(activeLedger = 1, baseCurrency = "AUD", includeFuture = false, carryover = true)
        val figures = WidgetFigures.of(s, settings, today)
        assertEquals(1000L, figures.today.expense)
        assertEquals(3000L, figures.month.expense)
        assertEquals(47000L, figures.balance)
        assertEquals("Nov 6", figures.dayName)
        val withFuture = WidgetFigures.of(s, settings.copy(includeFuture = true, carryover = false), today)
        assertEquals(3700L, withFuture.month.expense)
        assertEquals(-3700L, withFuture.balance)
    }

    @Test
    fun startDateNextMonthLabelsThePeriodAfterItsStart() {
        val rules = PeriodRules(startDay = 25, belonging = Belonging.END_MONTH)
        assertEquals("Start date next month", Belonging.END_MONTH.label)
        val range = rules.monthRange(YearMonth.of(2026, 11))
        assertEquals(LocalDate.of(2026, 10, 25), range.start)
        assertEquals(LocalDate.of(2026, 11, 24), range.endInclusive)
        assertEquals(YearMonth.of(2026, 12), rules.monthOf(LocalDate.of(2026, 11, 25)))
    }

    @Test
    fun widgetsShowMoneyOnlyWithoutAnAppLock() {
        val open = Settings()
        assertEquals(Fmt(open).money(123_456), WidgetFigures.moneyText(open)(123_456))

        val locks = listOf(open.copy(pinHash = "a"), open.copy(patternHash = "b"), open.copy(biometric = true))
        locks.forEach { assertEquals(WidgetFigures.HIDDEN, WidgetFigures.moneyText(it)(123_456)) }
    }

    @Test
    fun weeksAreNumberedWithTheirYearWhenItIsNotThisOne() {
        val rules = PeriodRules()
        val today = LocalDate.of(2026, 11, 6)
        assertEquals("Week 45", Period.Week(today).label(rules, today))
        assertEquals("Week 43", Period.Week(today.minusWeeks(2)).label(rules, today))
        assertEquals("Week 1", Period.Week(LocalDate.of(2025, 12, 30)).label(rules, today))
        assertEquals("Week 49 2025", Period.Week(LocalDate.of(2025, 12, 3)).label(rules, today))
    }

    @Test
    fun aWeekStartingOnSundayKeepsItsUsualNumber() {
        val sunday = PeriodRules(firstDayOfWeek = DayOfWeek.SUNDAY)
        assertEquals(45, Period.Week(LocalDate.of(2026, 11, 3)).number(sunday))
    }

    @Test
    fun dateSpansStayShort() {
        val today = LocalDate.of(2026, 11, 6)
        assertEquals("Oct 19 - 25", Dates.span(LocalDate.of(2026, 10, 19), LocalDate.of(2026, 10, 25), today))
        assertEquals("Sep 28 - Oct 4", Dates.span(LocalDate.of(2026, 9, 28), LocalDate.of(2026, 10, 4), today))
        assertEquals("Dec 29 - Jan 4, 2026", Dates.span(LocalDate.of(2025, 12, 29), LocalDate.of(2026, 1, 4), today))
        assertEquals("Dec 1 - 7, 2025", Dates.span(LocalDate.of(2025, 12, 1), LocalDate.of(2025, 12, 7), today))
    }

    @Test
    fun aRangeOfAYearOrMoreNamesBothYears() {
        // A custom range from one January to the next read "Jan 5 - 10, 2026", as if it were six days.
        val today = LocalDate.of(2026, 11, 6)
        assertEquals("Jan 5, 2025 - Jan 10, 2026", Dates.span(LocalDate.of(2025, 1, 5), LocalDate.of(2026, 1, 10), today))
        assertEquals("Jan 1, 2025 - Jan 1, 2026", Dates.span(LocalDate.of(2025, 1, 1), LocalDate.of(2026, 1, 1), today))
        assertEquals("Mar 1, 2024 - Nov 30, 2026", Dates.span(LocalDate.of(2024, 3, 1), LocalDate.of(2026, 11, 30), today))
        // Under a year apart, the end's year is enough.
        assertEquals("Jan 2 - Jan 1, 2026", Dates.span(LocalDate.of(2025, 1, 2), LocalDate.of(2026, 1, 1), today))
    }

    @Test
    fun accountsFindTheirLogoByName() {
        assertEquals(R.drawable.logo_commbank, accountLogo("CommonWealth"))
        assertEquals(R.drawable.logo_vietcombank, accountLogo("  Vietcombank "))
        assertEquals(R.drawable.logo_investment, accountLogo("Investment"))
        assertEquals(null, accountLogo("Rainy day"))
    }

    @Test
    fun periodsStepByTheirOwnSize() {
        assertEquals(Period.Week(LocalDate.of(2026, 10, 30)), Period.Week(LocalDate.of(2026, 11, 6)).shifted(-1))
        assertEquals(Period.Month(YearMonth.of(2026, 12)), Period.Month(YearMonth.of(2026, 11)).shifted(1))
        assertEquals(Period.Month(YearMonth.of(2025, 12)), Period.Month(YearMonth.of(2026, 1)).shifted(-1))
        assertEquals(Period.Year(2025), Period.Year(2026).shifted(-1))
        val tenDays = Period.Custom(LocalDate.of(2026, 3, 1), LocalDate.of(2026, 3, 10))
        assertEquals(Period.Custom(LocalDate.of(2026, 3, 11), LocalDate.of(2026, 3, 20)), tenDays.shifted(1))
        assertEquals(Period.Custom(LocalDate.of(2026, 2, 19), LocalDate.of(2026, 2, 28)), tenDays.shifted(-1))
    }

    @Test
    fun aRuleRecordsWhatIsDueButNothingOnceItsLedgerIsGone() {
        // 2026-11-01 is a Sunday.
        val weekly = Recurring(
            ledgerId = 2,
            type = BillType.EXPENSE,
            amountCents = 5000,
            currency = "AUD",
            startEpochDay = LocalDate.of(2026, 11, 1).toEpochDay(),
            repeatKind = RepeatKind.WEEKLY.name,
            repeatValue = 7,
            times = 0,
        )
        val now = LocalDate.of(2026, 11, 16).atTime(9, 0)
        val sundays = listOf(1, 8, 15).map { LocalDate.of(2026, 11, it).atTime(8, 0) }
        assertEquals(sundays, weekly.due(now, setOf(1L, 2L), emptySet()))
        assertEquals(sundays.drop(1), weekly.copy(generated = 1).due(now, setOf(2L), emptySet()))
        assertEquals(sundays.take(2), weekly.copy(times = 2).due(now, setOf(2L), emptySet()))
        // Its ledger was deleted: bills there would count in every total but show in no ledger.
        assertEquals(emptyList<java.time.LocalDateTime>(), weekly.due(now, setOf(1L), emptySet()))
    }

    @Test
    fun aRuleRecordsNothingWhileAnAccountItNamesIsGone() {
        // A monthly transfer out of a deleted account went on adding $100 a month to the other side,
        // money that left nowhere.
        val transfer = Recurring(
            ledgerId = 1,
            type = BillType.TRANSFER,
            accountId = 5,
            toAccountId = 6,
            amountCents = 10_000,
            currency = "AUD",
            startEpochDay = LocalDate.of(2026, 11, 1).toEpochDay(),
            repeatKind = RepeatKind.MONTHLY.name,
            repeatValue = 1,
            times = 0,
        )
        val now = LocalDate.of(2026, 12, 2).atTime(9, 0)
        val firsts = listOf(LocalDate.of(2026, 11, 1).atTime(8, 0), LocalDate.of(2026, 12, 1).atTime(8, 0))
        val none = emptyList<java.time.LocalDateTime>()
        assertEquals(firsts, transfer.due(now, setOf(1L), setOf(5L, 6L)))
        assertEquals("paying account deleted", none, transfer.due(now, setOf(1L), setOf(6L)))
        assertEquals("receiving account deleted", none, transfer.due(now, setOf(1L), setOf(5L)))
        val rent = transfer.copy(type = BillType.EXPENSE, categoryId = 3, toAccountId = null)
        assertEquals("an expense's account deleted", none, rent.due(now, setOf(1L), setOf(6L)))
        assertEquals("an expense on no account", firsts, rent.copy(accountId = null).due(now, setOf(1L), emptySet()))
        // Its rows name the account that is gone.
        val s = Snapshot(accounts = listOf(Account(id = 6, name = "Savings ")))
        assertEquals("Deleted", s.accountName(5))
        assertEquals("Savings", s.accountName(6))
        assertNull(s.accountName(null))
        assertTrue(transfer.accountGone(s.accountById.keys))
        assertFalse(rent.copy(accountId = 6).accountGone(s.accountById.keys))
    }

    @Test
    fun aRuleValuesItsBillWithTheRatesItIsGiven() {
        val rent = Recurring(
            id = 4,
            ledgerId = 2,
            type = BillType.EXPENSE,
            amountCents = 500_000_000,
            currency = "VND",
            startEpochDay = LocalDate.of(2026, 11, 1).toEpochDay(),
            note = "Rent",
            inBudget = false,
        )
        val at = LocalDate.of(2026, 11, 1).atTime(8, 0)
        val bill = rent.billAt(at, "AUD", listOf(CurrencyRate("USD", 1.5), CurrencyRate("VND", 0.00006)), emptyList())
        assertEquals(0.00006, bill.rate, 0.0)
        // 5,000,000 dong is 300 dollars. At one to one, as an unloaded snapshot has it, it was 5,000,000 dollars.
        assertEquals(30_000L, bill.baseCents)
        assertEquals(listOf(4L, at, "Rent", false), listOf(bill.recurringId, bill.dateTime, bill.note, bill.inBudget))
        assertEquals(1.0, rent.billAt(at, "VND", listOf(CurrencyRate("AUD", 16_500.0)), emptyList()).rate, 0.0)
    }

    @Test
    fun aBillIntoAnAccountInAnotherCurrencyKeepsWhatItPutThereWhenRatesChange() {
        val cash = Account(id = 1, name = "Cash", currency = "AUD")
        val dong = Account(id = 2, name = "Vietcombank", currency = "VND")
        val card = Account(id = 3, name = "US card", currency = "USD")
        val then = Snapshot(
            accounts = listOf(cash, dong, card),
            rates = listOf(CurrencyRate("VND", 0.00006), CurrencyRate("USD", 1.5)),
        )
        // A$100 sent home, landing as 1,666,666.67 dong at the rate of the day.
        val sent = Bill(
            id = 1, ledgerId = 1, type = BillType.TRANSFER, accountId = 1, toAccountId = 2,
            amountCents = 10_000, currency = "AUD", atMillis = 0,
        )
        // A$30 of shopping paid from the dong account.
        val spent = Bill(id = 2, ledgerId = 1, type = BillType.EXPENSE, accountId = 2, amountCents = 3_000, currency = "AUD", atMillis = 0)
        val saved = listOf(sent, spent).map { it.copy(toAmountCents = then.fixedAmount(it)) }
        assertEquals(listOf(166_666_667L, 50_000_000L), saved.map { it.toAmountCents })
        assertEquals(116_666_667L, then.copy(bills = saved).balance(dong))
        // The dong weakens and the rates are refreshed. What landed in the account stays as it was.
        val now = then.copy(bills = saved, rates = listOf(CurrencyRate("VND", 0.00005), CurrencyRate("USD", 1.5)))
        assertEquals(116_666_667L, now.balance(dong))
        assertEquals(-10_000L, now.balance(cash))
        // Nothing to fix within one currency.
        assertNull(now.fixedAmount(spent.copy(accountId = 1)))

        // Edited, it keeps the rate it was recorded at: unchanged, or scaled with its amount.
        assertEquals(166_666_667L, now.fixedAmount(saved[0].copy(note = "Mum"), before = saved[0]))
        assertEquals(333_333_334L, now.fixedAmount(saved[0].copy(amountCents = 20_000), before = saved[0]))
        // Into another account, it is worked out again for that one, at today's rate.
        assertEquals(2_000L, now.fixedAmount(saved[1].copy(accountId = 3), before = saved[1]))
        assertNull(now.fixedAmount(saved[1].copy(accountId = 1), before = saved[1]))

        // The account changes currency: what it holds is re-expressed, as its balance is, at today's rates.
        val inDollars = now.fixedAmountsIn(dong, "USD")
        assertEquals(listOf(1L to 5_556L, 2L to 1_667L), inDollars.map { it.id to it.toAmountCents })
        assertEquals(listOf(null, null), now.fixedAmountsIn(dong, "AUD").map { it.toAmountCents })
        assertEquals(emptyList<Bill>(), now.fixedAmountsIn(cash, "USD"))

        // A recurring transfer home is fixed as it is recorded.
        val monthly = Recurring(
            ledgerId = 1, type = BillType.TRANSFER, accountId = 1, toAccountId = 2, amountCents = 10_000, currency = "AUD",
            startEpochDay = LocalDate.of(2026, 11, 1).toEpochDay(),
        )
        val recorded = monthly.billAt(LocalDate.of(2026, 11, 1).atTime(8, 0), "AUD", now.rates, now.accounts)
        assertEquals(200_000_000L, recorded.toAmountCents)
    }

    @Test
    fun swappingATransfersAccountsTakesItsCurrencyAndFixedAmountAcross() {
        val cash = Account(id = 1, name = "Cash", currency = "AUD")
        val dong = Account(id = 2, name = "Vietcombank", currency = "VND")
        val card = Account(id = 3, name = "US card", currency = "USD")
        val then = Snapshot(
            accounts = listOf(cash, dong, card),
            rates = listOf(CurrencyRate("VND", 0.00006), CurrencyRate("USD", 1.5)),
        )
        // A$100 and a A$2 fee typed from Cash to the dong account, which gets 1,666,666.67 dong.
        val typed = Bill(
            id = 1, ledgerId = 1, type = BillType.TRANSFER, accountId = 1, toAccountId = 2,
            amountCents = 10_000, feeCents = 200, currency = "AUD", atMillis = 0,
        ).let { it.copy(toAmountCents = then.fixedAmount(it)) }
        assertEquals(166_666_667L, typed.toAmountCents)

        // Swapped, it is paid in dong, the dong having no cents, and the A$100 is what Cash gets.
        val turned = then.swapped(typed)
        assertEquals(listOf(2L, 1L, "VND"), listOf(turned.accountId, turned.toAccountId, turned.currency))
        assertEquals(listOf(166_666_700L, 3_333_300L, 10_000L), listOf(turned.amountCents, turned.feeCents, turned.toAmountCents))
        assertEquals(10_000L, turned.baseCents)
        // Saved as the page saves it, it keeps that exchange.
        val saved = turned.copy(toAmountCents = then.fixedAmount(turned, before = turned))
        assertEquals(10_000L, saved.toAmountCents)
        // The dong weakens. Neither side moves: the paying one is in its own currency, the other fixed.
        val now = then.copy(bills = listOf(saved), rates = listOf(CurrencyRate("VND", 0.00005), CurrencyRate("USD", 1.5)))
        assertEquals(-170_000_000L, now.balance(dong))
        assertEquals(10_000L, now.balance(cash))

        // Swapped back, it is the bill that was typed, with the dong as rounded.
        val back = now.swapped(saved)
        assertEquals(listOf(1L, 2L, "AUD", 1.0), listOf(back.accountId, back.toAccountId, back.currency, back.rate))
        assertEquals(listOf(10_000L, 200L, 166_666_700L), listOf(back.amountCents, back.feeCents, back.toAmountCents))

        // A bill saved earlier swaps at the exchange it was fixed at, not today's.
        assertEquals(166_666_700L, now.swapped(typed).amountCents)
        // Before an amount is typed, only the currency moves.
        val empty = now.swapped(typed.copy(amountCents = 0, feeCents = 0, toAmountCents = null))
        assertEquals(listOf(0L, 0L, "VND", 0.00005), listOf(empty.amountCents, empty.feeCents, empty.currency, empty.rate))
        // Typed in a third currency, the currency is the one chosen: only the accounts swap.
        val dollars = now.swapped(typed.copy(currency = "USD", rate = 1.5, toAmountCents = null))
        assertEquals(listOf(2L, 1L, "USD", 10_000L), listOf(dollars.accountId, dollars.toAccountId, dollars.currency, dollars.amountCents))
        // Within one currency nothing but the accounts changes.
        val home = now.copy(accounts = listOf(cash, cash.copy(id = 4, name = "Savings")))
        assertEquals(typed.copy(accountId = 4, toAccountId = 1, toAmountCents = null), home.swapped(typed.copy(toAccountId = 4, toAmountCents = null)))
    }

    @Test
    fun aSavingsDepositMovesMoneyOutOfThePayingAccount() {
        // A deposit raised the plan's receive account and nothing went down, so net assets grew by
        // every deposit.
        val everyday = Account(id = 1, name = "Everyday", currency = "AUD")
        val saver = Account(id = 2, name = "Saver", currency = "AUD")
        val holiday = SavingsPlan(id = 1, name = "Holiday", targetCents = 100_000, currency = "AUD", startEpochDay = 0, accountId = 2)
        assertTrue(holiday.needsPayingAccount)
        // One from before deposits came out of an account stays as it was: into Saver, out of nothing.
        val before = SavingsDeposit(id = 1, planId = 1, amountCents = 10_000, atMillis = 1_000)
        val paying = holiday.copy(fromAccountId = 1)
        assertFalse(paying.needsPayingAccount)
        val made = paying.deposit(5_000, atMillis = 2_000)
        assertEquals(SavingsDeposit(planId = 1, amountCents = 5_000, atMillis = 2_000, fromAccountId = 1), made)
        val s = Snapshot(accounts = listOf(everyday, saver), plans = listOf(paying), deposits = listOf(before, made.copy(id = 2)))
        assertEquals(15_000L, s.balance(saver))
        assertEquals(-5_000L, s.balance(everyday))
        assertEquals(5_000L, s.depositsOutOf(everyday))
        assertEquals(0L, s.depositsOutOf(saver))
        // Net assets grew by the old deposit only: the new one moved money.
        assertEquals(10_000L, s.netAssets().net)

        // A correction counts what goes out after it, as it counts what comes in.
        val correction = s.correction(everyday, 20_000, atMillis = 1_500)
        assertEquals(25_000L, correction.afterCents)
        assertEquals(20_000L, s.copy(adjustments = listOf(correction)).balance(everyday))
        // One made after the deposit already holds it.
        assertEquals(20_000L, s.copy(adjustments = listOf(s.correction(everyday, 20_000, atMillis = 2_500))).balance(everyday))

        // A plan in another currency takes the paying account's own, at today's rate, as it adds to the receive one.
        val dollars = s.copy(plans = listOf(paying.copy(currency = "USD")), rates = listOf(CurrencyRate("USD", 1.5)))
        assertEquals(-7_500L, dollars.balance(everyday))
        // A plan into no account needs no paying account: its deposits are a tally.
        assertFalse(holiday.copy(accountId = null).needsPayingAccount)
    }

    @Test
    fun theDatabaseUpgradeAddsTheColumnsTheNewSchemaHas() {
        // Room checks the tables against the schema after an upgrade and stops the app on a mismatch.
        val run = mutableListOf<String>()
        val db = java.lang.reflect.Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SupportSQLiteDatabase::class.java)) { _, method, args ->
            if (method.name == "execSQL") run += args[0] as String
            null
        } as SupportSQLiteDatabase
        AppDatabase.ADD_DEPOSIT_ACCOUNTS.migrate(db)
        assertEquals(
            listOf("ALTER TABLE `SavingsPlan` ADD COLUMN `fromAccountId` INTEGER", "ALTER TABLE `SavingsDeposit` ADD COLUMN `fromAccountId` INTEGER"),
            run,
        )
        val schema = kotlinx.serialization.json.Json.parseToJsonElement(File("schemas/com.xern.xrnwal.data.AppDatabase/6.json").readText())
        val entities = schema.jsonObject["database"]!!.jsonObject["entities"]!!.jsonArray.map { it.jsonObject }
        for (table in listOf("SavingsPlan", "SavingsDeposit")) {
            val fields = entities.single { it["tableName"]!!.jsonPrimitive.content == table }["fields"]!!.jsonArray.map { it.jsonObject }
            val column = fields.single { it["columnName"]!!.jsonPrimitive.content == "fromAccountId" }
            assertEquals(table, "INTEGER", column["affinity"]!!.jsonPrimitive.content)
            assertEquals(table, "false", column["notNull"]?.jsonPrimitive?.content ?: "false")
        }
    }

    @Test
    fun aRefreshedRateThatIsNotAPositiveNumberIsLeftOut() {
        // As open.er-api.com answers: how much of each currency one Australian dollar buys.
        val body = """{"result":"success","base_code":"AUD","rates":{"AUD":1,"USD":0.65,"VND":16500,""" +
            """"ZERO":0,"BELOW":-2,"TINY":1e-320,"HUGE":1e400}}"""
        val rates = MarketRates.parse(body) ?: emptyMap()
        assertEquals(setOf("AUD", "USD", "VND"), rates.keys)
        assertEquals(1.0 / 16500, rates["VND"] ?: 0.0, 1e-15)
        assertEquals(1.0, rates["AUD"] ?: 0.0, 0.0)
        // One rate written as text loses only itself, not the whole refresh.
        assertEquals(setOf("USD"), MarketRates.parse("""{"rates":{"USD":0.65,"VND":"16500"}}""")?.keys)
        assertNull(MarketRates.parse("""{"result":"error","error-type":"unsupported-code"}"""))
        assertNull(MarketRates.parse("""{"rates":{"ZERO":0}}"""))
    }

    @Test
    fun photosNoBillNamesAreClearedOutOnceADayOld() {
        val now = 1_800_000_000_000L
        fun photo(name: String, ageMillis: Long) =
            folder.newFile(name).apply { writeBytes(byteArrayOf(1)); setLastModified(now - ageMillis) }
        val day = 24 * 60 * 60 * 1000L
        val named = photo("named.jpg", 30 * day)
        val shared = photo("shared.jpg", 30 * day)
        val deleted = photo("deleted.jpg", 30 * day)
        val picked = photo("picked.jpg", 60_000)
        val receipt = bill(LocalDate.of(2026, 11, 2), 1200)
        val bills = listOf(
            receipt.copy(id = 1, photo = named.absolutePath),
            // Add again for today copies the bill, photo and all, so two bills can name one file.
            receipt.copy(id = 2, photo = shared.absolutePath),
            receipt.copy(id = 3, photo = shared.absolutePath),
        )
        assertEquals(listOf("deleted.jpg"), PhotoFiles.sweep(folder.root, bills, now))
        assertFalse(deleted.exists())
        // Just picked for a bill not saved yet.
        assertTrue(picked.exists())
        assertTrue(named.exists() && shared.exists())
        assertEquals(emptyList<String>(), PhotoFiles.sweep(File(folder.root, "none yet"), bills, now))
    }

    @Test
    fun aRuleFindsBillsAlreadyRecordedForItsDates() {
        val rule = Recurring(
            ledgerId = 1,
            type = BillType.EXPENSE,
            categoryId = 5,
            accountId = 2,
            amountCents = 21000,
            currency = "AUD",
            note = "Rent",
            startEpochDay = LocalDate.of(2026, 5, 24).toEpochDay(),
            repeatKind = RepeatKind.WEEKLY.name,
            repeatValue = 7,
            minuteOfDay = 0,
            times = 3,
        )
        fun bill(date: LocalDate, id: Long, change: (Bill) -> Bill = { it }) = change(
            Bill(
                id = id,
                ledgerId = 1,
                type = BillType.EXPENSE,
                categoryId = 5,
                accountId = 2,
                amountCents = 21000,
                currency = "AUD",
                note = "Rent",
                atMillis = BillCsv.millisOf(date.atStartOfDay()),
            ),
        )
        val sunday = LocalDate.of(2026, 5, 24)
        val found = rule.existingBills(
            listOf(
                bill(sunday, 1),
                bill(sunday, 2),
                bill(sunday.plusWeeks(1), 3) { it.copy(note = "Other") },
                bill(sunday.plusWeeks(1), 4) { it.copy(recurringId = 9) },
                bill(sunday.plusDays(1), 5),
                bill(sunday.plusWeeks(2), 6),
                bill(sunday.plusWeeks(3), 7),
            ),
            rule.dates(0, 3),
            otherRules = setOf(9L),
        )
        assertEquals(mapOf(sunday to 1L, sunday.plusWeeks(2) to 6L), found.mapValues { it.value.id })
        val leftBehind = bill(sunday.plusWeeks(1), 8) { it.copy(recurringId = 9) }
        assertEquals(listOf(8L), rule.existingBills(listOf(leftBehind), rule.dates(0, 3), emptySet()).values.map { it.id })
        val drifted = rule.existingBills(
            listOf(
                bill(sunday, 10),
                bill(sunday.plusDays(1), 11),
                bill(sunday.plusWeeks(1).minusDays(1), 12) { it.copy(accountId = 3) },
            ),
            rule.dates(0, 3),
            emptySet(),
        )
        assertEquals(mapOf(sunday to 10L, sunday.plusWeeks(1) to 12L), drifted.mapValues { it.value.id })
        val transfer = rule.copy(type = BillType.TRANSFER)
        val otherAccount = bill(sunday, 13) { it.copy(type = BillType.TRANSFER, accountId = 3) }
        assertEquals(emptyMap<LocalDate, Bill>(), transfer.existingBills(listOf(otherAccount), rule.dates(0, 1), emptySet()))
        assertEquals(listOf(sunday.plusWeeks(2), sunday.plusWeeks(3)), rule.dates(2, 4))
    }
}
