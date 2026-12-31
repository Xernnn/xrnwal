package com.xern.xrnwal.ui

import android.os.SystemClock
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountBalanceWallet
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.rounded.AccountBalanceWallet
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.BarChart
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.ripple
import androidx.compose.runtime.*
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.xern.xrnwal.MainActivity
import com.xern.xrnwal.WalletApp
import java.time.LocalDate
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull

fun NavHostController.addBill(date: LocalDate? = null, template: Long = 0) =
    navigate("edit?date=${date?.toEpochDay() ?: NO_DATE}" + if (template != 0L) "&template=$template" else "")
/** A bill opens straight into its edit page, as one tap is all it should take to change it. */
fun NavHostController.openBill(id: Long) = navigate("edit?id=$id")

const val NO_DATE = Long.MIN_VALUE

// Pages cross-fade quickly, the way the reference app's do (about 70 ms there), rather than sliding
// across over a quarter of a second: a slide reads as waiting for the page, a quick fade as the page
// simply being there. The new page also grows the last 2% into place, so it doesn't look pasted on.
private val pageIn = tween<Float>(130, easing = LinearOutSlowInEasing)
private val pageOut = tween<Float>(90, easing = FastOutLinearInEasing)

/** Far longer than any slide, so a stuck animation can't leave the app ignoring touches. */
private const val SLIDE_LIMIT_MILLIS = 1_500L

/**
 * Drops touches while two pages are on screen. One landing then hits a page on its way in or out, so a
 * second tap on Save would write twice, and a second tap on a tile would open its page twice. It checks
 * on each touch instead of covering the screen, because a cover only appears on the next frame.
 */
private fun Modifier.ignoreTouchesDuringSlides(nav: NavHostController) = pointerInput(nav) {
    var slidingSince = 0L
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            if (nav.visibleEntries.value.size > 1) {
                val now = SystemClock.uptimeMillis()
                if (slidingSince == 0L) slidingSince = now
                if (now - slidingSince < SLIDE_LIMIT_MILLIS) event.changes.forEach { it.consume() }
            } else {
                slidingSince = 0L
            }
        }
    }
}

private fun NavGraphBuilder.idRoute(route: String, content: @Composable (Long) -> Unit) =
    composable("$route/{id}", listOf(navArgument("id") { type = NavType.LongType })) {
        content(it.arguments!!.getLong("id"))
    }

/** A screen that edits an existing row when given an id and creates one when it is not. */
private fun NavGraphBuilder.editRoute(route: String, content: @Composable (Long) -> Unit) =
    composable("$route?id={id}", listOf(navArgument("id") { type = NavType.LongType; defaultValue = 0L })) {
        content(it.arguments!!.getLong("id"))
    }

