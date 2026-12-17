package com.xern.xrnwal.ui

import android.content.Context
import android.graphics.Paint
import android.widget.Toast
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.RatePoint
import com.xern.xrnwal.data.RateRules
import com.xern.xrnwal.data.Repository
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.domain.Currencies
import com.xern.xrnwal.domain.Dates
import kotlinx.coroutines.launch
import java.math.BigDecimal
import java.math.MathContext
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

// Each day's exchange rate on the phone (docs/next.md part 2): a currency's page, with its rate over
// 30 days, a year or every day the server keeps as a line, and the rate the wallet keeps with Manual,
// Make base currency and Remove beside it. The laptop page has the same in web/views/currencies.js.

/** A rate as the Currencies page shows it: six significant digits ("1.5244", "0.0000588"). */
internal fun rateText(rate: Double): String = BigDecimal(rate).round(MathContext(6)).stripTrailingZeros().toPlainString()

/** A rate as typed or offered in a field: every digit it has, so offering one and saving it unchanged keeps it. */
internal fun rateInput(rate: Double): String = BigDecimal(rate.toString()).stripTrailingZeros().toPlainString()

/** A rate typed in a field: a number above 0, with either decimal mark; null when it isn't one. */
internal fun parseRate(text: String): Double? = text.trim().replace(',', '.').toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 }

/** "+2.9%", "−0.4%" or "0.0%": a change to one decimal, and which way it went once rounded (1, -1 or 0). */
internal fun percentText(fraction: Double): Pair<String, Int> {
    val tenths = (fraction * 1000).roundToInt()
    val sign = if (tenths > 0) "+" else if (tenths < 0) "−" else ""
    return "$sign${abs(tenths) / 10}.${abs(tenths) % 10}%" to Integer.signum(tenths)
}

/**
 * Takes [code] away, unless an account, a savings plan or a recurring bill is in it: their balances are
 * valued at the copy's rate, so without one each unit would count as one of the base currency. As the
 * Currencies page's swipe does. False when it stays.
 */
internal fun removeRate(s: Snapshot, repo: Repository, context: Context, rate: CurrencyRate): Boolean {
    val inUse = s.accounts.any { it.currency == rate.code } || s.plans.any { it.currency == rate.code } ||
        s.recurring.any { it.currency == rate.code }
    if (inUse) {
        Toast.makeText(context, "${rate.code} is in use, so it cannot be removed", Toast.LENGTH_SHORT).show()
        return false
    }
    repo.save { delete(rate) }
    return true
}

/** "Updated Dec 17 08:12": when the rates last came in, or null before they ever have. */
internal fun updatedText(at: Long): String? =
    if (at <= 0) null else "Updated ${Dates.full(java.time.LocalDateTime.ofInstant(java.time.Instant.ofEpochMilli(at), java.time.ZoneId.systemDefault()))}"

@Composable
fun CurrencyScreen(code: String) {
    val s = snap()
    val settings = prefs()
    val repo = LocalRepo.current
    val nav = LocalNav.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val base = settings.baseCurrency
    val row = s.rates.firstOrNull { it.code == code }
    val connected = remember { repo.rates.connected }
    var span by rememberSaveable { mutableStateOf("year") }
    var points by remember(code, span, base) { mutableStateOf<List<RatePoint>?>(null) }
    var failed by remember(code, span, base) { mutableStateOf(false) }
    var dialog by remember { mutableStateOf<String?>(null) }
    val today = remember { LocalDate.now() }
    LaunchedEffect(code, span, base, connected) {
        if (!connected || code == base) return@LaunchedEffect
        val range = RateRules.chartRange(span, today)
        val got = repo.rates.series(code, range.start, range.endInclusive)
        points = got.orEmpty()
        failed = got == null
    }
    CurrencyPage(
        code = code,
        base = base,
        rate = row?.rate,
        points = if (connected) points else emptyList(),
        failed = failed,
        connected = connected,
        span = span,
        manual = code in settings.manualRates,
        auto = settings.ratesAuto,
        onSpan = { span = it },
        onRate = { dialog = "rate" },
        onManual = { repo.setManual(code, it) },
        onBase = { dialog = "base" },
        onRemove = { if (row != null && removeRate(s, repo, context, row)) nav.leavePage() },
        onSignIn = { nav.navigate("sync") },
    )
    when (dialog) {
        "rate" -> InputDialog("1 $code in $base", row?.rate?.let(::rateInput).orEmpty(), numeric = true, onDismiss = { dialog = null }) { text ->
            parseRate(text)?.let { repo.typeRate(code, it) }
            dialog = null
        }
        "base" -> ConfirmDialog(
            "Change base currency to $code?",
            "Every total and budget will be shown in $code, using today's rate between the two.",
            confirm = "Change",
            danger = false,
            onDismiss = { dialog = null },
        ) {
            dialog = null
            scope.launch { repo.changeBase(code) }
        }
    }
}

