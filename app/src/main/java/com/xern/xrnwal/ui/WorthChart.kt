package com.xern.xrnwal.ui

import android.graphics.Paint
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xern.xrnwal.data.NetPoint
import com.xern.xrnwal.data.WorthKind
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.min

// Net Assets over time by kind (docs/next.md part 6): a column a month, stacked by what holds the money
// (accounts, people, then each kind of holding), each past month at its prices and values. The page's
// views/worth-card.js draws the same.

/**
 * A colour a kind, in [WorthKind]'s fixed order, so a kind keeps its colour whichever others a wallet
 * has. Checked as a set for colour-blind separation, on the light and the dark card.
 */
private val LIGHT_KINDS = listOf(0xFF257DE0, 0xFFF47230, 0xFF00B894, 0xFFF2A600, 0xFFEE7FAC, 0xFF008A17, 0xFF6A4CE2, 0xFFEC4647)
private val DARK_KINDS = listOf(0xFF338CED, 0xFFE76624, 0xFF00A888, 0xFFD28E05, 0xFFE24D8B, 0xFF0AAC23, 0xFF9887EF, 0xFFEB6263)

@Composable
fun worthColours(): List<Color> {
    val dark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    return (if (dark) DARK_KINDS else LIGHT_KINDS).map { Color(it) }
}

/** The kinds any month holds, in their fixed order. */
fun kindsIn(points: List<NetPoint>): List<Int> = (0 until WorthKind.COUNT).filter { k -> points.any { (it.kinds.getOrNull(k) ?: 0L) != 0L } }

/** A kind's span in a month's column: positives stacked up from 0, negatives down, in kind order. */
data class StackPart(val kind: Int, val from: Long, val to: Long)

fun stackOf(kinds: List<Long>): List<StackPart> {
    var up = 0L
    var down = 0L
    val out = mutableListOf<StackPart>()
    kinds.forEachIndexed { k, c ->
        if (c > 0) {
            out += StackPart(k, up, up + c)
            up += c
        } else if (c < 0) {
            out += StackPart(k, down, down + c)
            down += c
        }
    }
    return out
}

private fun monthShort(month: YearMonth): String = month.month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH)

/**
 * Net assets at each accounting month's end by kind ([com.xern.xrnwal.data.netWorth]). The month picked,
 * at first the last, shows its figure, the change from the month before, and each kind's part of it,
 * which is the chart's key too; a tap picks another.
 */
