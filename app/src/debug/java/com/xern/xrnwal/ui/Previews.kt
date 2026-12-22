package com.xern.xrnwal.ui

import android.content.SharedPreferences
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.rememberNavController
import androidx.room.Room
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.AppDatabase
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillTemplate
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Draft
import com.xern.xrnwal.data.DraftState
import com.xern.xrnwal.data.Shop
import com.xern.xrnwal.data.Recurring
import com.xern.xrnwal.domain.RepeatKind
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Budget
import com.xern.xrnwal.data.Insights
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.LastEntry
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Repository
import com.xern.xrnwal.data.SavingsDeposit
import com.xern.xrnwal.data.SavingsPlan
import com.xern.xrnwal.data.Seed
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.AppChoice
import com.xern.xrnwal.data.NoticeSettings
import com.xern.xrnwal.data.NoticeStore
import com.xern.xrnwal.data.SettingsStore
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.SyncStatus
import com.xern.xrnwal.data.timesOn
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.SavingsType
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.util.Random

// Made-up data for drawing the pages without a phone: android preview render "?:app"
// --fqn=com.xern.xrnwal.ui.PreviewsKt.<Name>. Nothing here is anyone's real money.

private val today: LocalDate = LocalDate.now()
private val zone: ZoneId = ZoneId.systemDefault()

private const val CASH = 1L
private const val EVERYDAY = 2L
private const val CREDIT = 3L
private const val SAVER = 4L

private val sampleAccounts = listOf(
    Account(id = CASH, name = "Cash", icon = "💵", color = 0xFF4CAF50, openingCents = 18_000, sort = 0),
    Account(id = EVERYDAY, name = "Everyday", icon = "💳", color = 0xFF7C83FD, openingCents = 240_000, sort = 1),
    Account(id = CREDIT, name = "Credit card", kind = AccountKind.CREDIT, icon = "💳", color = 0xFFFF9800, sort = 2),
    Account(id = SAVER, name = "Saver", icon = "🐖", color = 0xFFD94CB5, openingCents = 900_000, sort = 3),
)

/** The seeded categories, numbered as a fresh install numbers them: expenses 1 to 20, income 21 on. */
private val sampleCategories: List<Category> =
    Seed.expenseCategories.mapIndexed { i, (name, icon) -> Category(id = i + 1L, type = BillType.EXPENSE, name = name, icon = icon, sort = i) } +
        Seed.incomeCategories.mapIndexed { i, (name, icon) -> Category(id = 21L + i, type = BillType.INCOME, name = name, icon = icon, sort = i) }

private fun categoryId(name: String, type: Int = BillType.EXPENSE): Long =
    sampleCategories.first { it.name == name && it.type == type }.id

