package com.xern.xrnwal.ui

import androidx.compose.foundation.layout.FlowRow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.draw.drawBehind
import androidx.compose.material3.ColorScheme
import androidx.compose.material.icons.filled.KeyboardDoubleArrowDown
import androidx.compose.material.icons.filled.SwapVert
import androidx.compose.material3.ripple
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.ui.res.painterResource
import androidx.compose.foundation.Image
import android.view.HapticFeedbackConstants
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.ui.composed
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBackIos
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.*
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.*
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.navigation.NavHostController
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.BalanceAdjustment
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.Draft
import com.xern.xrnwal.data.DraftState
import com.xern.xrnwal.data.Recorded
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Repository
import com.xern.xrnwal.data.SavingsDeposit
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.lotOfBill
import com.xern.xrnwal.data.newBillLedger
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.domain.Dates
import java.time.LocalDate
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

val CardShape = RoundedCornerShape(18.dp)

/**
 * Closes the current page. A second tap lands while the page is still sliding away, and must not close
 * Home as well, which would leave a blank app with no way back.
 */
fun NavHostController.leavePage() {
    if (previousBackStackEntry != null) popBackStack()
}

@Composable
fun Page(
    title: String,
    modifier: Modifier = Modifier,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    val nav = LocalNav.current
    Column(
        modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding(),
    ) {
        TopBar(title, onBack ?: { nav.leavePage() }, actions)
        content()
    }
}

@Composable
fun TopBar(title: String, onBack: (() -> Unit)?, actions: @Composable RowScope.() -> Unit = {}) {
    Box(Modifier.fillMaxWidth().height(64.dp)) {
        if (onBack != null) {
            IconButton(onClick = onBack, Modifier.align(Alignment.CenterStart).padding(start = 8.dp)) {
                Icon(Icons.AutoMirrored.Filled.ArrowBackIos, "Back", Modifier.size(22.dp))
            }
        }
        Text(
            title,
            Modifier.align(Alignment.Center).padding(horizontal = 56.dp),
            style = MaterialTheme.typography.titleLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Row(
            Modifier.align(Alignment.CenterEnd).padding(end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            content = actions,
        )
    }
}

/** A scrolling body with the standard side gutter. */
@Composable
fun ColumnScope.ScrollBody(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier
            .weight(1f)
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp)
            .navigationBarsPadding()
            .padding(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
        content = content,
    )
}

@Composable
fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(modifier.fillMaxWidth(), shape = CardShape, color = MaterialTheme.colorScheme.surface) {
        Column(content = content)
    }
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.padding(top = 6.dp, bottom = 2.dp), style = MaterialTheme.typography.titleMedium)
}

@Composable
fun Muted(text: String, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE) {
    Text(
        text,
        modifier,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium,
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
fun Divider() {
    HorizontalDivider(color = MaterialTheme.colorScheme.outline, thickness = 0.5.dp)
}

@Composable
fun ListRow(
    title: String,
    value: String? = null,
    subtitle: String? = null,
    chevron: Boolean = true,
    valueColor: Color = Color.Unspecified,
    onClick: (() -> Unit)? = null,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 18.dp, vertical = 17.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (subtitle != null) Muted(subtitle, Modifier.padding(top = 3.dp))
        }
        if (value != null) {
            Text(
                value,
                Modifier.padding(start = 12.dp).widthIn(max = 200.dp),
                color = valueColor,
                style = MaterialTheme.typography.bodyLarge,
                textAlign = TextAlign.End,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (chevron && onClick != null) {
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, Modifier.size(24.dp))
        }
    }
}

@Composable
fun SwitchRow(title: String, checked: Boolean, subtitle: String? = null, onChange: (Boolean) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable { onChange(!checked) }
            .padding(horizontal = 18.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (subtitle != null) Muted(subtitle, Modifier.padding(top = 3.dp))
        }
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(
                checkedTrackColor = MaterialTheme.colorScheme.primary,
                checkedThumbColor = Color.Black,
            ),
        )
    }
}

/**
 * Draws a stored icon: its colour drawing, else the app's symbol for it, else the text itself. A
 * colour drawing keeps its own colours, so [tint] only applies to symbols.
 */
