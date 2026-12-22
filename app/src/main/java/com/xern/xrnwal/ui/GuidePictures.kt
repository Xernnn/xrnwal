package com.xern.xrnwal.ui

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.compose.rememberNavController
import androidx.room.Room
import com.xern.xrnwal.data.AppDatabase
import com.xern.xrnwal.data.BillSplit
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.GuideWallet
import com.xern.xrnwal.data.Insights
import com.xern.xrnwal.data.MemoryPrefs
import com.xern.xrnwal.data.NoticeStore
import com.xern.xrnwal.data.Repository
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.SettingsStore
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Stats
import com.xern.xrnwal.data.inRange
import com.xern.xrnwal.data.upcoming
import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Period
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel

// The Guide's pictures: the app's own pages, drawn small from a made-up wallet (data/GuideWallet.kt),
// so they follow the theme and never go out of date. What is around them is made up too: the
// repository's scope is over and its preferences are empty, so no picture can read the wallet, write
// to it or ask the server, and none takes a touch.

/** A page as a phone [width] dp wide shows it, cut at [height], taking [share] of the Guide's own width. */
internal class GuidePicture(
    val height: Int,
    val share: Float = 1f,
    val width: Int = 393,
    val snapshot: GuideWallet.() -> Snapshot = GuideWallet::snapshot,
    val settings: Settings.(LocalDate) -> Settings = { this },
    val content: @Composable (GuideWallet, LocalDate) -> Unit,
)

/** Part of a page, with the page's margins. */
private fun part(height: Int, snapshot: GuideWallet.() -> Snapshot = GuideWallet::snapshot, content: @Composable (GuideWallet, LocalDate) -> Unit) =
    GuidePicture(height, snapshot = snapshot) { wallet, today ->
        Column(Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true).padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content(wallet, today) }
    }

private fun adding(content: @Composable (GuideWallet, LocalDate) -> Unit) = GuidePicture(800, share = 0.72f, content = content)

/** The month a report shows: this one, or the last while this has only begun. */
private fun reported(today: LocalDate): YearMonth = YearMonth.from(today).let { if (today.dayOfMonth < 10) it.minusMonths(1) else it }

internal val guidePictures: Map<String, GuidePicture> = mapOf(
    "add" to adding { _, _ -> BillEditScreen(0, NO_DATE, BillType.EXPENSE) },
    "typed" to adding { _, _ -> BillEditScreen(0, NO_DATE, BillType.EXPENSE, template = GuideWallet.COFFEE) },
    "income" to adding { _, _ -> BillEditScreen(0, NO_DATE, BillType.INCOME) },
    "templates" to adding { _, _ -> BillEditScreen(0, NO_DATE, BillType.EXPENSE) },
    "transfer" to adding { _, _ -> BillEditScreen(0, NO_DATE, BillType.TRANSFER, template = GuideWallet.TO_SAVINGS) },
    "split" to adding { wallet, _ ->
        BillEditScreen(0, NO_DATE, BillType.EXPENSE, sample = BillSplit.start(wallet.category("Food"), "84.2").pick(wallet.category("Daily nes.")).type("22"))
    },
    "sum" to part(280) { _, _ ->
        val f = fmt()
        Text(Calculator.display("12.5+3", f.format.groupChar, f.format.decimalChar), Modifier.fillMaxWidth(), textAlign = TextAlign.End, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Keypad("12.5+3", f.format.decimalChar, "Today", {}, {}, {})
    },
    "home" to GuidePicture(560) { _, _ -> HomeScreen() },
    "days" to part(520) { wallet, today -> BillDays(wallet.snapshot.bills.filter { it.date >= today.minusDays(1) }, wallet.snapshot) {} },
    "splitrow" to part(190) { wallet, _ -> BillDays(wallet.snapshot.bills.filter { it.id == GuideWallet.SPLIT }, wallet.snapshot) {} },
    "sharedrow" to part(160) { wallet, _ -> BillDays(wallet.snapshot.bills.filter { it.id == GuideWallet.SHARED }, wallet.snapshot) {} },
    "accounts" to GuidePicture(620) { _, _ -> AccountsScreen() },
    "hidden" to GuidePicture(420, settings = { copy(hideAmounts = true) }) { _, _ -> AccountsScreen() },
    "account" to GuidePicture(360) { _, _ -> AccountDetailScreen(GuideWallet.CASH) },
    "templatespage" to GuidePicture(280) { _, _ -> TemplatesScreen() },
    "tags" to GuidePicture(355) { _, _ -> TagsScreen() },
    "calendar" to GuidePicture(640) { _, _ -> CalendarScreen() },
    "filter" to GuidePicture(560) { wallet, _ -> FilterScreen(wallet.category("Food"), NO_DATE, NO_DATE, -1) },
    "budget" to GuidePicture(480) { _, _ -> BudgetScreen() },
    "rollover" to GuidePicture(480, settings = { copy(rolloverFrom = YearMonth.from(it).minusMonths(2).toString()) }) { _, _ -> BudgetScreen() },
    "recurring" to GuidePicture(420) { _, _ -> RecurringScreen() },
    "upcoming" to part(250) { wallet, _ -> UpcomingCard(wallet.snapshot, wallet.snapshot.upcoming(LocalDateTime.now(), 1)) },
    "savings" to GuidePicture(330) { _, _ -> SavingsScreen() },
    "plan" to GuidePicture(480) { _, _ -> SavingsDetailScreen(1) },
    "subscriptions" to GuidePicture(400) { _, _ -> SubscriptionsScreen() },
    "reminders" to GuidePicture(230) { _, _ -> RemindersScreen() },
    "checklists" to GuidePicture(280) { _, _ -> ChecklistsScreen() },
    "people" to part(225) { wallet, _ -> PeopleGroup(wallet.snapshot.people, false) },
    "person" to GuidePicture(420) { _, _ -> PersonScreen(GuideWallet.SAM) },
    "ranking" to part(330) { wallet, today ->
        val s = wallet.snapshot
        val bills = s.bills.inRange(Period.Month(reported(today)).range(prefs().periodRules))
        Panel {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                Stats.ranking(s, bills, BillType.EXPENSE, true).take(4).forEachIndexed { i, rank -> RankRow(i, rank, BillType.EXPENSE) {} }
            }
        }
    },
    "pace" to part(300) { wallet, today -> PaceCard(Period.Month(reported(today)), wallet.snapshot.bills, prefs().periodRules, today, 300_000) },
    "daily" to part(360) { wallet, today ->
        val rules = prefs().periodRules
        DailyCard(Period.Month(reported(today)).range(rules), wallet.snapshot.bills, today, rules.firstDayOfWeek)
    },
    "flow" to part(330) { wallet, today ->
        val rules = prefs().periodRules
        val period = Period.Month(YearMonth.from(today))
        FlowCard(Insights.flows(wallet.snapshot.bills, Insights.window(period, period.range(rules), rules), rules, wallet.snapshot.allocations), YearMonth.from(today))
    },
    "export" to GuidePicture(420) { _, _ -> ExportScreen() },
    "holdings" to GuidePicture(400) { _, _ -> HoldingsScreen() },
    "taxlabels" to GuidePicture(300) { _, _ -> TaxLabelsScreen() },
    "taxpack" to GuidePicture(420) { _, _ -> TaxPackScreen() },
    "confirm" to part(235, { withNotices }) { _, _ -> ToConfirm() },
    "shops" to GuidePicture(330) { _, _ -> ShopsScreen() },
    "currencies" to GuidePicture(380) { _, _ -> CurrenciesScreen() },
    "exchange" to GuidePicture(420) { _, _ -> ExchangeScreen() },
    "ledgers" to GuidePicture(400) { _, _ -> LedgersScreen() },
    "categories" to GuidePicture(380) { _, _ -> CategoriesScreen() },
    "appearance" to GuidePicture(380) { _, _ -> AppearanceScreen() },
    "month" to GuidePicture(300) { _, _ -> StartOfMonthScreen() },
)