/** Fourteen months of an ordinary student-and-job budget, the same every time it's drawn. */
private val sampleBills: List<Bill> = run {
    val random = Random(7)
    val bills = mutableListOf<Bill>()
    var id = 1L
    fun add(day: LocalDate, hour: Int, type: Int, category: String, cents: Long, account: Long, note: String = "", rule: Long? = null) {
        val at = day.atTime(LocalTime.of(hour, random.nextInt(60))).atZone(zone).toInstant().toEpochMilli()
        val categoryType = if (type == BillType.INCOME) BillType.INCOME else BillType.EXPENSE
        bills += Bill(
            id = id++, ledgerId = 1, type = type, categoryId = categoryId(category, categoryType), accountId = account,
            amountCents = cents, currency = "AUD", note = note, atMillis = at, recurringId = rule,
        )
    }
    fun between(low: Int, high: Int): Long = (low + random.nextInt(high - low + 1)) * 100L + random.nextInt(100)
    val start = YearMonth.from(today).minusMonths(13).atDay(1)
    var day = start
    while (day <= today) {
        val weekend = day.dayOfWeek == DayOfWeek.SATURDAY || day.dayOfWeek == DayOfWeek.SUNDAY
        val winter = day.monthValue in 6..8
        if (random.nextInt(100) < 75) add(day, 12, BillType.EXPENSE, "Food", between(9, 26), if (random.nextInt(5) == 0) CASH else EVERYDAY, listOf("Lunch", "Sushi train", "Pho", "Coles", "Woolworths")[random.nextInt(5)])
        if (random.nextInt(100) < 35) add(day, 19, BillType.EXPENSE, "Food", between(14, 48), EVERYDAY, listOf("Dinner", "Thai", "Ramen")[random.nextInt(3)])
        if (!weekend && random.nextInt(100) < 85) add(day, 8, BillType.EXPENSE, "Trans", between(3, 5), EVERYDAY, "Opal")
        if (random.nextInt(100) < 25) add(day, 15, BillType.EXPENSE, "Snacks", between(2, 8), CASH)
        if ((day.dayOfWeek == DayOfWeek.FRIDAY || day.dayOfWeek == DayOfWeek.SATURDAY) && random.nextInt(100) < 55) add(day, 21, BillType.EXPENSE, "Drink", between(12, 55), CREDIT, "Bar")
        if (weekend && random.nextInt(100) < 30) add(day, 16, BillType.EXPENSE, "Fun", between(18, 70), CREDIT, listOf("Cinema", "Bowling", "Concert")[random.nextInt(3)])
        if (day.dayOfWeek == DayOfWeek.SUNDAY) add(day, 11, BillType.EXPENSE, "Daily nes.", between(22, 64), EVERYDAY, "Groceries")
        if (random.nextInt(100) < 4) add(day, 17, BillType.EXPENSE, "Health", between(20, 90), EVERYDAY, "Pharmacy")
        if (random.nextInt(100) < (if (winter) 6 else 3)) add(day, 14, BillType.EXPENSE, "Clothing", between(30, 140), CREDIT)
        if (random.nextInt(100) < 3) add(day, 13, BillType.EXPENSE, "Education", between(25, 95), EVERYDAY, "Textbook")
        when (day.dayOfMonth) {
            1 -> add(day, 9, BillType.EXPENSE, "Rent", 165_000, EVERYDAY, "Rent", rule = 1)
            3 -> add(day, 7, BillType.EXPENSE, "Membership", 5_500, CREDIT, "Gym", rule = 2)
            12 -> add(day, 20, BillType.EXPENSE, "Gaming", 1_499, CREDIT, "Game pass", rule = 3)
            18 -> add(day, 10, BillType.EXPENSE, "Digital", 1_299, CREDIT, "Music", rule = 4)
            20 -> if (random.nextInt(3) == 0) add(day, 18, BillType.INCOME, "Side job", between(250, 600), EVERYDAY, "Tutoring")
        }
        if ((day.monthValue == 2 || day.monthValue == 7) && day.dayOfMonth == 15) add(day, 10, BillType.EXPENSE, "Education", 128_000, EVERYDAY, "Semester fees")
        if (day.dayOfWeek == DayOfWeek.THURSDAY && java.time.temporal.ChronoUnit.WEEKS.between(start, day) % 2 == 0L) {
            add(day, 6, BillType.INCOME, "Salary", 235_000, EVERYDAY, "Pay", rule = 5)
        }
        if (day.monthValue == 12 && day.dayOfMonth == 19) add(day, 9, BillType.INCOME, "Bonus", 150_000, EVERYDAY)
        if (day.monthValue % 3 == 0 && day.dayOfMonth == 28) add(day, 9, BillType.INCOME, "Dividend", between(90, 160), SAVER)
        day = day.plusDays(1)
    }
    // Next month's rent, already entered on the card it's always paid from: the newest bill by date.
    add(YearMonth.from(today).plusMonths(1).atDay(1), 9, BillType.EXPENSE, "Rent", 165_000, EVERYDAY, "Rent")
    // The bill entered last, on the credit card, for yesterday.
    add(today.minusDays(1), 13, BillType.EXPENSE, "Fun", 3_200, CREDIT, "Mini golf")
    bills.sortedWith(compareByDescending<Bill> { it.atMillis }.thenByDescending { it.id })
}

internal val sampleSnapshot = Snapshot(
    ledgers = listOf(Ledger(id = 1, name = "General")),
    accounts = sampleAccounts,
    categories = sampleCategories,
    bills = sampleBills,
    budgets = listOf(Budget(id = 1, amountCents = 380_000)),
)

internal val sampleSettings = Settings(welcomeSeen = true)

/** SharedPreferences held in memory, for a settings store nothing is saved from. */
private class PreviewPrefs : SharedPreferences {
    private val values = mutableMapOf<String, Any?>()
    override fun getAll(): Map<String, *> = values
    override fun getString(key: String, defValue: String?) = values[key] as? String ?: defValue
    override fun getStringSet(key: String, defValues: Set<String>?) = defValues
    override fun getInt(key: String, defValue: Int) = values[key] as? Int ?: defValue
    override fun getLong(key: String, defValue: Long) = values[key] as? Long ?: defValue
    override fun getFloat(key: String, defValue: Float) = values[key] as? Float ?: defValue
    override fun getBoolean(key: String, defValue: Boolean) = values[key] as? Boolean ?: defValue
    override fun contains(key: String) = key in values
    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) = Unit
    override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
        override fun putString(key: String, value: String?) = apply { values[key] = value }
        override fun putStringSet(key: String, values: Set<String>?) = this
        override fun putInt(key: String, value: Int) = apply { values[key] = value }
        override fun putLong(key: String, value: Long) = apply { values[key] = value }
        override fun putFloat(key: String, value: Float) = apply { values[key] = value }
        override fun putBoolean(key: String, value: Boolean) = apply { values[key] = value }
        override fun remove(key: String) = apply { values.remove(key) }
        override fun clear() = apply { values.clear() }
        override fun commit() = true
        override fun apply() = Unit
    }
}

/**
 * A page drawn from [snapshot] and [settings]. The repository is there only because some pages ask
 * for one; its scope is already over, so it never opens its database.
 */
