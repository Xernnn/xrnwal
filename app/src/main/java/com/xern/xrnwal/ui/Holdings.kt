package com.xern.xrnwal.ui

import android.graphics.Paint
import android.widget.Toast
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AddBox
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import com.xern.xrnwal.data.ALL_LEDGERS
import com.xern.xrnwal.data.BillCsv
import com.xern.xrnwal.data.Holding
import com.xern.xrnwal.data.HoldingBook
import com.xern.xrnwal.data.HoldingKind
import com.xern.xrnwal.data.Lot
import com.xern.xrnwal.data.Price
import com.xern.xrnwal.data.Symbols
import com.xern.xrnwal.data.Units
import com.xern.xrnwal.data.Valuation
import com.xern.xrnwal.data.holdingBook
import com.xern.xrnwal.data.lotAccountId
import com.xern.xrnwal.data.lotBill
import com.xern.xrnwal.data.lotOfBill
import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Dates
import com.xern.xrnwal.domain.Money
import kotlinx.coroutines.launch
import java.math.BigDecimal
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil

// Holdings (docs/next.md part 6): the Holdings section of Accounts, the list by kind, a holding's page
// with what it is worth, its line over time and its lots or values, the lot page (Buy or Sell through
// an account or none), the value page, and New and Edit holding. The laptop page's views/holdings.js
// shows the same; the figures are data/HoldingFigures.kt's, as xrnhub works them out.

/** Each kind's name and icon, by [HoldingKind]. */
val HOLDING_KINDS = listOf(
    HoldingKind.SHARES to ("Shares and funds" to "📈"),
    HoldingKind.CRYPTO to ("Crypto" to "🪙"),
    HoldingKind.SUPER to ("Super" to "🏦"),
    HoldingKind.PROPERTY to ("Property" to "🏠"),
    HoldingKind.VEHICLE to ("Vehicle" to "🚗"),
    HoldingKind.OTHER to ("Other" to "💎"),
)

private fun known(kind: Int) = if (kind in HoldingKind.ALL) kind else HoldingKind.OTHER
fun kindName(kind: Int): String = HOLDING_KINDS[known(kind)].second.first
fun kindIcon(kind: Int): String = HOLDING_KINDS[known(kind)].second.second