@Composable
fun Glyph(icon: String, size: Dp, tint: Color? = null) {
    val drawing = Art.drawable(icon)
    if (drawing != null) {
        Image(painterResource(drawing), null, Modifier.size(size))
        return
    }
    val vector = Art.vector(icon)
    if (vector != null) {
        Icon(vector, null, Modifier.size(size), tint = tint ?: Art.tint(icon) ?: LocalContentColor.current)
    } else {
        Text(Art.text(icon), fontSize = with(LocalDensity.current) { size.toSp() }, textAlign = TextAlign.Center)
    }
}

/** The icon's own colour, faintly, so a list of categories reads by colour as well as by shape. */
@Composable
fun softTint(icon: String): Color =
    Art.tint(icon)?.copy(alpha = 0.16f) ?: MaterialTheme.colorScheme.surfaceVariant

/**
 * What a category's circle is filled with. Every colour drawing sits on the same plain grey, as it
 * brings its own colour; the few mostly dark ones are drawn lighter to suit (tools/fluent_icons.py).
 * A symbol gets its own colour, faintly.
 */
fun bubbleColour(icon: String, colors: ColorScheme): Color =
    if (Art.drawable(icon) == null) Art.tint(icon)?.copy(alpha = 0.16f) ?: colors.surfaceVariant else colors.surfaceVariant

@Composable
fun bubbleColour(icon: String): Color = bubbleColour(icon, MaterialTheme.colorScheme)

/** An icon in a circle. An account passes its own [background], and a symbol on it turns white to suit. */
@Composable
fun Bubble(icon: String, size: Dp = 56.dp, background: Color? = null) {
    val colour = Art.drawable(icon) != null
    Box(
        Modifier.size(size).clip(CircleShape).background(background ?: bubbleColour(icon)),
        contentAlignment = Alignment.Center,
    ) {
        Glyph(icon, size * if (colour) 0.6f else 0.56f, if (background != null) Color.White else null)
    }
}

@Composable
fun PrimaryButton(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        modifier.height(54.dp),
        enabled = enabled,
        shape = RoundedCornerShape(28.dp),
    ) {
        Text(text, fontSize = 18.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun GhostButton(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        modifier.height(50.dp),
        shape = RoundedCornerShape(28.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.onSurface),
        colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
    ) {
        Text(text, fontSize = 17.sp)
    }
}

@Composable
fun Pill(text: String, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(
        modifier
            .clip(RoundedCornerShape(20.dp))
            .background(if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant)
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            color = if (selected) Color.Black else MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 1,
        )
    }
}