@Composable
internal fun Frame(
    settings: Settings = sampleSettings,
    snapshot: Snapshot = sampleSnapshot,
    period: Period? = null,
    lastEntry: LastEntry? = null,
    notices: NoticeSettings = NoticeSettings(),
    content: @Composable () -> Unit,
) {
    val context = LocalContext.current
    val nav = rememberNavController()
    val repo = remember {
        val stopped = CoroutineScope(Job().apply { cancel() })
        Repository(context, Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build(), SettingsStore(PreviewPrefs()), NoticeStore(PreviewPrefs()).apply { update { notices } }, stopped)
    }
    val ui = remember {
        AppUi(today, settings.periodRules).also {
            if (period != null) it.reportPeriod = period
            it.lastEntry = lastEntry
        }
    }
    val undo = remember { BillUndo(repo, CoroutineScope(Job().apply { cancel() })) }
    WalletTheme(settings) {
        CompositionLocalProvider(
            LocalFixedData provides FixedData(snapshot, settings),
            LocalRepo provides repo,
            LocalNav provides nav,
            LocalAppUi provides ui,
            LocalBillUndo provides undo,
        ) {
            Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) { content() }
        }
    }
}

private val thisMonth: Period get() = Period.Month(YearMonth.from(today))

@Preview(name = "Reports month", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsMonthPreview() = Frame(period = thisMonth) { ReportsScreen() }

@Preview(name = "Reports year", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsYearPreview() = Frame(period = Period.Year(today.year)) { ReportsScreen() }

@Preview(name = "Reports 90 days", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsCustomPreview() = Frame(period = Period.Custom(today.minusDays(89), today)) { ReportsScreen() }

private val scrolled = sampleSettings.copy(trendScroll = true)

@Preview(name = "Reports month scrolling", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsMonthScrollPreview() = Frame(settings = scrolled, period = thisMonth) { ReportsScreen() }

@Preview(name = "Reports year scrolling", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsYearScrollPreview() = Frame(settings = scrolled, period = Period.Year(today.year)) { ReportsScreen() }

@Preview(name = "Reports 90 days scrolling", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsCustomScrollPreview() = Frame(settings = scrolled, period = Period.Custom(today.minusDays(89), today)) { ReportsScreen() }

@Preview(name = "Reports 365 days", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsLongPreview() = Frame(period = Period.Custom(today.minusDays(364), today)) { ReportsScreen() }

@Preview(name = "Reports month light", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsMonthLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), period = thisMonth) { ReportsScreen() }

@Preview(name = "Add bill", widthDp = 393, heightDp = 873)
@Composable
fun AddBillPreview() = Frame { BillEditScreen(0, NO_DATE, BillType.EXPENSE) }

@Preview(name = "Add bill light", widthDp = 393, heightDp = 873)
@Composable
fun AddBillLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT)) { BillEditScreen(0, NO_DATE, BillType.EXPENSE) }

@Preview(name = "Welcome", widthDp = 393, heightDp = 873)
@Composable
fun WelcomePreview() = Frame(snapshot = Snapshot(ledgers = sampleSnapshot.ledgers, accounts = sampleAccounts.take(1), categories = sampleCategories)) { WelcomeScreen() }

/** The twelve-month cards on their own, as they sit below the ranking on Reports. */
@Composable
private fun TwelveMonths(period: Period) {
    val rules = sampleSettings.periodRules
    val range = period.range(rules)
    val months = Insights.window(period, range, rules)
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        FlowCard(Insights.flows(sampleBills, months, rules, sampleSnapshot.allocations), months.last())
        MixCard(Insights.mix(sampleSnapshot, sampleBills, months, rules), months, months.last())
    }
}

@Preview(name = "Twelve months", widthDp = 393, heightDp = 900)
@Composable
fun TwelveMonthsPreview() = Frame { TwelveMonths(thisMonth) }

@Preview(name = "Twelve months light", widthDp = 393, heightDp = 900)
@Composable
fun TwelveMonthsLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT)) { TwelveMonths(thisMonth) }

/** The four drawings that used to be too dark for their circle, among some ordinary ones. */
@Composable
private fun CategoryIcons() {
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        listOf(listOf("🎓", "🎵", "🐾", "🔌", "🍗"), listOf("🎬", "🎮", "📷", "🏠", "💊")).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) { row.forEach { Bubble(it, 58.dp) } }
        }
    }
}

@Preview(name = "Category icons", widthDp = 393, heightDp = 170)
@Composable
fun CategoryIconsPreview() = Frame { CategoryIcons() }

@Preview(name = "Category icons light", widthDp = 393, heightDp = 170)
@Composable
fun CategoryIconsLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT)) { CategoryIcons() }

/** Calendar with months starting on the 25th: the page is the accounting month, the 25th to the 24th. */
@Preview(name = "Calendar from the 25th", widthDp = 393, heightDp = 1100)
@Composable
fun CalendarStartDayPreview() = Frame(settings = sampleSettings.copy(startDay = 25)) { CalendarScreen() }

private val samplePlan = SavingsPlan(
    id = 1, type = SavingsType.FLEXIBLE.name, name = "Holiday", icon = "🏖️", targetCents = 300_000, currency = "AUD",
    startEpochDay = today.minusMonths(2).toEpochDay(), accountId = SAVER, fromAccountId = EVERYDAY,
)