/** What a page asks for around it, none of it the wallet's. */
internal class GuideWorld(val repo: Repository, val ui: AppUi, val undo: BillUndo, val wallet: GuideWallet, val today: LocalDate)

/** A context whose preferences are all empty and kept nowhere: no sync login, no settings. */
private class NoPreferences(context: Context) : ContextWrapper(context) {
    private val empty = mutableMapOf<String, SharedPreferences>()
    override fun getSharedPreferences(name: String, mode: Int): SharedPreferences = empty.getOrPut(name) { MemoryPrefs() }
    override fun getApplicationContext(): Context = this
}

@Composable
internal fun rememberGuideWorld(): GuideWorld {
    val context = LocalContext.current
    return remember {
        val over = CoroutineScope(Job()).apply { cancel() }
        val nowhere = NoPreferences(context.applicationContext ?: context)
        val repo = Repository(nowhere, Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build(), SettingsStore(MemoryPrefs()), NoticeStore(MemoryPrefs()), over)
        val today = LocalDate.now()
        GuideWorld(repo, AppUi(today, Settings().periodRules), BillUndo(repo, over), GuideWallet(today), today)
    }
}

/** The owner's look (theme, colours, separators) over the made-up wallet's own settings. */
internal fun Settings.forGuide(): Settings = Settings(
    themeMode = themeMode, accent = accent, separators = separators, decimals = decimals, cardStyle = cardStyle,
    welcomeSeen = true, lastAccountId = GuideWallet.EVERYDAY,
)

/** Picture [name], as wide as its place allows. Only to look at: it takes no touch, and a screen reader passes it by. */
@Composable
internal fun GuidePictureView(name: String, world: GuideWorld, modifier: Modifier = Modifier) {
    val picture = guidePictures[name] ?: return
    val settings = prefs().forGuide().let { picture.settings(it, world.today) }
    val nav = rememberNavController()
    val shape = RoundedCornerShape(16.dp)
    BoxWithConstraints(modifier.fillMaxWidth().clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        val shown = maxWidth * picture.share
        val scale = shown / picture.width.dp
        val density = LocalDensity.current
        Box(
            Modifier
                .size(shown, picture.height.dp * scale)
                .clip(shape)
                .background(MaterialTheme.colorScheme.background)
                .border(1.dp, MaterialTheme.colorScheme.outline, shape)
                .consumeWindowInsets(WindowInsets.systemBars),
        ) {
            CompositionLocalProvider(
                LocalDensity provides Density(density.density * scale, 1f),
                LocalFixedData provides FixedData(picture.snapshot(world.wallet), settings),
                LocalRepo provides world.repo,
                LocalNav provides nav,
                LocalAppUi provides world.ui,
                LocalBillUndo provides world.undo,
            ) {
                Box(Modifier.fillMaxSize()) { picture.content(world.wallet, world.today) }
            }
            // Over the page, so touches land here; scrolling the Guide still works from it.
            Box(Modifier.matchParentSize().pointerInput(Unit) {})
        }
    }
}