/** A price in the money format's marks, with at least two places and no more than it has. */
fun priceNumber(price: Double, decimal: Char, group: Char): String {
    val plain = BigDecimal(price.toString()).setScale(10, java.math.RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()
    val (whole, part) = plain.removePrefix("-").split('.').let { it[0] to it.getOrElse(1) { "" } }
    val grouped = whole.reversed().chunked(3).joinToString(group.toString()).reversed()
    return (if (price < 0) "-" else "") + grouped + decimal + part.padEnd(2, '0')
}

/** "$118.13 · Dec 16": a price and its day. */
@Composable
fun priceText(price: Price, today: LocalDate): String {
    val f = fmt()
    val symbol = f.symbol(price.currency)
    val number = priceNumber(price.price, f.format.decimalChar, f.format.groupChar)
    val day = LocalDate.ofEpochDay(price.epochDay)
    return "${symbol.ifEmpty { "" }}$number${if (symbol.isEmpty()) " ${price.currency}" else ""} · ${dayText(day, today)}"
}

private fun dayText(day: LocalDate, today: LocalDate) = if (day.year == today.year) Dates.short(day) else "${Dates.short(day)}, ${day.year}"

private fun percentText(p: Double, decimal: Char) =
    "${if (p > 0) "+" else if (p < 0) "−" else ""}${"%.1f".format(Locale.ENGLISH, abs(p)).replace('.', decimal)}%"

@Composable
private fun gainColour(cents: Long?): Color {
    val f = fmt()
    return when {
        cents == null || cents == 0L -> Color.Unspecified
        cents > 0 -> f.incomeColor
        else -> f.expenseColor
    }
}

private val AMBER = Color(0xFFF5A33A)

// ---- routes ------------------------------------------------------------------------------------

/** The holdings' pages, added to the app's routes (App.kt). */
fun NavGraphBuilder.holdingRoutes() {
    composable("holdings") { HoldingsScreen() }
    composable("holding/edit?id={id}", listOf(navArgument("id") { type = NavType.LongType; defaultValue = 0L })) {
        HoldingEditScreen(it.arguments!!.getLong("id"))
    }
    composable("holding/{id}", listOf(navArgument("id") { type = NavType.LongType })) { HoldingDetailScreen(it.arguments!!.getLong("id")) }
    composable(
        "lot/edit?holding={holding}&id={id}&sale={sale}",
        listOf(
            navArgument("holding") { type = NavType.LongType; defaultValue = 0L },
            navArgument("id") { type = NavType.LongType; defaultValue = 0L },
            navArgument("sale") { type = NavType.BoolType; defaultValue = false },
        ),
    ) {
        val args = it.arguments!!
        LotEditScreen(args.getLong("holding"), args.getLong("id"), args.getBoolean("sale"))
    }
    composable(
        "value/edit?holding={holding}&day={day}",
        listOf(
            navArgument("holding") { type = NavType.LongType; defaultValue = 0L },
            navArgument("day") { type = NavType.LongType; defaultValue = NO_DATE },
        ),
    ) {
        val args = it.arguments!!
        ValueEditScreen(args.getLong("holding"), args.getLong("day"))
    }
}

/**
 * The lot [billId] recorded, in place of the bill editor: such a transfer has one side by design,
 * which the bill editor can't save. True when [billId] is a lot's and its page was shown.
 */
@Composable
fun LotOfBill(billId: Long): Boolean {
    if (billId == 0L) return false
    val s = snap()
    val found = remember(s, billId) { s.lotOfBill(billId) } ?: return false
    LotEditScreen(found.first.id, found.second.id, false)
    return true
}

// ---- the rows, on Accounts and on Holdings ------------------------------------------------------

@Composable
private fun HoldingRow(holding: Holding, book: HoldingBook, today: LocalDate, hide: Boolean) {
    val f = fmt()
    val nav = LocalNav.current
    val v = remember(book, holding, today) { book.value(holding, today) }
    fun shown(text: String) = if (hide) "****" else text
    Panel(Modifier.padding(vertical = 5.dp).clickable { nav.navigate("holding/${holding.id}") }) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Bubble(kindIcon(holding.kind), 48.dp)
            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                Text(holding.name.trim(), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val detail = if (HoldingKind.priced(holding.kind)) holding.symbol else v.valuedOn?.let { dayText(it, today) }
                if (!detail.isNullOrEmpty()) Muted(detail, maxLines = 1)
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(
                    shown(f.money(v.valueBaseCents)),
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (holding.includeInTotal) Color.Unspecified else MaterialTheme.colorScheme.onSurfaceVariant,
                )
                when {
                    v.unpriced -> Text("No price", color = AMBER, style = MaterialTheme.typography.bodyMedium)
                    v.gainPercent != null -> Text(shown(percentText(v.gainPercent!!, f.format.decimalChar)), color = gainColour(v.gainBaseCents), style = MaterialTheme.typography.bodyMedium)
                    v.currency != f.base -> Muted(shown(f.money(v.valueCents, v.currency)))
                }
            }
        }
    }
}

/** Holdings on Accounts: those not archived, dragged into another order, and New. */
@Composable
fun HoldingsSection(hide: Boolean) {
    val s = snap()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val today = LocalDate.now()
    val list = s.holdings.filter { !it.archived }
    val book = s.holdingBook()
    Row(verticalAlignment = Alignment.CenterVertically) {
        SectionTitle("Holdings", Modifier.weight(1f).clickable { nav.navigate("holdings") })
        IconButton({ nav.navigate("holding/edit") }) { Icon(Icons.Filled.Add, "New holding") }
    }
    ReorderGrid(
        items = list,
        columns = 1,
        keyOf = { it.id },
        onMove = { order -> repo.reorderHoldings(order) },
    ) { holding -> HoldingRow(holding, book, today, hide) }
}

// ---- the list ----------------------------------------------------------------------------------