private val planSnapshot = sampleSnapshot.copy(
    plans = listOf(samplePlan),
    deposits = listOf(
        // One from before deposits came out of an account, and two out of Everyday.
        SavingsDeposit(id = 1, planId = 1, amountCents = 40_000, atMillis = today.minusDays(40).atTime(9, 0).atZone(zone).toInstant().toEpochMilli()),
        SavingsDeposit(id = 2, planId = 1, amountCents = 25_000, atMillis = today.minusDays(12).atTime(9, 0).atZone(zone).toInstant().toEpochMilli(), fromAccountId = EVERYDAY),
        SavingsDeposit(id = 3, planId = 1, amountCents = 25_000, atMillis = today.minusDays(2).atTime(9, 0).atZone(zone).toInstant().toEpochMilli(), fromAccountId = EVERYDAY),
    ),
)

@Preview(name = "Savings plan", widthDp = 393, heightDp = 900)
@Composable
fun SavingsPlanPreview() = Frame(snapshot = planSnapshot) { SavingsDetailScreen(1) }

@Preview(name = "Paying account", widthDp = 393, heightDp = 700)
@Composable
fun PayingAccountPreview() = Frame(snapshot = planSnapshot) { AccountDetailScreen(EVERYDAY) }

@Preview(name = "Home server, device login", widthDp = 393, heightDp = 520)
@Composable
fun ServerRowsPreview() = Frame {
    Column(Modifier.padding(16.dp)) {
        ServerRows(
            SyncStatus(address = "https://home.example/xrnwal", user = "alex", syncedAt = 1_764_700_000_000, device = true),
            onAuto = {}, onPhotos = {}, onDeviceLogin = {}, onEarlier = {}, onDisconnect = {},
        )
    }
}

/** Every launcher colour as the family tile, to hold against docs/icon.svg. */
@Preview(name = "App tiles", widthDp = 393, heightDp = 220)
@Composable
fun AppTilesPreview() = Frame {
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        AppIcons.choices.chunked(4).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) { row.forEach { AppTile(76.dp, choice = it) } }
        }
    }
}

private const val DONG = 5L

/** Templates of everyday bills, a dong wallet, and rules with bills due in the coming week. */
private val templateSnapshot = sampleSnapshot.copy(
    accounts = sampleAccounts + Account(id = DONG, name = "Dong wallet", icon = "👛", color = 0xFFE53935, currency = "VND", openingCents = 500_000_000, sort = 4),
    rates = listOf(CurrencyRate("VND", 0.0000574739)),
    templates = listOf(
        BillTemplate(id = 1, type = BillType.EXPENSE, categoryId = categoryId("Food"), accountId = EVERYDAY, amountCents = 550, currency = "AUD", note = "Coffee", sort = 0),
        BillTemplate(id = 2, type = BillType.EXPENSE, categoryId = categoryId("Trans"), accountId = EVERYDAY, amountCents = 420, currency = "AUD", note = "Opal", sort = 1),
        BillTemplate(id = 3, type = BillType.TRANSFER, accountId = EVERYDAY, toAccountId = SAVER, amountCents = 20_000, currency = "AUD", sort = 2),
        BillTemplate(id = 4, type = BillType.EXPENSE, categoryId = categoryId("Food"), accountId = DONG, amountCents = 170_000_000, currency = "VND", note = "Dinner", sort = 3),
    ),
    recurring = run {
        fun rule(id: Long, category: String, cents: Long, kind: RepeatKind, value: Int, note: String, type: Int = BillType.EXPENSE) = Recurring(
            id = id, ledgerId = 1, type = type, categoryId = categoryId(category, type), accountId = if (id == 2L) CREDIT else EVERYDAY,
            amountCents = cents, currency = "AUD", note = note, startEpochDay = today.plusDays(1).toEpochDay(), repeatKind = kind.name,
            repeatValue = value, minuteOfDay = 9 * 60, times = 0,
        )
        listOf(
            rule(1, "Rent", 165_000, RepeatKind.MONTHLY, today.plusDays(3).dayOfMonth, "Rent"),
            rule(2, "Membership", 5_500, RepeatKind.WEEKLY, today.plusDays(5).dayOfWeek.value, "Gym"),
            rule(3, "Digital", 1_299, RepeatKind.MONTHLY, today.plusDays(6).dayOfMonth, "Music"),
            rule(4, "Salary", 235_000, RepeatKind.WEEKLY, today.plusDays(1).dayOfWeek.value, "Pay", BillType.INCOME),
        )
    },
)

/** The add page with templates along the top. */
@Preview(name = "Add bill, templates", widthDp = 393, heightDp = 850)
@Composable
fun AddBillTemplatesPreview() = Frame(snapshot = templateSnapshot) { BillEditScreen(0, NO_DATE, BillType.EXPENSE) }

@Preview(name = "Add bill, templates, light", widthDp = 393, heightDp = 850)
@Composable
fun AddBillTemplatesLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = templateSnapshot) {
    BillEditScreen(0, NO_DATE, BillType.EXPENSE)
}