@Composable
fun WalletRoot(activity: MainActivity) {
    val repo = (LocalContext.current.applicationContext as WalletApp).repository
    val settings by repo.store.settings.collectAsStateWithLifecycle()
    val nav = rememberNavController()
    val ui = remember { AppUi(LocalDate.now(), settings.periodRules) }
    val scope = rememberCoroutineScope()
    val undo = remember { BillUndo(repo, scope) { ui.ledgerPick } }
    // Come back to after more than a minute away, the app opens as anew: Home on the default ledger.
    DisposableEffect(activity, ui) {
        activity.onOpenedAnew = ui::openedAnew
        onDispose { activity.onOpenedAnew = null }
    }
    // On a later day than it was left on, today and the month are the new ones.
    LifecycleStartEffect(ui) {
        ui.dayTurned(LocalDate.now(), repo.store.settings.value.periodRules)
        onStopOrDispose {}
    }

    WalletTheme(settings) {
        CompositionLocalProvider(
            LocalRepo provides repo,
            LocalNav provides nav,
            LocalAppUi provides ui,
            LocalToday provides ui.today,
            LocalBillUndo provides undo,
        ) {
            val lockShown = settings.locked && activity.locked
            // With no lock set the session counts as unlocked, so choosing a first PIN does not lock you out.
            LaunchedEffect(settings.locked, activity.locked) {
                if (!settings.locked && activity.locked) activity.unlock()
            }
            Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
                // The pages stay composed so navigation survives unlocking, and so a file shared while
                // locked is waiting afterwards. Hiding them from accessibility keeps bills unreadable.
                Box(if (lockShown) Modifier.fillMaxSize().clearAndSetSemantics {} else Modifier.fillMaxSize()) {
                    CompositionLocalProvider(LocalLockShown provides lockShown) {
                        NavHost(
                            navController = nav,
                            startDestination = START,
                            modifier = Modifier.ignoreTouchesDuringSlides(nav),
                            enterTransition = { fadeIn(pageIn) + scaleIn(pageIn, initialScale = 0.98f) },
                            exitTransition = { fadeOut(pageOut) },
                            popEnterTransition = { fadeIn(pageIn) },
                            popExitTransition = { fadeOut(pageOut) + scaleOut(pageOut, targetScale = 0.98f) },
                        ) { routes() }
                    }
                }
                UndoBar(undo, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 100.dp))
                if (lockShown) LockScreen(activity, onUnlock = activity::unlock)
            }
            LaunchedEffect(activity.inboxRevision) {
                if (activity.inboxRevision > 0) nav.navigate("import")
            }
            LaunchedEffect(activity.addBillRevision) {
                if (activity.addBillRevision > 0) nav.addBill(template = activity.addBillTemplate)
            }
            // Only once the lock is passed: until then linkRoute gives nothing, and the page would be composed behind it.
            LaunchedEffect(activity.link, lockShown) {
                val link = activity.link ?: return@LaunchedEffect
                val route = repo.snapshot.mapNotNull { linkRoute(link, lockShown, it) }.first()
                // It goes over what is open, so Back leads there. A page a link opened before is there once.
                if (route == START) {
                    ui.openTab(0)
                    nav.navigate(route) { launchSingleTop = true }
                } else {
                    nav.navigate(route) { popUpTo(route) { inclusive = true } }
                }
                activity.linkFollowed()
            }
            // Seen on Home, the bills to confirm need no notification any more.
            val page by nav.currentBackStackEntryAsState()
            val newest = repo.snapshot.collectAsStateWithLifecycle().value.waiting.maxOfOrNull { it.id } ?: 0L
            if (!lockShown && ui.tab == 0 && page?.destination?.route == START) {
                LifecycleResumeEffect(newest) {
                    repo.notices.update { it.copy(clearedId = maxOf(it.clearedId, newest)) }
                    onPauseOrDispose {}
                }
            }
            // Waits for the database, so someone updating the app with records already in it never sees this.
            LaunchedEffect(Unit) {
                if (settings.welcomeSeen) return@LaunchedEffect
                val loaded = repo.snapshot.first { it.ledgers.isNotEmpty() }
                repo.store.update { it.copy(welcomeSeen = true) }
                if (loaded.bills.isEmpty()) nav.navigate("welcome")
            }
        }
    }
}

