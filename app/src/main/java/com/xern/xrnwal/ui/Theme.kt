package com.xern.xrnwal.ui

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.xern.xrnwal.R
import com.xern.xrnwal.data.LastEntry
import com.xern.xrnwal.data.Repository
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.domain.Currencies
import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.PeriodRules
import java.time.LocalDate

val LocalRepo = staticCompositionLocalOf<Repository> { error("No repository") }
val LocalNav = staticCompositionLocalOf<NavHostController> { error("No navigation") }
val LocalAppUi = staticCompositionLocalOf<AppUi> { error("No app state") }

/**
 * The day the pages are drawn for. They ask the clock themselves as they are drawn, which nothing makes
 * them do again on a new day; a static local that changes has every page under it drawn anew.
 */
val LocalToday = staticCompositionLocalOf<LocalDate> { error("No day") }

/**
 * State that outlives a single screen: the tab open, the ledger picked on Home, and the periods chosen
 * on Home and Reports. Both open on the accounting month holding today, which with a later start of
 * month can still be last month.
 */
class AppUi(today: LocalDate, rules: PeriodRules) {
    /** The day the pages are drawn for, which [LocalToday] hands them. */
    var today by mutableStateOf(today)
        private set

    /** The bottom tab open: 0 Home, 1 Reports, 2 Accounts, 3 Mine. Opened with [openTab]. */
    var tab by mutableIntStateOf(0)
        private set
    var homePeriod by mutableStateOf<Period>(Period.Month(rules.monthOf(today)))
    var reportPeriod by mutableStateOf<Period>(Period.Month(rules.monthOf(today)))

    /**
     * The ledger picked on Home's switcher, a ledger's id or All ledgers (0), or null while Home shows
     * the default ledger ([Snapshot.homeLedgerFor]). A filter for the moment (docs/default-ledger.md):
     * kept in memory only, never saved or sent, and dropped when another tab opens ([openTab]) or the
     * app is opened anew ([openedAnew]). Pages opened over a tab leave it, so Back finds Home as it was.
     */
    var ledgerPick by mutableStateOf<Long?>(null)

    /** How many times the app was opened anew while this lasted: Reports and Search put their ledger chips back each time. */
    var openings by mutableIntStateOf(0)
        private set

    /** Opens bottom tab [tab]. Another tab than the one open puts Home back on the default ledger; the one open again leaves it. */
    fun openTab(tab: Int) {
        if (tab == this.tab) return
        this.tab = tab
        ledgerPick = null
    }

    /**
     * The app was come back to after more than a minute away ([com.xern.xrnwal.awayLongEnough]): Home
     * goes back to the default ledger, as on a fresh start, which makes a new AppUi.
     */
    fun openedAnew() {
        ledgerPick = null
        openings++
    }

    /**
     * The app is on screen again on [today]. Left open overnight, as Android leaves it, it still showed
     * the day before as Today, and December's figures all January: the periods that held that day follow.
     */
    fun dayTurned(today: LocalDate, rules: PeriodRules) {
        if (today == this.today) return
        homePeriod = homePeriod.following(this.today, today, rules)
        reportPeriod = reportPeriod.following(this.today, today, rules)
        this.today = today
    }

    /** The bill saved last as a new one, whose time the next new bill is offered for a few minutes. */
    var lastEntry: LastEntry? = null
}

/**
 * Runs [reset] each time the app is opened anew ([AppUi.openedAnew]) while this page is up, not as it
 * first shows: a page's ledger chips go back to how it opens (docs/default-ledger.md).
 */
@Composable
fun OnOpenedAnew(reset: () -> Unit) {
    val ui = LocalAppUi.current
    val first = remember { ui.openings }
    val latest by rememberUpdatedState(reset)
    LaunchedEffect(ui.openings) {
        if (ui.openings != first) latest()
    }
}

/** Data held still, for drawing pages with no database behind them: the debug build's previews. */
class FixedData(val snapshot: Snapshot, val settings: Settings)

val LocalFixedData = staticCompositionLocalOf<FixedData?> { null }

@Composable
fun snap(): Snapshot = LocalFixedData.current?.snapshot ?: LocalRepo.current.snapshot.collectAsStateWithLifecycle().value

@Composable
fun prefs(): Settings = LocalFixedData.current?.settings ?: LocalRepo.current.store.settings.collectAsStateWithLifecycle().value

/** What stands for an amount while the eye on Accounts hides them. */
const val HIDDEN_AMOUNT = "****"

/** Whether [fmt] hides the amounts it writes, which it does on the pages [UnderTheEye]. */
private val LocalAmountsHidden = compositionLocalOf { false }

/**
 * A page the eye on Accounts covers too: Home, Calendar and Reports, with every amount on them. The
 * setting is read with the page, so its first frame has them hidden already.
 */
@Composable
fun UnderTheEye(content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalAmountsHidden provides prefs().hideAmounts, content = content)

@Composable
fun fmt(): Fmt {
    val settings = prefs()
    val hidden = LocalAmountsHidden.current
    return remember(settings, hidden) { Fmt(settings, hidden) }
}

/** Writes amounts as the settings say, or, while [hidden], none of them: [HIDDEN_AMOUNT], and nothing on a chart. */
class Fmt(private val settings: Settings, val hidden: Boolean = false) {
    val format = settings.moneyFormat
    val base = settings.baseCurrency

    fun symbol(code: String): String =
        if (code == base && !settings.showBaseSymbol) "" else Currencies.symbol(code)

    private inline fun shown(text: () -> String) = if (hidden) HIDDEN_AMOUNT else text()