/** A long row, with long names, icons of their own and prices left out. */
private val manyTemplates = templateSnapshot.copy(
    templates = listOf(
        Triple("Morning coffee", "☕", 550L), Triple("Bus home", "", 420L), Triple("Lunch at university", "🍜", 1_400L), Triple("Rent", "🏠", 31_000L),
        Triple("Groceries", "🛒", 0L), Triple("Phone", "📱", 2_500L), Triple("Gym", "🏋️", 1_895L), Triple("Haircut", "", 3_500L),
        Triple("Internationalisation", "✏️", 1_250_000L),
    ).mapIndexed { i, (name, icon, cents) ->
        BillTemplate(id = i + 1L, type = BillType.EXPENSE, categoryId = categoryId(if (i == 1) "Trans" else "Food"), accountId = EVERYDAY, amountCents = cents, currency = "AUD", sort = i, name = name, icon = icon)
    },
)

@Preview(name = "Add bill, many templates", widthDp = 393, heightDp = 850)
@Composable
fun AddBillManyTemplatesPreview() = Frame(snapshot = manyTemplates) { BillEditScreen(0, NO_DATE, BillType.EXPENSE) }

@Preview(name = "Add bill, many templates, light", widthDp = 393, heightDp = 850)
@Composable
fun AddBillManyTemplatesLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = manyTemplates) {
    BillEditScreen(0, NO_DATE, BillType.EXPENSE)
}

@Preview(name = "Templates", widthDp = 393, heightDp = 850)
@Composable
fun TemplatesPreview() = Frame(snapshot = manyTemplates) { TemplatesScreen() }

@Preview(name = "Template sheet", widthDp = 393, heightDp = 850)
@Composable
fun TemplateSheetPreview() = Frame(snapshot = manyTemplates) { TemplateSheet(manyTemplates.templates[2], onDismiss = {}, onDelete = {}) }

/** A dinner in dong, opened from its template: what it comes to in dollars under the amount. */
@Preview(name = "Add bill, dong", widthDp = 393, heightDp = 850)
@Composable
fun AddBillForeignPreview() = Frame(snapshot = templateSnapshot) { BillEditScreen(0, NO_DATE, BillType.EXPENSE, template = 4) }

/** Where the photo button asks: Camera or Gallery. */
@Preview(name = "Photo source", widthDp = 393, heightDp = 400)
@Composable
fun PhotoSourcePreview() = Frame {
    OptionDialog("Photo", listOf("Camera", "Gallery"), null, { it }, {}) {}
}

/** Home with this week's recurring bills under Today. */
@Preview(name = "Home, upcoming", widthDp = 393, heightDp = 1400)
@Composable
fun HomeUpcomingPreview() = Frame(snapshot = templateSnapshot) { HomeScreen() }

@Preview(name = "Home, upcoming, light", widthDp = 393, heightDp = 1400)
@Composable
fun HomeUpcomingLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = templateSnapshot) { HomeScreen() }

private fun at(day: LocalDate, hour: Int): Long = day.atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()

/** Transfers between Everyday, Saver and the dong wallet: one with a fee, one across currencies. */
private val transferSnapshot = templateSnapshot.copy(
    bills = templateSnapshot.bills + listOf(
        Bill(id = 9_001, ledgerId = 1, type = BillType.TRANSFER, accountId = EVERYDAY, toAccountId = SAVER, amountCents = 20_000, currency = "AUD", atMillis = at(today, 7)),
        Bill(
            id = 9_002, ledgerId = 1, type = BillType.TRANSFER, accountId = EVERYDAY, toAccountId = DONG, amountCents = 10_000, currency = "AUD",
            feeCents = 150, toAmountCents = 170_000_000, note = "Top up", atMillis = at(today, 6),
        ),
        Bill(id = 9_003, ledgerId = 1, type = BillType.TRANSFER, accountId = SAVER, toAccountId = EVERYDAY, amountCents = 5_000, currency = "AUD", atMillis = at(today.minusDays(1), 18)),
    ).sortedWith(compareByDescending<Bill> { it.atMillis }.thenByDescending { it.id }),
)

/** Everyday's page: transfers out with the fee under one, and one in. */
@Preview(name = "Account, transfers", widthDp = 393, heightDp = 900)
@Composable
fun AccountTransfersPreview() = Frame(snapshot = transferSnapshot) { AccountDetailScreen(EVERYDAY) }

/** The dong wallet's page: the top-up in dong, without the fee. */
@Preview(name = "Account, transfers, dong", widthDp = 393, heightDp = 600)
@Composable
fun AccountTransfersDongPreview() = Frame(snapshot = transferSnapshot) { AccountDetailScreen(DONG) }

/** Rollover from three months back: what those months left, or overspent, of the $3.800 budget. */
private val rollingSettings = sampleSettings.copy(rolloverFrom = YearMonth.from(today).minusMonths(3).toString())

@Preview(name = "Budget, rollover", widthDp = 393, heightDp = 700)
@Composable
fun BudgetRolloverPreview() = Frame(settings = rollingSettings) { BudgetScreen() }

@Preview(name = "Budget, rollover, light", widthDp = 393, heightDp = 700)
@Composable
fun BudgetRolloverLightPreview() = Frame(settings = rollingSettings.copy(themeMode = Settings.THEME_LIGHT)) { BudgetScreen() }

@Preview(name = "Budget, rollover off", widthDp = 393, heightDp = 700)
@Composable
fun BudgetPreview() = Frame { BudgetScreen() }