@Composable
fun HoldingsScreen() {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val hide = prefs().hideAmounts
    val today = LocalDate.now()
    val book = s.holdingBook()
    fun shown(text: String) = if (hide) "****" else text
    val counted = s.holdings.filter { !it.archived && it.includeInTotal }.map { book.value(it, today) }
    val value = counted.sumOf { it.valueBaseCents }
    val withCost = counted.filter { it.costBaseCents != null }
    val cost = withCost.sumOf { it.costBaseCents!! }
    val gain = withCost.sumOf { it.gainBaseCents!! }
    Page("Holdings", actions = { IconButton({ nav.navigate("holding/edit") }) { Icon(Icons.Filled.AddBox, "New holding") } }) {
        ScrollBody {
            if (s.holdings.isEmpty()) {
                EmptyNote("No holdings yet")
                return@ScrollBody
            }
            NetAssetsTicket {
                Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 22.dp)) {
                    Muted("Value")
                    Text(shown(f.money(value)), fontSize = 32.sp, fontWeight = FontWeight.Bold)
                    Row(Modifier.padding(top = 14.dp)) {
                        Column(Modifier.weight(1f)) {
                            Muted("Cost")
                            Text(shown(f.money(cost)), style = MaterialTheme.typography.titleMedium)
                        }
                        Column(Modifier.weight(1f)) {
                            Muted("Gain")
                            Text(shown(f.signed(gain, f.base)), style = MaterialTheme.typography.titleMedium, color = gainColour(gain))
                        }
                    }
                }
            }
            HOLDING_KINDS.forEach { (kind, named) ->
                val list = s.holdings.filter { !it.archived && it.kind == kind }
                if (list.isNotEmpty()) {
                    Column {
                        SectionTitle(named.first)
                        list.forEach { HoldingRow(it, book, today, hide) }
                    }
                }
            }
            val archived = s.holdings.filter { it.archived }
            if (archived.isNotEmpty()) {
                Column {
                    SectionTitle("Archived")
                    archived.forEach { HoldingRow(it, book, today, hide) }
                }
            }
        }
    }
}

// ---- a holding's page --------------------------------------------------------------------------

@Composable
fun HoldingDetailScreen(id: Long) {
    val s = snap()
    val f = fmt()
    val settings = prefs()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val context = LocalContext.current
    val holding = s.holdings.firstOrNull { it.id == id }
    var menu by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    if (holding == null) {
        Page("Holding") { EmptyNote("This holding no longer exists") }
        return
    }
    val today = LocalDate.now()
    val book = s.holdingBook()
    val figures = remember(book, holding, today, settings.periodRules) { book.figures(holding, today, settings.periodRules) }
    val v = figures.now
    val priced = HoldingKind.priced(holding.kind)
    val hide = settings.hideAmounts
    fun shown(text: String) = if (hide) "****" else text
    Page(
        holding.name.trim(),
        actions = {
            IconButton({ nav.navigate("holding/edit?id=$id") }) { Icon(Icons.Filled.Edit, "Edit") }
            Box {
                IconButton({ menu = true }) { Icon(Icons.Filled.MoreVert, "More") }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem({ Text(if (holding.archived) "Unarchive" else "Archive") }, {
                        menu = false
                        repo.archiveHolding(holding, !holding.archived)
                    })
                    DropdownMenuItem({ Text("Delete", color = Color(0xFFFF3B30)) }, {
                        menu = false
                        confirm = true
                    })
                }
            }
        },
    ) {
        ScrollBody {
            Panel {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Bubble(kindIcon(holding.kind), 56.dp)
                    Column(Modifier.padding(start = 14.dp)) {
                        Text(holding.name.trim(), style = MaterialTheme.typography.titleMedium)
                        Muted(
                            listOfNotNull(
                                kindName(holding.kind),
                                holding.symbol.takeIf { priced && it.isNotEmpty() },
                                holding.currency.takeIf { it != f.base },
                                "Not in total".takeIf { !holding.includeInTotal },
                                "Archived".takeIf { holding.archived },
                            ).joinToString(" · "),
                        )
                        if (holding.note.isNotEmpty()) Muted(holding.note)
                    }
                }
                Divider()
                ListRow("Value", shown(f.money(v.valueBaseCents)), chevron = false)
                if (v.currency != f.base) ListRow(v.currency, shown(f.money(v.valueCents, v.currency)), chevron = false)
                if (priced) {
                    ListRow("Units", unitsShown(v.units ?: BigDecimal.ZERO), chevron = false)
                    val price = v.price
                    ListRow("Price", if (price != null) priceText(price, today) else "No price", chevron = false, valueColor = if (price == null) AMBER else Color.Unspecified)
                    v.costCents?.let { cost ->
                        ListRow("Cost", shown(f.money(cost, holding.currency)), chevron = false)
                        ListRow(
                            "Gain",
                            shown(f.signed(v.gainBaseCents!!, f.base) + (v.gainPercent?.let { "  ${percentText(it, f.format.decimalChar)}" } ?: "")),
                            chevron = false,
                            valueColor = gainColour(v.gainBaseCents),
                        )
                    }
                } else {
                    v.valuedOn?.let { ListRow("Valued", dayText(it, today), chevron = false) }
                }
                ListRow("Since last month", shown(f.signed(figures.changeBaseCents, f.base)), chevron = false, valueColor = gainColour(figures.changeBaseCents))
            }
            if (!hide) ValueCard(holding, book, today)
            if (priced) LotsSection(holding, book, today, hide) else ValuesSection(holding, book, today, hide)
        }
    }
    if (confirm) {
        ConfirmDialog(
            "Delete ${holding.name.trim()}?",
            "Its lots, their transfers and its values go with it. This cannot be undone.",
            onDismiss = { confirm = false },
        ) {
            confirm = false
            repo.deleteHolding(holding)
            Toast.makeText(context, "Holding deleted", Toast.LENGTH_SHORT).show()
            nav.leavePage()
        }
    }
}