/**
 * The page itself, from what it shows, so the debug previews can draw it: the head with the rate of the
 * point picked (the latest at first) and the change over the span, the spans, the chart, and the rows.
 * [points] null while they are on their way.
 */
@Composable
internal fun CurrencyPage(
    code: String,
    base: String,
    rate: Double?,
    points: List<RatePoint>?,
    failed: Boolean,
    connected: Boolean,
    span: String,
    manual: Boolean,
    auto: Boolean,
    onSpan: (String) -> Unit,
    onRate: () -> Unit,
    onManual: (Boolean) -> Unit,
    onBase: () -> Unit,
    onRemove: () -> Unit,
    onSignIn: () -> Unit,
) {
    val f = fmt()
    val info = Currencies.info(code)
    var picked by remember(points) { mutableIntStateOf(-1) }
    val shown = points?.getOrNull(picked) ?: points?.lastOrNull()
    Page(code) {
        ScrollBody {
            Panel {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(info.flag, fontSize = 28.sp)
                    Column(Modifier.padding(start = 12.dp).weight(1f)) {
                        Text("1 $code", style = MaterialTheme.typography.titleMedium)
                        Muted(info.name, maxLines = 1)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        val figure = if (code == base) 1.0 else shown?.rate ?: rate
                        Text(
                            figure?.let { "${rateText(it)} $base" }.orEmpty(),
                            Modifier.semantics { contentDescription = "Rate" },
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                        )
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            shown?.let { Muted(Dates.short(it.day)) }
                            val change = if (picked < 0 || points == null) RateRules.change(points.orEmpty())
                            else RateRules.change(points.subList(0, picked + 1))
                            change?.let {
                                val (text, way) = percentText(it)
                                Text(
                                    text,
                                    Modifier.padding(start = 8.dp),
                                    color = when (way) {
                                        1 -> f.incomeColor
                                        -1 -> f.expenseColor
                                        else -> MaterialTheme.colorScheme.onSurfaceVariant
                                    },
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                    }
                }
            }
            if (code != base) {
                if (connected) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        RateRules.SPANS.forEach { (key, label) -> Pill(label, span == key) { onSpan(key) } }
                    }
                    Panel {
                        when {
                            points == null -> Box(Modifier.fillMaxWidth().height(RATE_CHART_HEIGHT), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator(Modifier.width(28.dp), strokeWidth = 2.5.dp)
                            }
                            points.isEmpty() -> EmptyNote(if (failed) "Could not reach the server" else "None yet")
                            else -> RateChart(points, span, picked.takeIf { it >= 0 } ?: points.lastIndex) { picked = it }
                        }
                    }
                }
                Panel {
                    ListRow("Rate", rate?.let { "${rateText(it)} $base" }, onClick = onRate)
                    if (connected && auto) {
                        Divider()
                        SwitchRow("Manual", manual, onChange = onManual)
                    } else if (!connected) {
                        Divider()
                        ListRow("Automatic rates", "Sign in", onClick = onSignIn)
                    }
                    Divider()
                    ListRow("Make base currency", onClick = onBase)
                    Divider()
                    ListRow("Remove", valueColor = Color(0xFFFF3B30), onClick = onRemove)
                }
            } else {
                EmptyNote("Base currency")
            }
        }
    }
}

private val RATE_CHART_HEIGHT = 220.dp

private fun ratePaint(colour: Color, size: Float, font: android.graphics.Typeface?, align: Paint.Align) = Paint().apply {
    isAntiAlias = true
    color = colour.toArgb()
    textSize = size
    textAlign = align
    typeface = font
}

private fun DrawScope.label(value: String, x: Float, y: Float, paint: Paint) = drawContext.canvas.nativeCanvas.drawText(value, x, y, paint)

/**
 * Where a chart of [days] over [span] is labelled: (index, text). 30 days: a day each week counted back
 * from the last ("Dec 17"); a year: each month's first day ("Mar"); all: each year's first day ("2025")
 * and each July ("Jul"). As web/lib/rates.js chartTicks.
 */
internal fun rateTicks(days: List<LocalDate>, span: String): List<Pair<Int, String>> {
    fun month(d: LocalDate) = d.month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH)
    return days.mapIndexedNotNull { i, day ->
        val prev = days.getOrNull(i - 1)
        when {
            span == "month" -> if ((days.lastIndex - i) % 7 == 0) i to "${month(day)} ${day.dayOfMonth}" else null
            span == "year" -> if (prev != null && prev.month != day.month) i to month(day) else null
            prev != null && prev.year != day.year -> i to day.year.toString()
            prev != null && prev.month != day.month && day.monthValue == 7 -> i to month(day)
            else -> null
        }
    }
}