@Preview(name = "Home, rollover", widthDp = 393, heightDp = 700)
@Composable
fun HomeRolloverPreview() = Frame(settings = rollingSettings) { HomeScreen() }

/** Home's budget card with rent, the soonest recurring expense of the week, under it. */
@Preview(name = "Home, budget card, rent to come", widthDp = 393, heightDp = 520)
@Composable
fun HomeBudgetUpcomingPreview() = Frame(snapshot = templateSnapshot) { HomeScreen() }

@Preview(name = "Home, budget card, rent to come, light", widthDp = 393, heightDp = 520)
@Composable
fun HomeBudgetUpcomingLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = templateSnapshot) { HomeScreen() }

/** Accounts with net assets month by month under the ticket. */
@Preview(name = "Accounts, net assets", widthDp = 393, heightDp = 1100)
@Composable
fun AccountsNetWorthPreview() = Frame { AccountsScreen() }

@Preview(name = "Accounts, net assets, light", widthDp = 393, heightDp = 1100)
@Composable
fun AccountsNetWorthLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT)) { AccountsScreen() }

/** The date and time of a bill entered at 12:41: the minutes turn by quarters, with 41 kept in its place. */
@Preview(name = "Date and time", widthDp = 393, heightDp = 760)
@Composable
fun DateTimePreview() = Frame { DateTimeDialog(today.atTime(12, 41), latest = today, onDismiss = {}) {} }