/** Underlined tab label used for Expenses / Income / Transfer style switches. */
@Composable
fun UnderlineTabs(tabs: List<String>, selected: Int, modifier: Modifier = Modifier, onSelect: (Int) -> Unit) {
    Row(modifier.fillMaxWidth()) {
        tabs.forEachIndexed { index, label ->
            Column(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { onSelect(index) }
                    .padding(vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // The chosen tab is struck through its lower half with a marker, swept in from the
                // left as a highlighter would be, the way the reference marks its tabs.
                val reveal by animateFloatAsState(
                    if (index == selected) 1f else 0f,
                    tween(if (index == selected) 220 else 120),
                    label = "marker",
                )
                val marker = MaterialTheme.colorScheme.primary
                Text(
                    label,
                    Modifier.padding(bottom = 7.dp).drawBehind {
                        if (reveal > 0f) {
                            val left = -size.width * 0.08f
                            val full = size.width * 1.16f
                            rotate(-2.5f, Offset(size.width / 2, size.height * 0.72f)) {
                                drawRoundRect(
                                    marker,
                                    topLeft = Offset(left, size.height * 0.5f),
                                    size = Size(full * reveal, size.height * 0.42f),
                                    cornerRadius = CornerRadius(size.height * 0.2f),
                                )
                            }
                        }
                    },
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
fun Ring(
    fraction: Float,
    modifier: Modifier = Modifier,
    size: Dp = 96.dp,
    stroke: Dp = 11.dp,
    center: @Composable BoxScope.() -> Unit = {},
) {
    val track = MaterialTheme.colorScheme.surfaceVariant
    val tint = MaterialTheme.colorScheme.primary
    Box(modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val width = stroke.toPx()
            val arc = Size(this.size.width - width, this.size.height - width)
            val origin = Offset(width / 2, width / 2)
            drawArc(track, 0f, 360f, false, origin, arc, style = Stroke(width))
            drawArc(
                tint, -90f, 360f * fraction.coerceIn(0f, 1f), false, origin, arc,
                style = Stroke(width, cap = StrokeCap.Round),
            )
        }
        center()
    }
}

@Composable
fun EmptyNote(text: String, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) {
        Muted(text)
    }
}

/**
 * Category, account and note on one row; the same row is used by every list of bills. On [account]'s
 * page a transfer reads as money in or out of that account, in its currency, the fee under it on the
 * paying side ([Snapshot.sideOf]). On [person]'s page every bill reads as what it did to their
 * balance ([Snapshot.personEffect]).
 */
@Composable
@OptIn(ExperimentalFoundationApi::class)
fun BillRow(
    bill: Bill,
    snapshot: Snapshot,
    showDate: Boolean = false,
    showAccount: Boolean? = null,
    rank: Int? = null,
    account: Account? = null,
    person: Account? = null,
    categories: Set<Long> = emptySet(),
    onLongClick: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val settings = prefs()
    val f = fmt()
    val source = remember { MutableInteractionSource() }
    val parts = if (bill.type == BillType.TRANSFER) emptyList() else snapshot.partsOf(bill.id)
    Column(
        Modifier
            .fillMaxWidth()
            .springPress(source, depth = 0.97f)
            .combinedClickable(source, ripple(), onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box {
                if (parts.size > 1) {
                    SplitBubble(parts.map { snapshot.categoryById[it.categoryId]?.icon ?: "⭐" }, 50.dp)
                } else {
                    Bubble(if (bill.type == BillType.TRANSFER) "🪙" else snapshot.categoryById[bill.categoryId]?.icon ?: "⭐", 50.dp)
                }
                if (rank != null) {
                    Box(
                        Modifier
                            .align(Alignment.BottomEnd)
                            .size(20.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.primary),
                        contentAlignment = Alignment.Center,
                    ) { Text(rank.toString(), color = Color.Black, fontSize = 11.sp) }
                }
            }
            Column(Modifier.padding(start = 14.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                if (bill.type == BillType.TRANSFER) {
                    // A lot's transfer has the holding on its side with no account (ui/Holdings.kt).
                    val none = snapshot.lotOfBill(bill.id)?.first?.name?.trim() ?: "No account"
                    val from = snapshot.accountOrPerson(bill.accountId)?.name ?: none
                    val to = snapshot.accountOrPerson(bill.toAccountId)?.name ?: none
                    // From over To with a small arrow down between, as the reference writes a transfer.
                    Text(from, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Icon(Icons.Filled.KeyboardDoubleArrowDown, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary)
                    Text(to, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (bill.note.isNotEmpty()) Muted(bill.note, maxLines = 1)
                } else {
                    Text(
                        snapshot.billTitle(bill),
                        style = MaterialTheme.typography.bodyLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    // A person who paid is named even where accounts aren't: you owe them for it.
                    val payer = snapshot.accountOrPerson(bill.accountId)
                    val byPerson = payer?.kind == AccountKind.PERSON
                    val account = payer?.name?.trim().takeIf { showAccount ?: (byPerson || settings.showAccountOnCard) }
                    val sharers = if (bill.type == BillType.EXPENSE && !byPerson) {
                        snapshot.sharesOf(bill.id).mapNotNull { snapshot.personById[it.accountId]?.name?.trim() }
                    } else {
                        emptyList()
                    }
                    val with = if (sharers.isEmpty()) null else "with ${sharers.joinToString(", ")}"
                    val detail = listOfNotNull(account, with, bill.note.ifEmpty { null }).joinToString("  ")
                    if (detail.isNotEmpty()) Muted(detail, maxLines = 2)
                }
                val tags = snapshot.tagsOf(bill.id)
                if (settings.showTagsOnCard && tags.isNotEmpty()) {
                    Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        tags.forEach { TagChip(it.name, Color(it.color)) }
                    }
                }
            }
            Column(
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(3.dp),
                modifier = Modifier.padding(start = 12.dp),
            ) {
                val side = if (bill.type == BillType.TRANSFER && account != null) snapshot.sideOf(bill, account) else null
                if (person != null) {
                    val moved = snapshot.personEffect(bill, person)
                    Text(
                        f.signed(moved, person.currency),
                        color = if (moved < 0) f.expenseColor else f.incomeColor,
                        style = MaterialTheme.typography.bodyLarge,
                    )
                } else if (side != null) {
                    Text(
                        f.signed(side.cents, account!!.currency),
                        color = if (side.cents < 0) f.expenseColor else f.incomeColor,
                        style = MaterialTheme.typography.bodyLarge,
                    )
                    if (side.feeCents != 0L) Muted("Fee ${f.money(side.feeCents, account.currency)}")
                } else {
                    val color = when (bill.type) {
                        BillType.EXPENSE -> f.expenseColor
                        BillType.INCOME -> f.incomeColor
                        else -> MaterialTheme.colorScheme.onSurface
                    }
                    // In a list of one category, the part of the bill that is in it.
                    val part = snapshot.partIn(bill, categories)
                    val shown = part ?: bill.amountCents
                    val cents = if (bill.type == BillType.EXPENSE) -shown else shown
                    Text(
                        if (bill.type == BillType.TRANSFER) f.money(cents, bill.currency) else f.signed(cents, bill.currency),
                        color = color,
                        style = MaterialTheme.typography.bodyLarge,
                    )
                    if (part != null) Muted("of ${f.money(bill.amountCents, bill.currency)}")
                }
                Muted(
                    if (showDate) Dates.full(bill.dateTime) else Dates.time(bill.dateTime),
                )
            }
        }
        if (parts.size > 1) {
            FlowRow(
                Modifier.padding(start = 64.dp, top = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                parts.forEach { part ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Glyph(snapshot.categoryById[part.categoryId]?.icon ?: "⭐", 18.dp)
                        Muted(f.money(part.amountCents, bill.currency), Modifier.padding(start = 6.dp))
                    }
                }
            }
        }
    }
}

/** A split bill's circle, shared by its two largest parts' [icons], with "+1" under them for a third. */
@Composable
private fun SplitBubble(icons: List<String>, size: Dp) {
    val more = icons.size - 2
    Column(
        Modifier.size(size).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(1.dp)) {
            icons.take(2).forEach { Glyph(it, size * if (more > 0) 0.36f else 0.42f) }
        }
        if (more > 0) Text("+$more", fontSize = 11.sp, lineHeight = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/**
 * A correction of an account's balance among its bills, as the reference shows one: the account with a
 * small up-and-down mark, the balance it was set to, and the difference in the colour of income or of
 * an expense, though it is neither.
 */
@Composable
fun AdjustmentRow(adjustment: BalanceAdjustment, snapshot: Snapshot, onClick: () -> Unit) {
    val f = fmt()
    val account = snapshot.accountById[adjustment.accountId]
    val currency = account?.currency ?: f.base
    val source = remember { MutableInteractionSource() }
    Row(
        Modifier
            .fillMaxWidth()
            .springPress(source, depth = 0.97f)
            .clickable(source, ripple(), onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box {
            if (account != null) AccountBubble(account.name, account.icon, account.color, 50.dp) else Bubble("💳", 50.dp)
            Box(
                Modifier
                    .align(Alignment.TopStart)
                    .size(19.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primary),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Filled.SwapVert, null, Modifier.size(14.dp), tint = Color.Black) }
        }
        Column(Modifier.padding(start = 14.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(account?.name?.trim() ?: "No account", style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Muted("After adjust: ${f.plain(adjustment.afterCents)}", maxLines = 1)
        }
        Column(
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(3.dp),
            modifier = Modifier.padding(start = 12.dp),
        ) {
            val difference = adjustment.differenceCents
            Text(
                f.signed(difference, currency),
                color = if (difference < 0) f.expenseColor else f.incomeColor,
                style = MaterialTheme.typography.bodyLarge,
            )
            Muted(Dates.time(adjustment.dateTime))
        }
    }
}

@Composable
fun TagChip(name: String, color: Color) {
    Box(
        Modifier
            .clip(RoundedCornerShape(7.dp))
            .background(color.copy(alpha = 0.22f))
            .padding(horizontal = 8.dp, vertical = 2.dp),
    ) { Text(name, color = color, fontSize = 13.sp) }
}

@Composable
fun DayHeader(date: LocalDate, bills: List<Bill>, categories: Set<Long> = emptySet()) {
    val f = fmt()
    val totals = snap().totals(bills, categories)
    Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 12.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        val prefix = if (date == LocalDate.now()) "Today " else ""
        Text(prefix + Dates.dayHeader(date), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
        if (totals.expense != 0L) {
            Arrow(f.expenseArrow, f.expenseArrowColor)
            Text(" ${f.money(totals.expense)}")
        }
        if (totals.income != 0L) {
            Spacer(Modifier.width(8.dp))
            Arrow(f.incomeArrow, f.incomeArrowColor)
            Text(" ${f.money(totals.income)}")
        }
    }
}

/**
 * Deletes and copies that can be taken back for a few seconds, instead of asking first. [ledgerPick]
 * gives the ledger picked on Home for the moment ([AppUi.ledgerPick]), which a bill made here starts in.
 */
class BillUndo(private val repo: Repository, private val scope: CoroutineScope, private val ledgerPick: () -> Long? = { null }) {
    val host = SnackbarHostState()

    /** Undo puts the bill back whole: its tags, and the parts and shares it was split into (docs/next.md part 3). */
    fun delete(bill: Bill, tagIds: List<Long>) {
        val s = repo.snapshot.value
        val parts = s.partsOf(bill.id)
        val shares = s.sharesOf(bill.id)
        repo.deleteBill(bill.id)
        offer("Bill deleted") { repo.saveBill(bill, tagIds, parts, shares) }
    }

    /** Takes [deposit] back from its savings plan. */
    fun delete(deposit: SavingsDeposit) {
        scope.launch {
            repo.deleteDeposit(deposit.id)
            offer("Deposit deleted") { repo.restoreDeposit(deposit) }
        }
    }

    /** The bill again for today, split and shared as it was. */
    fun copyToToday(bill: Bill, tagIds: List<Long>) {
        scope.launch {
            val s = repo.snapshot.value
            val copy = s.againToday(bill, System.currentTimeMillis(), s.newBillLedger(ledgerPick()))
            val id = repo.saveBill(copy, tagIds, s.partsOf(bill.id), s.sharesOf(bill.id))
            repo.store.update { it.recorded(copy, new = true) }
            offer("Added again for today") { repo.deleteBill(id) }
        }
    }

    /** Records a bill to confirm as it stands, or under [categoryId]. */
    fun record(draft: Draft, categoryId: Long? = null) {
        scope.launch { repo.recordDraft(draft.id, categoryId, ledgerPick())?.let { recorded(listOf(it)) } }
    }

    /** Records each of [drafts] as it stands, with one Undo for them all. */
    fun recordAll(drafts: List<Draft>) {
        val pick = ledgerPick()
        scope.launch { recorded(drafts.mapNotNull { repo.recordDraft(it.id, ledgerPick = pick) }) }
    }

    fun recorded(recorded: List<Recorded>) {
        if (recorded.isEmpty()) return
        // Newest first: each shop goes back through what it was.
        offer(if (recorded.size == 1) "Bill recorded" else "${recorded.size} bills recorded") { recorded.reversed().forEach { repo.unrecord(it) } }
    }

    /** Closes a bill to confirm without recording it here, as one of [DraftState]. */
    fun close(draft: Draft, state: Int) {
        scope.launch {
            val before = repo.closeDraft(draft.id, state) ?: return@launch
            val message = when (state) {
                DraftState.MATCHED -> "Already in"
                DraftState.TURNED_DOWN -> "Not a bill"
                else -> "Done"
            }
            offer(message) { repo.putDraft(before) }
        }
    }

    private fun offer(message: String, undo: suspend () -> Unit) {
        scope.launch {
            host.currentSnackbarData?.dismiss()
            if (host.showSnackbar(message, "Undo", duration = SnackbarDuration.Long) == SnackbarResult.ActionPerformed) undo()
        }
    }
}

val LocalBillUndo = staticCompositionLocalOf<BillUndo> { error("No undo") }

@Composable
fun UndoBar(undo: BillUndo, modifier: Modifier = Modifier) {
    SnackbarHost(undo.host, modifier) {
        Snackbar(
            it,
            shape = RoundedCornerShape(14.dp),
            containerColor = Color(0xFF2C2C2F),
            contentColor = Color.White,
            actionColor = MaterialTheme.colorScheme.primary,
        )
    }
}

/** A small buzz, because a gesture has no button to show it worked. Follows the Haptic feedback setting. */
@Composable
fun rememberTick(): () -> Unit = rememberHaptic(HapticFeedbackConstants.CONTEXT_CLICK)

/** A buzz of the [kind] given (a HapticFeedbackConstants value), only while haptic feedback is on. */
@Composable
fun rememberHaptic(kind: Int): () -> Unit {
    val view = LocalView.current
    val on = prefs().hapticsOn
    return remember(view, on, kind) { { if (on) view.performHapticFeedback(kind) } }
}

/**
 * Keys and buttons sink under a finger and spring back with a little bounce, so a press is felt as
 * well as seen. A spring rather than a fixed-length fade: a quick tap still dips, and the way back
 * overshoots slightly before it settles.
 */
@Composable
fun pressedScale(source: InteractionSource, depth: Float = 0.92f): Float {
    val pressed by source.collectIsPressedAsState()
    return animateFloatAsState(
        if (pressed) depth else 1f,
        if (pressed) spring(dampingRatio = 1f, stiffness = Spring.StiffnessHigh) else spring(dampingRatio = 0.45f, stiffness = Spring.StiffnessMedium),
        label = "press",
    ).value
}

/** [pressedScale] as a modifier, with the [source] the clickable beside it uses. */
fun Modifier.springPress(source: InteractionSource, depth: Float = 0.92f): Modifier = composed {
    val scale = pressedScale(source, depth)
    graphicsLayer { scaleX = scale; scaleY = scale }
}

private val DeleteRed = Color(0xFFE5342B)

/** A bill that answers to a long press as well as a tap. A swipe belongs to the page around it. */
@Composable
private fun ActionBillRow(bill: Bill, snapshot: Snapshot, showAccount: Boolean?, account: Account?, categories: Set<Long> = emptySet(), onOpen: (Bill) -> Unit) {
    val undo = LocalBillUndo.current
    val nav = LocalNav.current
    val tick = rememberTick()
    var menu by remember { mutableStateOf(false) }
    val tags = snapshot.tagIdsOf(bill.id)
    Box {
        BillRow(bill, snapshot, showAccount = showAccount, account = account, categories = categories, onLongClick = { tick(); menu = true }) { onOpen(bill) }
        AppMenu(menu, { menu = false }, offset = DpOffset(16.dp, 0.dp)) {
            DropdownMenuItem(
                { Text("Edit") },
                { menu = false; nav.navigate("edit?id=${bill.id}") },
                leadingIcon = { Icon(Icons.Filled.Edit, null) },
            )
            DropdownMenuItem(
                { Text("Add again today") },
                { menu = false; undo.copyToToday(bill, tags) },
                leadingIcon = { Icon(Icons.Filled.ContentCopy, null) },
            )
            DropdownMenuItem(
                { Text("Delete", color = DeleteRed) },
                { menu = false; undo.delete(bill, tags) },
                leadingIcon = { Icon(Icons.Filled.Delete, null, tint = DeleteRed) },
            )
        }
    }
}

/** A day of a list of bills, with the balance corrections made on it. */
data class BillDay(val date: LocalDate, val bills: List<Bill>, val adjustments: List<BalanceAdjustment> = emptyList())

/** [bills] by day in the order they come, newest first; with [adjustments], the days of those too, newest first. */
fun billDays(bills: List<Bill>, adjustments: List<BalanceAdjustment> = emptyList()): List<BillDay> {
    val byDay = bills.groupBy { it.date }
    if (adjustments.isEmpty()) return byDay.map { (date, group) -> BillDay(date, group) }
    val corrected = adjustments.groupBy { it.date }
    return (byDay.keys + corrected.keys).sortedDescending().map { BillDay(it, byDay[it].orEmpty(), corrected[it].orEmpty()) }
}

/**
 * A page's body that goes on into every bill of something, as [ScrollBody] with [BillDays] in it, but with
 * only the days in sight made: an everyday account comes to hold thousands of bills, and made all at once
 * they held its page up as it opened.
 */
@Composable
fun ColumnScope.BillsBody(
    days: List<BillDay>,
    snapshot: Snapshot,
    showAccount: Boolean? = null,
    account: Account? = null,
    onOpen: (Bill) -> Unit,
    top: @Composable ColumnScope.() -> Unit,
) {
    val foot = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() + 24.dp
    LazyColumn(
        Modifier.weight(1f).fillMaxWidth(),
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = foot),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        item { Column(verticalArrangement = Arrangement.spacedBy(16.dp), content = top) }
        items(days, key = { it.date.toEpochDay() }) { day ->
            BillDays(day.bills, snapshot, showAccount, day.adjustments, account, onOpen = onOpen)
        }
    }
}

/** Bills grouped into day cards, newest first. On [account]'s page, or in a list of [categories], see [BillRow]. */
@Composable
fun BillDays(
    bills: List<Bill>,
    snapshot: Snapshot,
    showAccount: Boolean? = null,
    adjustments: List<BalanceAdjustment> = emptyList(),
    account: Account? = null,
    categories: Set<Long> = emptySet(),
    onOpen: (Bill) -> Unit,
) {
    if (adjustments.isNotEmpty()) {
        BillAndAdjustmentDays(bills, adjustments, snapshot, showAccount, account, onOpen)
        return
    }
    billDays(bills).forEach { (date, group) ->
        Column {
            DayHeader(date, group, categories)
            Panel {
                group.forEachIndexed { index, bill ->
                    if (index > 0) HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outline, thickness = 0.5.dp)
                    key(bill.id) { ActionBillRow(bill, snapshot, showAccount, account, categories, onOpen) }
                }
            }
        }
    }
}

/**
 * An account's bills with its balance corrections among them by time, newest day first. A day's totals
 * leave the corrections out, as the reference's do: they are neither spending nor income.
 */
@Composable
private fun BillAndAdjustmentDays(
    bills: List<Bill>,
    adjustments: List<BalanceAdjustment>,
    snapshot: Snapshot,
    showAccount: Boolean?,
    account: Account?,
    onOpen: (Bill) -> Unit,
) {
    val nav = LocalNav.current
    billDays(bills, adjustments).forEach { (date, group, corrections) ->
        val rows = (group.map { it.atMillis to it } + corrections.map { it.atMillis to it })
            .sortedByDescending { it.first }
            .map { it.second }
        Column {
            DayHeader(date, group)
            Panel {
                rows.forEachIndexed { index, row ->
                    if (index > 0) HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outline, thickness = 0.5.dp)
                    when (row) {
                        is Bill -> key(row.id) { ActionBillRow(row, snapshot, showAccount, account, onOpen = onOpen) }
                        is BalanceAdjustment -> key("adjustment-${row.id}") {
                            AdjustmentRow(row, snapshot) { nav.navigate("adjustment/${row.id}") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun DialogCard(onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    AppDialog(onDismiss) {
        Surface(Modifier.fillMaxWidth(), shape = CardShape, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
            Column(Modifier.padding(20.dp), content = content)
        }
    }
}

@Composable
fun CancelConfirmRow(onCancel: () -> Unit, onConfirm: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        IconAction(Icons.Filled.Close, "Cancel", onCancel)
        IconAction(Icons.Filled.Check, "Confirm", onConfirm)
    }
}

@Composable
fun IconAction(icon: ImageVector, label: String, onClick: () -> Unit) {
    IconButton(onClick = onClick) { Icon(icon, label, Modifier.size(26.dp)) }
}

@Composable
fun InputDialog(
    title: String,
    initial: String = "",
    numeric: Boolean = false,
    placeholder: String = "",
    password: Boolean = false,
    below: (@Composable () -> Unit)? = null,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by remember { mutableStateOf(initial) }
    DialogCard(onDismiss) {
        Text(title, Modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(16.dp))
        WalletField(text, { text = it }, Modifier.fillMaxWidth(), placeholder, numeric, password = password)
        below?.invoke()
        CancelConfirmRow(onDismiss) { onConfirm(text.trim()) }
    }
}

@Composable
fun WalletField(
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    numeric: Boolean = false,
    singleLine: Boolean = true,
    password: Boolean = false,
    plain: KeyboardType? = null,
) {
    TextField(
        value = value,
        onValueChange = onChange,
        modifier = modifier,
        placeholder = { Text(placeholder) },
        singleLine = singleLine,
        shape = RoundedCornerShape(10.dp),
        keyboardOptions = when {
            numeric -> KeyboardOptions(keyboardType = KeyboardType.Decimal)
            password -> KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false)
            plain != null -> KeyboardOptions(keyboardType = plain, autoCorrectEnabled = false)
            else -> KeyboardOptions.Default
        },
        visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
        colors = TextFieldDefaults.colors(
            focusedIndicatorColor = Color.Transparent,
            unfocusedIndicatorColor = Color.Transparent,
            focusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
        ),
    )
}

@Composable
fun ConfirmDialog(
    title: String,
    message: String = "",
    confirm: String = "Delete",
    danger: Boolean = true,
    dismiss: String = "Cancel",
    onOutside: (() -> Unit)? = null,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AppAlert(
        onDismiss = onOutside ?: onDismiss,
        title = { Text(title) },
        text = if (message.isEmpty()) null else ({ Text(message) }),
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(confirm, color = if (danger) Color(0xFFFF3B30) else MaterialTheme.colorScheme.primary)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(dismiss, color = MaterialTheme.colorScheme.onSurface) }
        },
    )
}

@Composable
fun <T> OptionDialog(
    title: String,
    options: List<T>,
    selected: T? = null,
    label: (T) -> String,
    onDismiss: () -> Unit,
    onPick: (T) -> Unit,
) {
    DialogCard(onDismiss) {
        Text(title, Modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(10.dp))
        Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState())) {
            options.forEach { option ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (option == selected) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent)
                        .clickable { onPick(option) }
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(label(option), Modifier.weight(1f))
                    if (option == selected) Icon(Icons.Filled.Check, null, tint = MaterialTheme.colorScheme.primary)
                }
            }
        }
    }
}

/**
 * Long press and drag to reorder. All cells share one parent, so a cell keeps its gesture while it
 * moves between rows of the grid.
 */
@Composable
fun <T> ReorderGrid(
    items: List<T>,
    columns: Int,
    keyOf: (T) -> Any,
    onMove: (List<T>) -> Unit,
    /** The item whose row has [expansion] opened beneath it. */
    expandedKey: Any? = null,
    expansion: @Composable () -> Unit = {},
    cell: @Composable (T) -> Unit,
) {
    var order by remember(items) { mutableStateOf(items) }
    var dragged by remember { mutableStateOf<Any?>(null) }
    var dx by remember { mutableFloatStateOf(0f) }
    var dy by remember { mutableFloatStateOf(0f) }
    var cellSize by remember { mutableStateOf(IntSize(1, 1)) }
    Layout(
        content = {
            order.forEach { item ->
                val id = keyOf(item)
                key(id) {
                    Box(
                        Modifier
                            .onSizeChanged { cellSize = it }
                            .zIndex(if (dragged == id) 1f else 0f)
                            .graphicsLayer {
                                if (dragged == id) {
                                    translationX = dx
                                    translationY = dy
                                    scaleX = 1.06f
                                    scaleY = 1.06f
                                }
                            }
                            .pointerInput(id) {
                                detectDragGesturesAfterLongPress(
                                    onDragStart = {
                                        dragged = id
                                        dx = 0f
                                        dy = 0f
                                    },
                                    onDrag = { change, amount ->
                                        change.consume()
                                        dx += amount.x
                                        dy += amount.y
                                        val index = order.indexOfFirst { keyOf(it) == id }
                                        val column = index % columns
                                        val row = index / columns
                                        val nextColumn = (column + (dx / cellSize.width).roundToInt()).coerceIn(0, columns - 1)
                                        val nextRow = (row + (dy / cellSize.height).roundToInt()).coerceAtLeast(0)
                                        val target = (nextRow * columns + nextColumn).coerceIn(order.indices)
                                        if (target != index) {
                                            order = order.toMutableList().apply { add(target, removeAt(index)) }
                                            dx -= (target % columns - column) * cellSize.width
                                            dy -= (target / columns - row) * cellSize.height
                                        }
                                    },
                                    onDragEnd = {
                                        dragged = null
                                        onMove(order)
                                    },
                                    onDragCancel = {
                                        dragged = null
                                        order = items
                                    },
                                )
                            },
                    ) { cell(item) }
                }
            }
            if (expandedKey != null) Box { expansion() }
        },
    ) { measurables, constraints ->
        val width = constraints.maxWidth / columns
        val cells = if (expandedKey != null) measurables.dropLast(1) else measurables
        val panel = if (expandedKey != null) measurables.last().measure(Constraints.fixedWidth(constraints.maxWidth)) else null
        val panelRow = order.indexOfFirst { keyOf(it) == expandedKey } / columns
        val rows = cells.map { it.measure(Constraints.fixedWidth(width)) }.chunked(columns)
        val heights = rows.map { row -> row.maxOf { it.height } }
        layout(constraints.maxWidth, heights.sum() + (panel?.height ?: 0)) {
            var y = 0
            rows.forEachIndexed { rowIndex, row ->
                row.forEachIndexed { column, placeable -> placeable.placeRelative(column * width, y) }
                y += heights[rowIndex]
                if (panel != null && rowIndex == panelRow) {
                    panel.placeRelative(0, y)
                    y += panel.height
                }
            }
        }
    }
}

@Composable
fun Selectable(selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit, content: @Composable BoxScope.() -> Unit) {
    Box(
        modifier
            .clip(CardShape)
            .then(
                if (selected) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, CardShape) else Modifier,
            )
            .clickable(onClick = onClick),
        content = content,
    )
}

fun billCount(count: Int): String = if (count == 1) "1 bill" else "$count bills"