private fun NavGraphBuilder.routes() {
    composable(START) { MainShell() }
    composable("welcome") { WelcomeScreen() }
    composable("guide") { GuideScreen() }
    composable("guide/{chapter}") { GuideChapterScreen(it.arguments?.getString("chapter").orEmpty()) }
    composable(
        "edit?id={id}&date={date}&type={type}&template={template}&draft={draft}&cents={cents}&code={code}&settle={settle}",
        listOf(
            navArgument("id") { type = NavType.LongType; defaultValue = 0L },
            navArgument("date") { type = NavType.LongType; defaultValue = NO_DATE },
            navArgument("type") { type = NavType.IntType; defaultValue = 0 },
            navArgument("template") { type = NavType.LongType; defaultValue = 0L },
            navArgument("draft") { type = NavType.LongType; defaultValue = 0L },
            navArgument("cents") { type = NavType.LongType; defaultValue = 0L },
            navArgument("code") { type = NavType.StringType; nullable = true; defaultValue = null },
            navArgument("settle") { type = NavType.LongType; defaultValue = 0L },
        ),
    ) {
        val args = it.arguments!!
        // A lot's transfer opens its lot, not the bill editor (ui/Holdings.kt).
        if (LotOfBill(args.getLong("id"))) return@composable
        BillEditScreen(
            args.getLong("id"), args.getLong("date"), args.getInt("type"), args.getLong("template"), args.getLong("draft"),
            args.getLong("cents"), args.getString("code"), args.getLong("settle"),
        )
    }
    composable(
        "filter?category={category}&start={start}&end={end}&type={type}",
        listOf(
            navArgument("category") { type = NavType.LongType; defaultValue = 0L },
            navArgument("start") { type = NavType.LongType; defaultValue = NO_DATE },
            navArgument("end") { type = NavType.LongType; defaultValue = NO_DATE },
            navArgument("type") { type = NavType.IntType; defaultValue = -1 },
        ),
    ) {
        val args = it.arguments!!
        FilterScreen(args.getLong("category"), args.getLong("start"), args.getLong("end"), args.getInt("type"))
    }
    composable("calendar") { CalendarScreen() }
    holdingRoutes()

    editRoute("account/edit") { AccountEditScreen(it) }
    idRoute("account") { AccountDetailScreen(it) }
    idRoute("adjustment") { AdjustmentScreen(it) }
    idRoute("person") { PersonScreen(it) }

    composable("budget") { BudgetScreen() }
    composable("savings") { SavingsScreen() }
    composable("savings/new/{type}") { SavingsEditScreen(it.arguments!!.getString("type")!!) }
    idRoute("savings/edit") { SavingsEditScreen(null, it) }
    idRoute("savings/plan") { SavingsDetailScreen(it) }
    composable("recurring") { RecurringScreen() }
    editRoute("recurring/edit") { RecurringEditScreen(it) }
    idRoute("recurring/view") { RecurringDetailScreen(it) }

    composable("ledgers") { LedgersScreen() }
    editRoute("ledger/edit") { LedgerEditScreen(it) }
    idRoute("ledger") { LedgerDetailScreen(it) }
    composable("categories") { CategoriesScreen() }
    composable("category/new/{type}") { CategoryEditScreen(0, it.arguments!!.getString("type")!!.toInt(), null) }
    composable("category/sub/{type}/{parent}") {
        CategoryEditScreen(0, it.arguments!!.getString("type")!!.toInt(), it.arguments!!.getString("parent")!!.toLong())
    }
    idRoute("category/edit") { CategoryEditScreen(it, 0, null) }
    composable("tags") { TagsScreen() }
    composable("templates") { TemplatesScreen() }
    composable("taxlabels") { TaxLabelsScreen() }
    composable("taxpack") { TaxPackScreen() }
    composable("subscriptions") { SubscriptionsScreen() }
    composable("checklists") { ChecklistsScreen() }
    idRoute("checklist") { ChecklistDetailScreen(it) }

    composable("appearance") { AppearanceScreen() }
    composable("reminders") { RemindersScreen() }
    composable("notices") { BankNoticesScreen() }
    composable("notices/add") { NoticeAppsScreen() }
    composable("notices/shops") { ShopsScreen() }
    idRoute("notices/shop") { ShopScreen(it) }
    composable("notices/unread") { NotReadScreen() }
    composable("notices/matched") { AlreadyInScreen() }
    editRoute("reminder/edit") { ReminderEditScreen(it) }
    composable("password") { PasswordScreen() }
    composable("exchange") { ExchangeScreen() }
    composable("sync") { BackupScreen() }
    composable("sync/earlier") { EarlierCopiesScreen() }
    composable("export") { ExportScreen() }
    composable("import") { ImportScreen() }
    composable("startofmonth") { StartOfMonthScreen() }
    composable("carryover") { CarryoverScreen() }
    composable("preferences") { PreferencesScreen() }
    composable("cardstyle") { CardStyleScreen() }
    composable("colors") { ColorsScreen() }
    composable("currencies") { CurrenciesScreen() }
    composable("currency/{code}") { CurrencyScreen(it.arguments?.getString("code").orEmpty()) }
    composable("haptics") { HapticsScreen() }
    composable("languages") { NoticeScreen("Languages", "English", "The app is in English for now.") }
    composable("appicons") { AppIconsScreen() }
}