/** Today with one Coles receipt entered as two bills, groceries and household, at 12:41. */
private val receiptSnapshot = sampleSnapshot.copy(
    bills = listOf(
        Bill(id = 9_101, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Trans"), accountId = EVERYDAY, amountCents = 420, currency = "AUD", note = "Opal", atMillis = at(today, 8) + 12 * 60_000),
        Bill(id = 9_102, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Food"), accountId = EVERYDAY, amountCents = 3_865, currency = "AUD", note = "Coles", atMillis = at(today, 12) + 41 * 60_000),
        Bill(id = 9_103, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Daily nes."), accountId = EVERYDAY, amountCents = 1_240, currency = "AUD", note = "Coles", atMillis = at(today, 12) + 41 * 60_000),
        Bill(id = 9_104, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Snacks"), accountId = CASH, amountCents = 350, currency = "AUD", atMillis = at(today, 15) + 30 * 60_000),
        Bill(id = 9_105, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Food"), accountId = EVERYDAY, amountCents = 2_190, currency = "AUD", note = "Sushi train with the lab group", atMillis = at(today, 18) + 5 * 60_000),
    ).plus(sampleBills.filter { it.date != today }).sortedWith(compareByDescending<Bill> { it.atMillis }.thenByDescending { it.id }),
)

/** A new bill's date and time with the other bills of the day as chips: a tap takes that time. */
@Preview(name = "Date and time, the day's bills", widthDp = 393, heightDp = 800)
@Composable
fun DateTimeChipsPreview() = Frame(snapshot = receiptSnapshot) {
    DateTimeDialog(today.atTime(19, 3), latest = today, times = { receiptSnapshot.timesOn(it, 1) }, onDismiss = {}) {}
}

@Preview(name = "Date and time, the day's bills, light", widthDp = 393, heightDp = 800)
@Composable
fun DateTimeChipsLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = receiptSnapshot) {
    DateTimeDialog(today.atTime(19, 3), latest = today, times = { receiptSnapshot.timesOn(it, 1) }, onDismiss = {}) {}
}

/** The add page a minute after the receipt's first bill was saved: its time, 12:41, is a chip beside Tags. */
@Preview(name = "Add bill, same time as last", widthDp = 393, heightDp = 850)
@Composable
fun AddBillSameTimePreview() = Frame(snapshot = receiptSnapshot, lastEntry = LastEntry(today.atTime(12, 41), System.currentTimeMillis())) {
    BillEditScreen(0, NO_DATE, BillType.EXPENSE)
}

@Preview(name = "Add bill, same time as last, light", widthDp = 393, heightDp = 850)
@Composable
fun AddBillSameTimeLightPreview() = Frame(
    settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT),
    snapshot = receiptSnapshot,
    lastEntry = LastEntry(today.atTime(12, 41), System.currentTimeMillis()),
) { BillEditScreen(0, NO_DATE, BillType.EXPENSE) }

/** The same, for a transfer: the chip sits between Tags and Fee. */
@Preview(name = "Add transfer, same time as last", widthDp = 393, heightDp = 850)
@Composable
fun AddTransferSameTimePreview() = Frame(snapshot = receiptSnapshot, lastEntry = LastEntry(today.minusDays(2).atTime(9, 30), System.currentTimeMillis())) {
    BillEditScreen(0, NO_DATE, BillType.TRANSFER)
}

/** A long account name and a time from another day: the time is cut short, the budget switch stays. */
@Preview(name = "Add bill, same time as last, long account", widthDp = 393, heightDp = 850)
@Composable
fun AddBillSameTimeLongPreview() = Frame(
    settings = sampleSettings.copy(lastAccountId = 9_200),
    snapshot = receiptSnapshot.copy(accounts = receiptSnapshot.accounts + Account(id = 9_200, name = "Commonwealth Bank Everyday Smart Access", sort = 9)),
    lastEntry = LastEntry(today.minusDays(2).atTime(9, 30), System.currentTimeMillis()),
) { BillEditScreen(0, NO_DATE, BillType.EXPENSE) }

// Bills read from banks' notices: waiting on Home, and the pages under Bank notices.

private fun draft(id: Long, cents: Long, shop: String, category: String? = null, minutesAgo: Long = 20, currency: String = "AUD", state: Int = DraftState.WAITING, text: String = "") =
    Draft(
        id = id, apps = "com.commbank.netbank", seen = "", atMillis = System.currentTimeMillis() - minutesAgo * 60_000, amountCents = cents, currency = currency,
        accountId = EVERYDAY, categoryId = category?.let(::categoryId), note = shop, shop = shop, state = state, text = text,
    )

private val bankSnapshot = sampleSnapshot.copy(
    drafts = listOf(
        draft(6, 1500, "Sandwich Co", "Food"),
        draft(5, 550, "Corner Coffee", "Food", minutesAgo = 250),
        draft(4, 6392, "Harbour Grocer", minutesAgo = 1_500),
        draft(3, 1980, "Café Lune", minutesAgo = 1_700, currency = "CHF"),
        draft(7, 4200, "", state = DraftState.UNREAD, text = "CommBank\nA hold of $42.00 was placed on your card ending 1234. Limit $500."),
        draft(8, 1299, "Harbour Music", "Fun", minutesAgo = 3_000, state = DraftState.MATCHED).copy(billIds = sampleSnapshot.bills.first().id.toString()),
    ),
    shops = listOf(
        Shop(id = 1, key = "cornercoffee", name = "Corner Coffee", type = BillType.EXPENSE, recent = "${categoryId("Food")}", unchanged = 3),
        Shop(id = 2, key = "harbourgrocer", name = "Harbour Grocer", type = BillType.EXPENSE, recent = "${categoryId("Food")},${categoryId("Daily nes.")}"),
        Shop(id = 3, key = "harbourbooks", name = "Harbour Books", type = BillType.EXPENSE, recent = "${categoryId("Fun")}", byItself = true),
    ),
)

@Preview(name = "To confirm", widthDp = 393, heightDp = 1200)
@Composable
fun ToConfirmPreview() = Frame(snapshot = bankSnapshot) { HomeScreen() }

@Preview(name = "To confirm light", widthDp = 393, heightDp = 1200)
@Composable
fun ToConfirmLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = bankSnapshot) { HomeScreen() }

@Preview(name = "Add page from a notice", widthDp = 393, heightDp = 873)
@Composable
fun DraftEditPreview() = Frame(snapshot = bankSnapshot) { BillEditScreen(0, NO_DATE, BillType.EXPENSE, draftId = 6) }

@Preview(name = "Bank notices", widthDp = 393, heightDp = 1300)
@Composable
fun BankNoticesPreview() = Frame(
    snapshot = bankSnapshot,
    notices = NoticeSettings(
        apps = mapOf("com.commbank.netbank" to AppChoice(accountId = EVERYDAY), "com.revolut.revolut" to AppChoice(on = false), "com.google.android.apps.walletnfcrel" to AppChoice()),
        cards = mapOf("1234" to EVERYDAY),
        readAtMillis = System.currentTimeMillis(),
    ),
) { BankNoticesScreen() }

@Preview(name = "Shops", widthDp = 393, heightDp = 500)
@Composable
fun ShopsPreview() = Frame(snapshot = bankSnapshot) { ShopsScreen() }

@Preview(name = "A shop", widthDp = 393, heightDp = 620)
@Composable
fun ShopPreview() = Frame(snapshot = bankSnapshot) { ShopScreen(2) }

@Preview(name = "Not read", widthDp = 393, heightDp = 420)
@Composable
fun NotReadPreview() = Frame(snapshot = bankSnapshot) { NotReadScreen() }

@Preview(name = "Already in", widthDp = 393, heightDp = 420)
@Composable
fun AlreadyInPreview() = Frame(snapshot = bankSnapshot) { AlreadyInScreen() }

// Tax labels, the tax pack and subscriptions (docs/next.md parts 4 and 5), on the same made-up wallet.

private val sampleTaxKinds = listOf(
    com.xern.xrnwal.data.TaxKind(id = 1, name = "Work", sort = 0),
    com.xern.xrnwal.data.TaxKind(id = 2, name = "Study", sort = 1),
    com.xern.xrnwal.data.TaxKind(id = 3, name = "Donations", sort = 2),
)

/** Textbooks and fees for study, the bus to work now and then, a donation a month; some with a receipt photo. */
private val taxSnapshot = run {
    val labelled = sampleBills.mapIndexed { i, bill ->
        val category = sampleCategories.firstOrNull { it.id == bill.categoryId }?.name
        when {
            category == "Education" -> bill.copy(taxId = 2, photo = if (i % 3 == 0) null else "receipt-$i.jpg")
            category == "Trans" && i % 9 == 0 -> bill.copy(taxId = 1, photo = "ticket-$i.jpg")
            else -> bill
        }
    }
    val giving = (0..5).map { month ->
        val day = today.withDayOfMonth(1).minusMonths(month.toLong()).plusDays(9)
        Bill(
            id = 9_000L + month, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Gift"), accountId = EVERYDAY,
            amountCents = 2_500, currency = "AUD", note = "Food bank", atMillis = day.atTime(10, 0).atZone(zone).toInstant().toEpochMilli(),
            taxId = 3, photo = if (month % 2 == 0) "gift-$month.png" else null,
        )
    }
    sampleSnapshot.copy(bills = labelled + giving, taxKinds = sampleTaxKinds)
}

@Preview(name = "Tax labels", widthDp = 393, heightDp = 600)
@Composable
fun TaxLabelsPreview() = Frame(snapshot = taxSnapshot) { TaxLabelsScreen() }

@Preview(name = "Tax labels light", widthDp = 393, heightDp = 600)
@Composable
fun TaxLabelsLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = taxSnapshot) { TaxLabelsScreen() }

@Preview(name = "Tax pack", widthDp = 393, heightDp = 2000)
@Composable
fun TaxPackPreview() = Frame(snapshot = taxSnapshot) { TaxPackScreen() }

@Preview(name = "Tax pack light", widthDp = 393, heightDp = 2000)
@Composable
fun TaxPackLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = taxSnapshot) { TaxPackScreen() }