@Composable
private fun unitsShown(units: BigDecimal): String {
    val f = fmt()
    val text = Units.text(units)
    val (whole, part) = text.removePrefix("-").split('.').let { it[0] to it.getOrNull(1) }
    val grouped = whole.reversed().chunked(3).joinToString(f.format.groupChar.toString()).reversed()
    return (if (text.startsWith("-")) "-" else "") + grouped + (part?.let { "${f.format.decimalChar}$it" } ?: "")
}

@Composable
private fun SectionHead(title: String, actions: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        SectionTitle(title, Modifier.weight(1f))
        actions()
    }
}

@Composable
private fun SmallPill(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit) {
    Row(
        Modifier
            .padding(start = 8.dp)
            .clip(RoundedCornerShape(20.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(onClick = onClick)
            .padding(start = 10.dp, end = 14.dp, top = 7.dp, bottom = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.padding(end = 4.dp).width(18.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun LotsSection(holding: Holding, book: HoldingBook, today: LocalDate, hide: Boolean) {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val lots = book.lotsOf(holding.id).reversed()
    Column {
        SectionHead("Lots") {
            SmallPill("Buy", Icons.Filled.Add) { nav.navigate("lot/edit?holding=${holding.id}") }
            SmallPill("Sell", Icons.Filled.Remove) { nav.navigate("lot/edit?holding=${holding.id}&sale=true") }
        }
        if (lots.isNotEmpty()) {
            Panel(Modifier.padding(top = 6.dp)) {
                lots.forEachIndexed { i, lot ->
                    if (i > 0) Divider()
                    val sale = lot.unitCount.signum() < 0
                    val account = s.accountById[lotAccountId(lot.billId?.let { s.bills.firstOrNull { b -> b.id == it } })]
                    Row(
                        Modifier.fillMaxWidth().clickable { nav.navigate("lot/edit?holding=${holding.id}&id=${lot.id}") }.padding(horizontal = 18.dp, vertical = 13.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Muted(dayText(LocalDate.ofEpochDay(lot.epochDay), today), Modifier.width(84.dp), maxLines = 1)
                        Column(Modifier.weight(1f)) {
                            Text("${if (sale) "Sell" else "Buy"} ${unitsShown(lot.unitCount.abs())}", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                            if (account != null) Muted(account.name.trim(), maxLines = 1)
                        }
                        Text(if (hide) "****" else f.money(abs(lot.cents), holding.currency), style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
        }
    }
}

@Composable
private fun ValuesSection(holding: Holding, book: HoldingBook, today: LocalDate, hide: Boolean) {
    val f = fmt()
    val nav = LocalNav.current
    val values = book.valuesOf(holding.id).reversed()
    Column {
        SectionHead("Values") {
            SmallPill("Add value", Icons.Filled.Add) { nav.navigate("value/edit?holding=${holding.id}") }
        }
        if (values.isNotEmpty()) {
            Panel(Modifier.padding(top = 6.dp)) {
                values.forEachIndexed { i, v ->
                    if (i > 0) Divider()
                    ListRow(dayText(LocalDate.ofEpochDay(v.epochDay), today), if (hide) "****" else f.money(v.valueCents, holding.currency)) {
                        nav.navigate("value/edit?holding=${holding.id}&day=${v.epochDay}")
                    }
                }
            }
        }
    }
}

// ---- its line over time ------------------------------------------------------------------------

/** What [holding] was worth each day of the last year, or since its first lot or value; a tap picks a day. */
@Composable
private fun ValueCard(holding: Holding, book: HoldingBook, today: LocalDate) {
    val f = fmt()
    val first = book.firstDay(holding) ?: return
    if (first > today) return
    val from = maxOf(first, today.minusDays(365))
    val series = remember(book, holding, today) { book.series(holding, from, today) }
    if (series.size < 2) return
    var chosen by remember(series) { mutableIntStateOf(series.lastIndex) }
    val at = chosen.coerceIn(0, series.lastIndex)
    Panel {
        Column(Modifier.padding(16.dp)) {
            Text("Value", style = MaterialTheme.typography.bodyLarge)
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(f.money(series[at].second), style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                    Muted(dayText(series[at].first, today), maxLines = 1)
                }
                Column(Modifier.weight(1f)) {
                    if (at > 0) {
                        Text(f.signed(series[at].second - series[0].second, f.base), style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                        Muted("since ${dayText(series[0].first, today)}", maxLines = 1)
                    }
                }
            }
            ValueLine(series, at) { chosen = it }
        }
    }
}

@Composable
private fun ValueLine(series: List<Pair<LocalDate, Long>>, at: Int, onPick: (Int) -> Unit) {
    val font = rememberCanvasTypeface()
    val accent = MaterialTheme.colorScheme.primary
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val ink = MaterialTheme.colorScheme.onSurface
    val surface = MaterialTheme.colorScheme.surface
    val grid = MaterialTheme.colorScheme.outline
    val values = series.map { it.second }
    val (bottomValue, topValue, step) = scaleSpan(minOf(0L, values.min()), values.max())
    val gutter = 34.dp
    val side = 10.dp
    Canvas(
        Modifier
            .fillMaxWidth()
            .padding(top = 14.dp)
            .height(160.dp)
            .pointerInput(values.size) {
                detectTapGestures { tap ->
                    val left = gutter.toPx()
                    val width = size.width - side.toPx() - left
                    onPick(Math.round((tap.x - left) / width * (values.size - 1)).coerceIn(0, values.lastIndex))
                }
            },
    ) {
        val left = gutter.toPx()
        val right = size.width - side.toPx()
        val chartTop = 8.dp.toPx()
        val bottom = size.height - 20.dp.toPx()
        fun y(cents: Long) = bottom - (bottom - chartTop) * ((cents - bottomValue).toFloat() / (topValue - bottomValue))
        fun x(i: Int) = left + (right - left) * i / (values.size - 1)
        val figures = paint(muted, 10.sp.toPx(), font, Paint.Align.RIGHT)
        var level = bottomValue
        while (level <= topValue) {
            drawLine(if (level == 0L) ink.copy(alpha = 0.35f) else grid, Offset(left, y(level)), Offset(right, y(level)), 1.dp.toPx())
            write(compact(level), left - 5.dp.toPx(), y(level) + 4.dp.toPx(), figures)
            level += step
        }
        val path = Path()
        values.forEachIndexed { i, v -> if (i == 0) path.moveTo(x(i), y(v)) else path.lineTo(x(i), y(v)) }
        val area = Path().apply {
            addPath(path)
            lineTo(x(values.lastIndex), y(maxOf(bottomValue, 0L)))
            lineTo(x(0), y(maxOf(bottomValue, 0L)))
            close()
        }
        drawPath(area, accent.copy(alpha = 0.1f))
        drawPath(path, accent, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawLine(ink.copy(alpha = 0.3f), Offset(x(at), chartTop), Offset(x(at), bottom), 1.dp.toPx())
        drawCircle(surface, 6.dp.toPx(), Offset(x(at), y(values[at])))
        drawCircle(accent, 4.dp.toPx(), Offset(x(at), y(values[at])))
        // Month names where months begin.
        val starts = series.indices.filter { it > 0 && series[it].first.dayOfMonth == 1 }
        val names = paint(muted, 10.sp.toPx(), font, Paint.Align.CENTER)
        val room = ((right - left) / 34.dp.toPx()).toInt().coerceAtLeast(2)
        val every = ceil(starts.size / room.toDouble()).toInt().coerceAtLeast(1)
        starts.forEachIndexed { j, i ->
            if ((starts.lastIndex - j) % every == 0) {
                write(series[i].first.month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH), x(i), size.height - 4.dp.toPx(), names)
            }
        }
    }
}

private fun paint(colour: Color, size: Float, font: android.graphics.Typeface?, align: Paint.Align) = Paint().apply {
    color = colour.toArgb()
    textSize = size
    isAntiAlias = true
    textAlign = align
    typeface = font
}

private fun DrawScope.write(value: String, x: Float, y: Float, paint: Paint) = drawContext.canvas.nativeCanvas.drawText(value, x, y, paint)

// ---- the lot page ------------------------------------------------------------------------------

/**
 * A lot bought or sold (LotEditScreen): Buy or Sell, the units, what they cost or made in the holding's
 * currency, the day, and the account the money went through, or none. Saved with its transfer in one
 * step ([com.xern.xrnwal.data.lotBill], Repository.saveLot).
 */
@Composable
fun LotEditScreen(holdingId: Long, lotId: Long, startSale: Boolean) {
    val s = snap()
    val settings = prefs()
    val f = fmt()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val holding = s.holdings.firstOrNull { it.id == holdingId }
    val existing = remember { s.lots.firstOrNull { it.id == lotId } }
    val before = remember { existing?.billId?.let { s.bills.firstOrNull { b -> b.id == it } } }
    var sale by remember { mutableStateOf(existing?.let { it.unitCount.signum() < 0 } ?: startSale) }
    var units by remember { mutableStateOf(existing?.let { Units.text(it.unitCount.abs()).replace('.', f.format.decimalChar) } ?: "") }
    var amount by remember { mutableStateOf(existing?.let { Calculator.format(Money.fromCents(abs(it.cents))) } ?: "") }
    var day by remember { mutableStateOf(existing?.let { LocalDate.ofEpochDay(it.epochDay) } ?: LocalDate.now()) }
    var accountId by remember {
        mutableStateOf(if (existing != null) lotAccountId(before) else s.billStart(settings.baseCurrency, settings.lastAccountId).accountId)
    }
    var dialog by remember { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    if (holding == null) {
        Page("Lot") { EmptyNote("This holding no longer exists") }
        return
    }
    fun toast(text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()
    Page(
        if (existing != null) "Edit lot" else if (sale) "Sell" else "Buy",
        actions = { if (existing != null) IconButton({ confirm = true }) { Icon(Icons.Filled.Delete, "Delete", tint = Color(0xFFFF3B30)) } },
    ) {
        ScrollBody {
            UnderlineTabs(listOf("Buy", "Sell"), if (sale) 1 else 0) { sale = it == 1 }
            Column {
                Muted(if (holding.symbol.isNotEmpty()) "Units of ${holding.symbol}" else "Units", Modifier.padding(bottom = 4.dp))
                WalletField(units, { units = it }, Modifier.fillMaxWidth(), "0", numeric = true)
            }
            AmountField(if (sale) "Received (${holding.currency})" else "Cost (${holding.currency})", amount) { amount = it }
            Panel {
                ListRow("Date", dayText(day, LocalDate.now())) { dialog = "date" }
                Divider()
                ListRow(if (sale) "Into account" else "From account", s.accountById[accountId]?.name?.trim() ?: "None") { dialog = "account" }
            }
            PrimaryButton("Save", Modifier.fillMaxWidth(), enabled = !saving) {
                val typed = Units.parse(units)
                if (typed == null) {
                    toast("Please enter the units")
                    return@PrimaryButton
                }
                val cents = if (amount.isBlank()) 0L else f.parse(amount, holding.currency)
                if (cents == null || cents < 0) {
                    toast("Please enter the amount")
                    return@PrimaryButton
                }
                val lot = Lot(
                    id = existing?.id ?: 0,
                    holdingId = holding.id,
                    epochDay = day.toEpochDay(),
                    units = Units.text(if (sale) typed.negate() else typed),
                    cents = if (sale) -cents else cents,
                    billId = existing?.billId,
                )
                // The bill it had keeps its time of day; a new one takes now's, on the lot's day.
                val atMillis = if (before != null && before.date == day) before.atMillis
                else BillCsv.millisOf(day.atTime(before?.dateTime?.toLocalTime() ?: LocalTime.now()))
                val ledgerId = s.activeLedger(settings).takeIf { it != ALL_LEDGERS } ?: s.ledgers.firstOrNull()?.id ?: 0
                saving = true
                scope.launch {
                    // Its bill at the lot day's rate, as a bill's editor gives it (data/Rates.kt billRate).
                    val rate = if (accountId == null || holding.currency == s.baseCurrency) null else {
                        repo.rates.ensureDay(day, listOf(holding.currency), s.rates.map { it.code })
                        repo.rates.billRate(holding.currency, day, s::rate, basis = before)
                    }
                    val bill = accountId?.let { s.lotBill(lot, holding, it, ledgerId, atMillis, before, rate) }
                    repo.saveLot(lot, bill)
                    nav.leavePage()
                }
            }
        }
    }
    when (dialog) {
        "date" -> DateDialog(initial = day, onDismiss = { dialog = null }) {
            day = it
            dialog = null
        }
        "account" -> AccountDialog(s.accounts.filter { !it.archived }, allowNone = true, onDismiss = { dialog = null }, selected = accountId) {
            accountId = it
            dialog = null
        }
    }
    if (confirm && existing != null) {
        ConfirmDialog("Delete this lot?", "The transfer it recorded goes with it.", onDismiss = { confirm = false }) {
            confirm = false
            repo.deleteLot(existing)
            nav.leavePage()
        }
    }
}

// ---- the value page ----------------------------------------------------------------------------

/** A valued holding's worth from a day on (ValueEditScreen); [day] is the one being changed, or [NO_DATE]. */
@Composable
fun ValueEditScreen(holdingId: Long, day: Long) {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val context = LocalContext.current
    val holding = s.holdings.firstOrNull { it.id == holdingId }
    val existing = remember { s.valuations.firstOrNull { it.holdingId == holdingId && it.epochDay == day } }
    var amount by remember { mutableStateOf(existing?.let { Calculator.format(Money.fromCents(it.valueCents)) } ?: "") }
    var date by remember { mutableStateOf(existing?.let { LocalDate.ofEpochDay(it.epochDay) } ?: LocalDate.now()) }
    var picking by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    if (holding == null) {
        Page("Value") { EmptyNote("This holding no longer exists") }
        return
    }
    Page(
        if (existing != null) "Edit value" else "Add value",
        actions = { if (existing != null) IconButton({ confirm = true }) { Icon(Icons.Filled.Delete, "Delete", tint = Color(0xFFFF3B30)) } },
    ) {
        ScrollBody {
            AmountField("Value (${holding.currency})", amount) { amount = it }
            Panel { ListRow("Date", dayText(date, LocalDate.now())) { picking = true } }
            PrimaryButton("Save", Modifier.fillMaxWidth()) {
                val cents = f.parse(amount, holding.currency)
                if (amount.isBlank() || cents == null) {
                    Toast.makeText(context, "Please enter the value", Toast.LENGTH_SHORT).show()
                    return@PrimaryButton
                }
                repo.replaceValuation(existing, Valuation(holding.id, date.toEpochDay(), cents))
                nav.leavePage()
            }
        }
    }
    if (picking) {
        DateDialog(initial = date, onDismiss = { picking = false }) {
            date = it
            picking = false
        }
    }
    if (confirm && existing != null) {
        ConfirmDialog("Delete this value?", "", onDismiss = { confirm = false }) {
            confirm = false
            repo.deleteValuation(existing)
            nav.leavePage()
        }
    }
}

// ---- New and Edit holding ----------------------------------------------------------------------

/**
 * New or Edit holding: its kind, name, symbol (priced ones, shown with its latest price), currency,
 * whether it counts in net assets, and a note; a new valued one can come with its value today. One
 * with lots stays priced and one with values stays valued.
 */
@Composable
fun HoldingEditScreen(id: Long) {
    val s = snap()
    val settings = prefs()
    val f = fmt()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val existing = remember { s.holdings.firstOrNull { it.id == id } }
    val book = s.holdingBook()
    val hasLots = existing != null && book.lotsOf(existing.id).isNotEmpty()
    val hasValues = existing != null && book.valuesOf(existing.id).isNotEmpty()
    var kind by remember { mutableIntStateOf(existing?.kind ?: HoldingKind.SHARES) }
    var name by remember { mutableStateOf(existing?.name?.trim().orEmpty()) }
    var symbol by remember { mutableStateOf(existing?.symbol.orEmpty()) }
    var currency by remember { mutableStateOf(existing?.currency ?: settings.baseCurrency) }
    var currencyPicked by remember { mutableStateOf(existing != null) }
    var included by remember { mutableStateOf(existing?.includeInTotal ?: true) }
    var note by remember { mutableStateOf(existing?.note.orEmpty()) }
    var value by remember { mutableStateOf("") }
    var pickCurrency by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    val priced = HoldingKind.priced(kind)
    fun allowed(k: Int) = !(hasLots && !HoldingKind.priced(k)) && !(hasValues && HoldingKind.priced(k))
    val clean = Symbols.clean(symbol)
    val latest = if (priced && Symbols.valid(clean)) book.latestPrice(clean) else null
    Page(if (existing == null) "New holding" else "Edit holding") {
        ScrollBody {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                HOLDING_KINDS.chunked(3).forEach { row ->
                    Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        row.forEach { (k, named) ->
                            val enabled = allowed(k)
                            Selectable(k == kind, Modifier.weight(1f).fillMaxHeight(), onClick = { if (enabled) kind = k }) {
                                Column(
                                    Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).padding(vertical = 10.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                ) {
                                    Box(Modifier.then(if (enabled) Modifier else Modifier.background(Color.Transparent))) { Bubble(named.second, 36.dp) }
                                    Text(
                                        named.first,
                                        Modifier.padding(top = 4.dp, start = 4.dp, end = 4.dp),
                                        style = MaterialTheme.typography.bodySmall,
                                        textAlign = TextAlign.Center,
                                        color = if (enabled) Color.Unspecified else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
                                        maxLines = 2,
                                    )
                                }
                            }
                        }
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Bubble(kindIcon(kind), 56.dp)
                WalletField(name, { name = it }, Modifier.padding(start = 12.dp).weight(1f), "Name")
            }
            if (priced) {
                Column {
                    Muted("Symbol", Modifier.padding(bottom = 4.dp))
                    WalletField(
                        symbol,
                        {
                            symbol = it
                            // A symbol with prices brings their currency, unless one was picked.
                            val p = Symbols.clean(it).takeIf(Symbols::valid)?.let(book::latestPrice)
                            if (p != null && !currencyPicked && p.currency in s.currencyChoices(settings.baseCurrency)) currency = p.currency
                        },
                        Modifier.fillMaxWidth(),
                        "VAS.AX",
                        plain = androidx.compose.ui.text.input.KeyboardType.Ascii,
                    )
                    when {
                        clean.isEmpty() -> {}
                        !Symbols.valid(clean) -> Text("Not a symbol", Modifier.padding(top = 4.dp), color = f.expenseColor, style = MaterialTheme.typography.bodyMedium)
                        latest != null -> Muted(priceText(latest, LocalDate.now()), Modifier.padding(top = 4.dp))
                        else -> Text("No price", Modifier.padding(top = 4.dp), color = AMBER, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            } else if (existing == null) {
                AmountField("Value", value) { value = it }
            }
            Panel {
                ListRow("Currency", currency) { pickCurrency = true }
                Divider()
                SwitchRow("Count in net assets", included) { included = it }
            }
            WalletField(note, { note = it }, Modifier.fillMaxWidth(), "Notes", singleLine = false)
            PrimaryButton("Save", Modifier.fillMaxWidth(), enabled = !saving) {
                fun toast(text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()
                if (name.isBlank()) return@PrimaryButton toast("Please enter a name")
                if (priced && !Symbols.valid(clean)) return@PrimaryButton toast("Please enter a symbol")
                val cents = if (!priced && existing == null && value.isNotBlank()) f.parse(value, currency) ?: return@PrimaryButton toast("Please enter the value") else null
                val holding = (existing ?: Holding(name = "", sort = s.holdings.size)).copy(
                    name = name.trim(),
                    kind = kind,
                    symbol = if (priced) clean else "",
                    currency = currency,
                    includeInTotal = included,
                    note = note.trim(),
                )
                saving = true
                scope.launch {
                    val saved = repo.saveHolding(holding)
                    if (cents != null) repo.replaceValuation(null, Valuation(saved, LocalDate.now().toEpochDay(), cents))
                    nav.leavePage()
                }
            }
            Spacer(Modifier.height(4.dp))
        }
    }
    if (pickCurrency) {
        CurrencyDialog({ pickCurrency = false }, selected = currency) {
            currency = it
            currencyPicked = true
            pickCurrency = false
        }
    }
}