@Composable
fun WorthCard(points: List<NetPoint>, today: LocalDate) {
    if (points.size < 2) return
    val f = fmt()
    var chosen by remember(points) { mutableIntStateOf(points.lastIndex) }
    val at = chosen.coerceIn(0, points.lastIndex)
    val kinds = remember(points) { kindsIn(points) }
    val colours = worthColours()
    fun label(month: YearMonth) = if (month.year == today.year) monthShort(month) else "${monthShort(month)} ${month.year}"
    Panel {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Net Assets", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                Muted(label(points[at].month), maxLines = 1)
            }
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(f.money(points[at].cents), style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                    Muted(label(points[at].month), maxLines = 1)
                }
                Column(Modifier.weight(1f)) {
                    if (at > 0) {
                        Text(f.signed(points[at].cents - points[at - 1].cents, f.base), style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                        Muted("vs ${label(points[at - 1].month)}", maxLines = 1)
                    }
                }
            }
            WorthChart(points, at, colours) { chosen = it }
            // Each kind's part of the month picked: the key and the figures at once.
            Column(Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                kinds.chunked(2).forEach { pair ->
                    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        pair.forEach { k ->
                            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(10.dp).clip(RoundedCornerShape(3.dp)).background(colours[k]))
                                Muted(WorthKind.NAMES[k], Modifier.padding(start = 6.dp).weight(1f), maxLines = 1)
                                Text(f.money(points[at].kinds.getOrNull(k) ?: 0L), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1)
                            }
                        }
                        if (pair.size == 1) Box(Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

@Composable
private fun WorthChart(points: List<NetPoint>, at: Int, colours: List<Color>, onPick: (Int) -> Unit) {
    val font = rememberCanvasTypeface()
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val ink = MaterialTheme.colorScheme.onSurface
    val band = MaterialTheme.colorScheme.surfaceVariant
    val grid = MaterialTheme.colorScheme.outline
    val stacks = remember(points) { points.map { stackOf(it.kinds) } }
    val low = minOf(0L, stacks.minOf { s -> s.filter { it.to < 0 }.minOfOrNull { it.to } ?: 0L })
    val high = maxOf(0L, stacks.maxOf { s -> s.filter { it.to > 0 }.maxOfOrNull { it.to } ?: 0L })
    val (bottomLevel, topValue, step) = scaleSpan(low, high)
    // Parts under the line are rare and small: the scale goes only a quarter step past them.
    val quarter = (step / 4).coerceAtLeast(1)
    val bottomValue = if (low < 0) maxOf(bottomLevel, -Math.floorDiv(-low + quarter - 1, quarter) * quarter) else bottomLevel
    val gutter = 34.dp
    val side = 10.dp
    Canvas(
        Modifier
            .fillMaxWidth()
            .padding(top = 14.dp)
            .height(170.dp)
            .pointerInput(points.size) {
                detectTapGestures { tap ->
                    val left = gutter.toPx()
                    val slot = (size.width - side.toPx() - left) / points.size
                    onPick(((tap.x - left) / slot).toInt().coerceIn(0, points.lastIndex))
                }
            },
    ) {
        val left = gutter.toPx()
        val right = size.width - side.toPx()
        val chartTop = 8.dp.toPx()
        val bottom = size.height - 20.dp.toPx()
        fun y(cents: Long) = bottom - (bottom - chartTop) * ((cents - bottomValue).toFloat() / (topValue - bottomValue))
        val slot = (right - left) / points.size
        val barWidth = min(slot * 0.58f, 22.dp.toPx())
        val gap = 2.dp.toPx()
        drawRoundRect(band.copy(alpha = 0.7f), Offset(left + slot * at + 1, chartTop - 4.dp.toPx()), Size(slot - 2, bottom - chartTop + 8.dp.toPx()), CornerRadius(8.dp.toPx()))
        val figures = textPaint(muted, 10.sp.toPx(), font, Paint.Align.RIGHT)
        var level = Math.floorDiv(bottomValue + step - 1, step) * step
        while (level <= topValue) {
            drawLine(if (level == 0L) ink.copy(alpha = 0.35f) else grid, Offset(left, y(level)), Offset(right, y(level)), 1.dp.toPx())
            label(compact(level), left - 5.dp.toPx(), y(level) + 4.dp.toPx(), figures)
            level += step
        }
        stacks.forEachIndexed { i, parts ->
            val x = left + slot * i + (slot - barWidth) / 2
            listOf(parts.filter { it.to > 0 }, parts.filter { it.to < 0 }).forEach { list ->
                list.forEachIndexed { j, p ->
                    val up = p.to > 0
                    val last = j == list.lastIndex
                    // Each segment gives up a pixel at each joint, so two of them meet over a 2dp gap.
                    var a = y(if (up) p.to else p.from) + (if (up && !last) gap / 2 else 0f) + (if (!up && j > 0) gap / 2 else 0f)
                    var b = y(if (up) p.from else p.to) - (if (up && j > 0) gap / 2 else 0f) - (if (!up && !last) gap / 2 else 0f)
                    if (b - a < 1f) {
                        val mid = (a + b) / 2
                        a = mid - 0.5f
                        b = mid + 0.5f
                    }
                    segment(colours[p.kind], x, barWidth, a, b, roundTop = up && last, roundBottom = !up && last)
                }
            }
        }
        val names = textPaint(muted, 10.sp.toPx(), font, Paint.Align.CENTER)
        val chosenNames = textPaint(ink, 10.sp.toPx(), font, Paint.Align.CENTER)
        val room = ((right - left) / 30.dp.toPx()).toInt().coerceAtLeast(2)
        val every = ceil(points.size / room.toDouble()).toInt().coerceAtLeast(1)
        points.forEachIndexed { i, p ->
            if ((points.lastIndex - i) % every == 0) label(monthShort(p.month), left + slot * (i + 0.5f), size.height - 4.dp.toPx(), if (i == at) chosenNames else names)
        }
    }
}

/** A segment from [top] to [bottom], its outer end rounded. */
private fun DrawScope.segment(colour: Color, left: Float, width: Float, top: Float, bottom: Float, roundTop: Boolean, roundBottom: Boolean) {
    val r = CornerRadius(min(4.dp.toPx(), min(width / 2, abs(bottom - top) / 2)))
    val rect = Rect(left, top, left + width, bottom)
    val shape = RoundRect(rect, if (roundTop) r else CornerRadius.Zero, if (roundTop) r else CornerRadius.Zero, if (roundBottom) r else CornerRadius.Zero, if (roundBottom) r else CornerRadius.Zero)
    drawPath(Path().apply { addRoundRect(shape) }, colour)
}

private fun textPaint(colour: Color, size: Float, font: android.graphics.Typeface?, align: Paint.Align) = Paint().apply {
    color = colour.toArgb()
    textSize = size
    isAntiAlias = true
    textAlign = align
    typeface = font
}

private fun DrawScope.label(value: String, x: Float, y: Float, paint: Paint) = drawContext.canvas.nativeCanvas.drawText(value, x, y, paint)