/** Gym tracked, rent made recurring, and a streaming service whose price went up last month. */
private val subscriptionSnapshot = run {
    val streaming = (0..7).map { back ->
        val day = today.withDayOfMonth(1).minusMonths(back.toLong()).plusDays(6)
        Bill(
            id = 9_100L + back, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Digital"), accountId = CREDIT,
            amountCents = if (back <= 1) 1_899 else 1_799, currency = "AUD", note = "Streaming",
            atMillis = day.atTime(7, 0).atZone(zone).toInstant().toEpochMilli(),
        )
    }
    val domain = (1..3).map { back ->
        val day = today.plusDays(5).minusYears(back.toLong())
        Bill(
            id = 9_200L + back, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Digital"), accountId = CREDIT,
            amountCents = 2_400, currency = "USD", rate = 1.52, note = "Domain name",
            atMillis = day.atTime(9, 0).atZone(zone).toInstant().toEpochMilli(),
        )
    }
    // Tracked, but its last charge was four months ago: listed under Ended.
    val magazine = (4..9).map { back ->
        val day = today.minusMonths(back.toLong())
        Bill(
            id = 9_300L + back, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Digital"), accountId = CREDIT,
            amountCents = 850, currency = "AUD", note = "Magazine",
            atMillis = day.atTime(8, 0).atZone(zone).toInstant().toEpochMilli(),
        )
    }
    sampleSnapshot.copy(
        bills = sampleBills + streaming + domain + magazine,
        recurring = listOf(
            Recurring(id = 1, ledgerId = 1, type = BillType.EXPENSE, categoryId = categoryId("Rent"), accountId = EVERYDAY, amountCents = 165_000, currency = "AUD", note = "Rent", startEpochDay = today.toEpochDay(), times = 0),
        ),
        subscriptions = listOf(
            com.xern.xrnwal.data.Subscription(id = 1, key = "gym", name = "Gym", categoryId = categoryId("Membership"), status = 0),
            com.xern.xrnwal.data.Subscription(id = 2, key = "rent", name = "Rent", categoryId = categoryId("Rent"), status = 0, recurringId = 1),
            com.xern.xrnwal.data.Subscription(id = 3, key = "magazine", name = "Magazine", categoryId = categoryId("Digital"), status = 0),
        ),
    )
}

@Preview(name = "Subscriptions", widthDp = 393, heightDp = 1100)
@Composable
fun SubscriptionsPreview() = Frame(snapshot = subscriptionSnapshot) { SubscriptionsScreen() }

@Preview(name = "Subscriptions light", widthDp = 393, heightDp = 1100)
@Composable
fun SubscriptionsLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = subscriptionSnapshot) { SubscriptionsScreen() }

private val fyNow = Period.FinancialYear(sampleSettings.periodRules.fyOf(today))

@Preview(name = "Reports financial year", widthDp = 393, heightDp = 3000)
@Composable
fun ReportsFinancialYearPreview() = Frame(period = fyNow) { ReportsScreen() }

/** Food, the first category on the add page, gives its new bills the Work label. */
private val labelledCategories = taxSnapshot.copy(
    categories = sampleCategories.map { if (it.name == "Food" && it.type == BillType.EXPENSE) it.copy(taxId = 1) else it },
)

@Preview(name = "Add bill, tax label", widthDp = 393, heightDp = 873)
@Composable
fun AddBillTaxPreview() = Frame(snapshot = labelledCategories) { BillEditScreen(0, NO_DATE, BillType.EXPENSE) }

@Preview(name = "Add bill, tax label, light", widthDp = 393, heightDp = 873)
@Composable
fun AddBillTaxLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = labelledCategories) { BillEditScreen(0, NO_DATE, BillType.EXPENSE) }