/** A currency's rate over its kept days, as a line with a round scale; a tap or a drag picks a day. */
@Composable
internal fun RateChart(points: List<RatePoint>, span: String, at: Int, onPick: (Int) -> Unit) {
    val font = rememberCanvasTypeface()
    val accent = MaterialTheme.colorScheme.primary
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val ink = MaterialTheme.colorScheme.onSurface
    val surface = MaterialTheme.colorScheme.surface
    val grid = MaterialTheme.colorScheme.outline
    val values = points.map { it.rate }
    val (bottomValue, topValue, step) = RateRules.scale(values.min(), values.max())
    val levels = generateSequence(bottomValue) { it + step }.takeWhile { it <= topValue + step / 2 }.toList()
    val labels = levels.map { RateRules.scaleLabel(it, step) }
    val ticks = remember(points, span) { rateTicks(points.map { it.day }, span) }
    val side = 12.dp
    fun index(x: Float, left: Float, right: Float): Int =
        if (values.size < 2) 0 else ((x - left) / (right - left) * values.lastIndex).roundToInt().coerceIn(0, values.lastIndex)
    Canvas(
        Modifier
            .fillMaxWidth()
            .padding(top = 12.dp, bottom = 6.dp)
            .height(RATE_CHART_HEIGHT)
            .semantics { contentDescription = "Rate over time" }
            .pointerInput(points) {
                detectTapGestures { tap ->
                    val left = gutterWidth(labels, font, 10.sp.toPx())
                    onPick(index(tap.x, left, size.width - side.toPx()))
                }
            }
            .pointerInput(points) {
                detectHorizontalDragGestures { change, _ ->
                    val left = gutterWidth(labels, font, 10.sp.toPx())
                    onPick(index(change.position.x, left, size.width - side.toPx()))
                }
            },
    ) {
        val left = gutterWidth(labels, font, 10.sp.toPx())
        val right = size.width - side.toPx()
        val top = 8.dp.toPx()
        val bottom = size.height - 22.dp.toPx()
        fun y(v: Double) = bottom - (bottom - top) * ((v - bottomValue) / (topValue - bottomValue)).toFloat()
        fun x(i: Int) = if (values.size < 2) (left + right) / 2 else left + (right - left) * i / values.lastIndex
        val figures = ratePaint(muted, 10.sp.toPx(), font, Paint.Align.RIGHT)
        levels.forEachIndexed { i, level ->
            drawLine(grid, Offset(left, y(level)), Offset(right, y(level)), 1.dp.toPx())
            label(labels[i], left - 6.dp.toPx(), y(level) + 4.dp.toPx(), figures)
        }
        val line = Path()
        values.forEachIndexed { i, v -> if (i == 0) line.moveTo(x(i), y(v)) else line.lineTo(x(i), y(v)) }
        val area = Path().apply {
            addPath(line)
            lineTo(x(values.lastIndex), bottom)
            lineTo(x(0), bottom)
            close()
        }
        drawPath(area, Brush.verticalGradient(listOf(accent.copy(alpha = 0.28f), accent.copy(alpha = 0.04f)), top, bottom))
        drawPath(line, accent, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        val pick = at.coerceIn(0, values.lastIndex)
        drawLine(ink.copy(alpha = 0.3f), Offset(x(pick), top), Offset(x(pick), bottom), 1.dp.toPx())
        drawCircle(surface, 6.dp.toPx(), Offset(x(pick), y(values[pick])))
        drawCircle(accent, 4.dp.toPx(), Offset(x(pick), y(values[pick])))
        val names = ratePaint(muted, 10.sp.toPx(), font, Paint.Align.CENTER)
        var lastEnd = Float.NEGATIVE_INFINITY
        ticks.forEach { (i, text) ->
            val half = names.measureText(text) / 2
            val cx = x(i).coerceIn(left + half, right - half)
            if (cx - half < lastEnd + 6.dp.toPx()) return@forEach
            label(text, cx, size.height - 4.dp.toPx(), names)
            lastEnd = cx + half
        }
    }
}

/** Room at the left for the widest scale label. */
private fun gutterWidth(labels: List<String>, font: android.graphics.Typeface?, textSize: Float): Float {
    val paint = Paint().apply {
        this.textSize = textSize
        typeface = font
    }
    return maxOf(textSize * 3, (labels.maxOfOrNull { paint.measureText(it) } ?: 0f) + textSize)
}

/** A small mark on a currency kept by hand, in the Currencies list. */
@Composable
internal fun ManualMark() {
    Text(
        "Manual",
        Modifier
            .padding(end = 10.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .padding(horizontal = 7.dp, vertical = 2.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelMedium,
    )
}