@Composable
internal fun MainShell() {
    val ui = LocalAppUi.current
    val nav = LocalNav.current
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Box(Modifier.weight(1f)) {
            when (ui.tab) {
                0 -> HomeScreen()
                1 -> ReportsScreen()
                2 -> AccountsScreen()
                else -> MineScreen()
            }
        }
        BottomBar(ui.tab, onSelect = ui::openTab, onAdd = { nav.addBill() })
    }
}

/** The four pages and the + between them, all on one line of a plain bar. The icons go without words. */
@Composable
internal fun BottomBar(tab: Int, onSelect: (Int) -> Unit, onAdd: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surface) {
        Row(Modifier.fillMaxWidth().navigationBarsPadding().height(66.dp), verticalAlignment = Alignment.CenterVertically) {
            BarItem("Home", Icons.Rounded.Home, tab == 0, Modifier.weight(1f)) { onSelect(0) }
            BarItem("Reports", Icons.Rounded.BarChart, tab == 1, Modifier.weight(1f)) { onSelect(1) }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { AddButton(onAdd) }
            BarItem("Accounts", Icons.Rounded.AccountBalanceWallet, tab == 2, Modifier.weight(1f)) { onSelect(2) }
            BarItem("Mine", Icons.Rounded.Person, tab == 3, Modifier.weight(1f)) { onSelect(3) }
        }
    }
}

@Composable
private fun AddButton(onAdd: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val scale = pressedScale(source, depth = 0.86f)
    val tick = rememberTick()
    Box(
        Modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .size(50.dp)
            .clip(CircleShape)
            .background(MaterialTheme.colorScheme.primary)
            .clickable(source, ripple()) { tick(); onAdd() }
            .semantics { contentDescription = "Add bill" },
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Rounded.Add, null, tint = Color.Black, modifier = Modifier.size(30.dp)) }
}

/**
 * A tab: one solid icon, grey until it is chosen, then in the accent, or in the text's colour on a
 * light bar, where a yellow icon would hardly show. The choice hops as it lands.
 */
@Composable
private fun BarItem(label: String, icon: ImageVector, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val tick = rememberTick()
    val hop = remember { Animatable(1f) }
    var wasSelected by remember { mutableStateOf(selected) }
    LaunchedEffect(selected) {
        if (selected && !wasSelected) {
            hop.animateTo(1.18f, spring(stiffness = Spring.StiffnessHigh))
            hop.animateTo(1f, spring(dampingRatio = 0.4f, stiffness = Spring.StiffnessMedium))
        }
        wasSelected = selected
    }
    val colors = MaterialTheme.colorScheme
    val tint by animateColorAsState(
        when {
            !selected -> colors.onSurfaceVariant.copy(alpha = 0.6f)
            colors.surface.luminance() > 0.5f -> colors.onSurface
            else -> colors.primary
        },
        tween(140),
        label = "tab",
    )
    Box(
        modifier
            .fillMaxHeight()
            .selectable(selected, remember { MutableInteractionSource() }, null, role = Role.Tab) {
                if (!selected) tick()
                onClick()
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, label, tint = tint, modifier = Modifier.graphicsLayer { scaleX = hop.value; scaleY = hop.value }.size(30.dp))
    }
}

/** A plain page for the settings that have only one choice in this build. */
@Composable
fun NoticeScreen(title: String, current: String, note: String) {
    Page(title) {
        ScrollBody {
            Panel { ListRow(current, chevron = false) }
            Muted(note, Modifier.padding(horizontal = 4.dp))
        }
    }
}