    fun money(cents: Long, code: String = base): String = shown { format.money(cents, symbol(code)) }
    fun signed(cents: Long, code: String = base): String = shown { format.signed(cents, symbol(code)) }
    fun plain(cents: Long): String = shown { (if (cents < 0) "-" else "") + format.digits(cents) }

    /** A figure on a chart: its scale's lines and its bars. */
    fun onChart(cents: Long): String = if (hidden) "" else compact(cents)

    /** An amount typed in [code], read the way this number format writes one. See [Money.parse]. */
    fun parse(text: String, code: String = base): Long? = Money.parse(text, format.decimalChar, Money.wholeUnits(code))
    val expenseColor = Color(settings.expenseColor)
    val incomeColor = Color(settings.incomeColor)
    val expenseArrowColor = Color(settings.expenseArrowColor)
    val incomeArrowColor = Color(settings.incomeArrowColor)
    val expenseArrow = if (settings.arrowsReversed) "↓" else "↑"
    val incomeArrow = if (settings.arrowsReversed) "↑" else "↓"
}

val accents: List<Pair<String, Long>> = listOf(
    "Sun" to 0xFFFFD633,
    "Sky" to 0xFF4F9DFF,
    "Mint" to 0xFF4CD08A,
    "Rose" to 0xFFFF7EB6,
    "Amber" to 0xFFFF9F45,
)

@Composable
fun WalletTheme(settings: Settings, content: @Composable () -> Unit) {
    val dark = when (settings.themeMode) {
        Settings.THEME_LIGHT -> false
        Settings.THEME_DARK -> true
        else -> isSystemInDarkTheme()
    }
    val accent = Color(accents.getOrElse(settings.accent) { accents[0] }.second)
    val colors = if (dark) {
        darkColorScheme(
            primary = accent,
            onPrimary = Color.Black,
            secondary = accent,
            onSecondary = Color.Black,
            background = Color.Black,
            onBackground = Color.White,
            surface = Color(0xFF1E1E20),
            onSurface = Color.White,
            surfaceVariant = Color(0xFF2C2C2F),
            onSurfaceVariant = Color(0xFFC2C2C8),
            outline = Color(0xFF3C3C40),
            surfaceContainer = Color(0xFF2C2C2F),
            surfaceContainerHigh = Color(0xFF242427),
            surfaceContainerHighest = Color(0xFF2C2C2F),
        )
    } else {
        lightColorScheme(
            primary = accent,
            onPrimary = Color.Black,
            secondary = accent,
            onSecondary = Color.Black,
            background = Color(0xFFF4F4F6),
            onBackground = Color(0xFF17171A),
            surface = Color.White,
            onSurface = Color(0xFF17171A),
            surfaceVariant = Color(0xFFEDEDF0),
            onSurfaceVariant = Color(0xFF5C5C63),
            outline = Color(0xFFDDDDE1),
            surfaceContainer = Color.White,
            surfaceContainerHigh = Color.White,
            surfaceContainerHighest = Color(0xFFEDEDF0),
        )
    }
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as Activity).window
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
    }
    MaterialTheme(colorScheme = colors, typography = walletType) {
        CompositionLocalProvider(LocalContentColor provides colors.onBackground, content = content)
    }
}

/**
 * MiSans Latin by Xiaomi, one unmodified file per weight. Its terms need the credit on the Mine page
 * kept. It runs heavier than its names, so Bold draws Semibold and ExtraBold draws Bold. Covers
 * Vietnamese.
 */
val MiSans = FontFamily(
    xrnFont(R.font.misans_regular, FontWeight.Normal, 330),
    xrnFont(R.font.misans_medium, FontWeight.Medium, 380),
    xrnFont(R.font.misans_demibold, FontWeight.SemiBold, 450),
    xrnFont(R.font.misans_semibold, FontWeight.Bold, 520),
    xrnFont(R.font.misans_bold, FontWeight.ExtraBold, 630),
    xrnFont(R.font.misans_heavy, FontWeight.Black, 700),
)

/** MiSans for text drawn straight onto a canvas, which the theme can't reach. */
@Composable
fun rememberCanvasTypeface(): android.graphics.Typeface? {
    val context = LocalContext.current
    return remember { xrnTypeface(context, R.font.misans_regular, 330) }
}

/**
 * Sizes alone leave lines touching, because Compose trims the space a font keeps above and below.
 * Line height is relative, so a text with its own size keeps the same room.
 */
private fun roomy(size: Int, lines: Float, weight: FontWeight = FontWeight.Normal) = TextStyle(
    fontFamily = MiSans,
    fontSize = size.sp,
    fontWeight = weight,
    lineHeight = lines.em,
    letterSpacing = 0.1.sp,
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
)

private val walletType = Typography().run {
    copy(
        displayLarge = displayLarge.copy(fontFamily = MiSans),
        displayMedium = displayMedium.copy(fontFamily = MiSans),
        displaySmall = displaySmall.copy(fontFamily = MiSans),
        headlineLarge = headlineLarge.copy(fontFamily = MiSans),
        headlineMedium = headlineMedium.copy(fontFamily = MiSans),
        headlineSmall = headlineSmall.copy(fontFamily = MiSans),
        titleLarge = roomy(23, 1.3f, FontWeight.Bold),
        titleMedium = roomy(19, 1.35f, FontWeight.Medium),
        titleSmall = titleSmall.copy(fontFamily = MiSans),
        bodyLarge = roomy(18, 1.4f),
        bodyMedium = roomy(16, 1.4f),
        bodySmall = roomy(14, 1.4f),
        labelLarge = roomy(17, 1.35f, FontWeight.Medium),
        labelMedium = labelMedium.copy(fontFamily = MiSans),
        labelSmall = labelSmall.copy(fontFamily = MiSans),
    )
}
