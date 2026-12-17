package com.xern.xrnwal.ui

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.drawable.toBitmap
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xern.xrnwal.data.Allocations
import com.xern.xrnwal.data.AppChoice
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Draft
import com.xern.xrnwal.data.DraftState
import com.xern.xrnwal.data.NoticeSettings
import com.xern.xrnwal.data.Shop
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.accountNamed
import com.xern.xrnwal.data.billOf
import com.xern.xrnwal.data.categoryOf
import com.xern.xrnwal.data.choices
import com.xern.xrnwal.data.hasRate
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.domain.Dates
import com.xern.xrnwal.domain.NoticeApp
import com.xern.xrnwal.domain.NoticeReader
import com.xern.xrnwal.work.NoticeAccess
import com.xern.xrnwal.work.OemAutostart
import com.xern.xrnwal.work.RestartIssue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

// Bills read from banks' notices: what waits on Home, and the pages under Mine → Bank notices.
// docs/bank-notices.md says what each does.

private const val SHOWN = 4

private val Line @Composable get() = MaterialTheme.colorScheme.outline

@Composable
private fun RowLine() = HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = Line, thickness = 0.5.dp)

/** The notices with an amount that couldn't be read, and that no bill was made of yet. */
private val Snapshot.unread: List<Draft> get() = drafts.filter { it.state == DraftState.UNREAD && it.bills.isEmpty() }

@Composable
fun somethingToConfirm(s: Snapshot): Boolean {
    if (s.waiting.isNotEmpty() || s.shops.any { it.offered }) return true
    val seen = notices().unreadSeenId
    return s.unread.any { it.id > seen }
}

/**
 * Home's card of bills that wait, the question whether a shop's may be recorded by themselves, and how
 * many notices couldn't be read since that page was last open: a bank that changes its wording shows here.
 */
@Composable
fun ToConfirm() {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val unreadSeen = notices().unreadSeenId
    val undo = LocalBillUndo.current
    val drafts = s.waiting
    var all by remember { mutableStateOf(false) }
    val shown = if (all || drafts.size <= SHOWN + 1) drafts else drafts.take(SHOWN)
    Column {
        if (drafts.isNotEmpty()) {
            val totals = remember(s) { drafts.filter(s::hasRate).map { s.billOf(it, ledgerId = 0) }.totals(Allocations.NONE) }
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 12.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("To confirm", style = MaterialTheme.typography.titleMedium)
                Text(
                    "${drafts.size}",
                    Modifier
                        .padding(start = 8.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.primary)
                        .padding(horizontal = 9.dp, vertical = 1.dp),
                    color = Color.Black,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                )
                Spacer(Modifier.weight(1f))
                if (totals.expense != 0L) {
                    Arrow(f.expenseArrow, f.expenseArrowColor)
                    Text(" ${f.money(totals.expense)}")
                }
                if (totals.income != 0L) {
                    Spacer(Modifier.width(8.dp))
                    Arrow(f.incomeArrow, f.incomeArrowColor)
                    Text(" ${f.money(totals.income)}")
                }
                val ready = drafts.filter(s::isSettled)
                if (ready.size > 1) {
                    Text(
                        "All",
                        Modifier
                            .padding(start = 8.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { undo.recordAll(ready) }
                            .semantics { contentDescription = "Record ${ready.size}" }
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                        color = accentText(),
                        fontWeight = FontWeight.Medium,
                    )
                }
            }
        }
        Panel(Modifier.border(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.4f), CardShape)) {
            Column(Modifier.animateContentSize()) {
                shown.forEachIndexed { index, draft ->
                    if (index > 0) RowLine()
                    key(draft.id) { DraftRow(draft, s) }
                }
                if (shown.size < drafts.size) {
                    RowLine()
                    Box(Modifier.fillMaxWidth().clickable { all = true }.padding(14.dp), contentAlignment = Alignment.Center) {
                        Muted("${drafts.size - shown.size} more")
                    }
                }
                val offered = s.shops.firstOrNull { it.offered }
                offered?.let {
                    if (drafts.isNotEmpty()) RowLine()
                    OfferRow(it, s)
                }
                val unread = s.unread.count { it.id > unreadSeen }
                if (unread > 0) {
                    if (drafts.isNotEmpty() || offered != null) RowLine()
                    ListRow("Not read", "$unread") { nav.navigate("notices/unread") }
                }
            }
        }
    }
}

/** The accent where it is written with: on a light page the yellow can't be read. */
@Composable
private fun accentText(): Color =
    if (MaterialTheme.colorScheme.background == Color.Black) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface

/** Whether one tap records it: nothing about it is left to choose. */
private fun Snapshot.isSettled(draft: Draft): Boolean = hasRate(draft) && (draft.categoryId != null || draft.type == BillType.TRANSFER)

/**
 * A bill that waits, as a bill's row has it, and its ✓. Without a category the ✓ asks for one first; a
 * currency without a rate leads to Currencies.
 */
@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun DraftRow(draft: Draft, s: Snapshot) {
    val f = fmt()
    val nav = LocalNav.current
    val undo = LocalBillUndo.current
    val context = LocalContext.current
    val tick = rememberTick()
    var held by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    Row(
        Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = { nav.navigate(draftRoute(draft.id)) }, onLongClick = { tick(); held = true })
            .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        DraftBubble(draft, s)
        DraftWords(draft, s, Modifier.padding(start = 14.dp).weight(1f))
        DraftAmount(draft, f, Modifier.padding(start = 10.dp))
        if (s.hasRate(draft)) {
            val settled = s.isSettled(draft)
            Tick(if (settled) "Record" else "Record under a category", filled = settled, Modifier.padding(start = 12.dp)) {
                tick()
                if (settled) undo.record(draft) else picking = true
            }
        } else {
            Text(
                "No ${draft.currency} rate",
                Modifier.padding(start = 8.dp).clip(RoundedCornerShape(10.dp)).clickable { nav.navigate("currencies") }.padding(6.dp).widthIn(max = 64.dp),
                color = MaterialTheme.colorScheme.error,
                fontSize = 13.sp,
                textAlign = TextAlign.Center,
            )
        }
    }
    if (picking) {
        CategoryPicker(if (draft.out) BillType.EXPENSE else BillType.INCOME, s.choices(draft), onDismiss = { picking = false }) {
            picking = false
            undo.record(draft, it)
        }
    }
    if (held) {
        OptionDialog(draft.note.ifEmpty { f.money(draft.amountCents, draft.currency) }, DraftAction.entries, null, { it.label }, { held = false }) {
            held = false
            when (it) {
                DraftAction.EDIT -> nav.navigate(draftRoute(draft.id))
                DraftAction.ALREADY_IN -> undo.close(draft, DraftState.MATCHED)
                DraftAction.NOT_A_BILL -> undo.close(draft, DraftState.TURNED_DOWN)
                DraftAction.COPY_WORDING -> copyWording(context, draft.text, draft.shop)
            }
        }
    }
}

private enum class DraftAction(val label: String) {
    EDIT("Edit"),
    ALREADY_IN("Already in"),
    NOT_A_BILL("Not a bill"),
    COPY_WORDING("Copy wording"),
}

@Composable
private fun DraftBubble(draft: Draft, s: Snapshot) {
    val icon = if (draft.type == BillType.TRANSFER) "🪙" else s.categoryById[draft.categoryId]?.icon
    if (icon != null) return Bubble(icon, 50.dp)
    Box(Modifier.size(50.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
        Text("?", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 22.sp)
    }
}

/** The category over the shop, then the account where there is room. Without a category the shop takes its place. */
@Composable
private fun DraftWords(draft: Draft, s: Snapshot, modifier: Modifier = Modifier) {
    fun named(id: Long?) = s.accountById[id]?.name?.trim() ?: "No account"
    val category = s.categoryById[draft.categoryId]?.name
    val (title, detail) = when {
        draft.type == BillType.TRANSFER && draft.out -> "${named(draft.accountId)} → ${named(draft.otherAccountId)}" to draft.note
        draft.type == BillType.TRANSFER -> "${named(draft.otherAccountId)} → ${named(draft.accountId)}" to draft.note
        category != null -> category to "${draft.note}  ${named(draft.accountId)}"
        else -> draft.note.ifEmpty { "Uncategorised" } to named(draft.accountId)
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Muted(detail.trim(), maxLines = 1)
    }
}

@Composable
private fun DraftAmount(draft: Draft, f: Fmt, modifier: Modifier = Modifier) {
    val bill = remember(draft) { Snapshot().billOf(draft, ledgerId = 0) }
    Column(modifier, horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(
            when (draft.type) {
                BillType.EXPENSE -> f.signed(-draft.amountCents, draft.currency)
                BillType.INCOME -> f.signed(draft.amountCents, draft.currency)
                else -> f.money(draft.amountCents, draft.currency)
            },
            color = when (draft.type) {
                BillType.EXPENSE -> f.expenseColor
                BillType.INCOME -> f.incomeColor
                else -> MaterialTheme.colorScheme.onSurface
            },
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 1,
        )
        // The day is enough of an older one: the room is the shop's.
        Muted(if (draft.date == LocalDate.now()) Dates.time(bill.dateTime) else Dates.short(draft.date), maxLines = 1)
    }
}

@Composable
private fun Tick(label: String, filled: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val accent = MaterialTheme.colorScheme.primary
    Box(
        modifier
            .springPress(source, depth = 0.86f)
            .size(44.dp)
            .clip(CircleShape)
            .background(if (filled) accent else Color.Transparent)
            .border(2.dp, accent, CircleShape)
            .clickable(source, ripple(), onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Filled.Check, null, Modifier.size(24.dp), tint = if (filled) Color.Black else accentText()) }
}

/** After a shop's third unchanged bill. */
@Composable
private fun OfferRow(shop: Shop, s: Snapshot) {
    val repo = LocalRepo.current
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        ShopBubble(shop, s)
        Column(Modifier.padding(start = 14.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(shop.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Muted("Record by itself?", maxLines = 1)
        }
        Pill("No", false) { repo.saveShop(shop.copy(declined = true)) }
        Spacer(Modifier.width(8.dp))
        Pill("Yes", true) { repo.saveShop(shop.copy(byItself = true)) }
    }
}

/** The categories of one [type], those in [first] ahead, then the subcategories of one that has them. */
@Composable
private fun CategoryPicker(type: Int, first: List<Long>, onDismiss: () -> Unit, onPick: (Long) -> Unit) {
    val s = snap()
    var parent by remember { mutableStateOf<com.xern.xrnwal.data.Category?>(null) }
    val within = s.categories.filter { it.parentId == parent?.id && it.active }
    parent?.let { top ->
        return OptionDialog(top.name, listOf(top) + within, null, { it.name }, onDismiss) { onPick(it.id) }
    }
    val ahead = first.mapNotNull { s.categoryById[it] }
    val rest = s.categories.filter { it.type == type && it.parentId == null && it.active && it.id !in first }
    DialogCard(onDismiss) {
        LazyVerticalGrid(GridCells.Fixed(4), Modifier.heightIn(max = 460.dp)) {
            items(ahead + rest, key = { it.id }) { category ->
                Column(
                    Modifier
                        .clip(RoundedCornerShape(12.dp))
                        // One the shop had is taken as it is, with no second question.
                        .clickable { if (category.id !in first && s.categories.any { it.parentId == category.id && it.active }) parent = category else onPick(category.id) }
                        .padding(vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        if (category.id in first) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, CircleShape) else Modifier,
                    ) { Bubble(category.icon, 52.dp) }
                    Text(
                        category.name,
                        Modifier.padding(top = 4.dp),
                        maxLines = if (' ' in category.name) 2 else 1,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                        fontSize = 14.sp,
                        lineHeight = 17.sp,
                    )
                }
            }
        }
    }
}

private fun copyWording(context: Context, text: String, shop: String) {
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Wording", NoticeReader.wording(text, shop)))
    // From Android 13 the system shows what was copied.
    if (Build.VERSION.SDK_INT < 33) Toast.makeText(context, "Copied", Toast.LENGTH_SHORT).show()
}

// Mine → Bank notices

@Composable
private fun notices(): NoticeSettings = LocalRepo.current.notices.settings.collectAsStateWithLifecycle().value

private val NOTIFY = listOf("Off", "Silent", "With sound")

@Composable
fun BankNoticesScreen() {
    val s = snap()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val notices = notices()
    // Read again whenever the page comes back from a system page.
    var looked by remember { mutableIntStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { looked++ }
    val allowed = remember(looked) { NoticeAccess.allowed(context) }
    val showsAll = remember(looked) { NoticeAccess.showsAll(context) }
    val anyOn = notices.apps.values.any { it.on }
    // A drawn preview has no phone behind it to ask.
    val drawn = LocalInspectionMode.current
    val issues = if (drawn) emptyList() else remember(looked, anyOn, notices.notify) {
        RestartIssue.of(
            anyOn,
            OemAutostart.enabled(context),
            OemAutostart.batteryExempt(context),
            notices.notify == NoticeSettings.NOTIFY_OFF || OemAutostart.notificationsOn(context),
        )
    }
    val apps by produceState(if (drawn) NoticeApp.known.map { PhoneApp(it.packageName, it.name, null) } else emptyList(), looked, notices.apps.keys) {
        if (!drawn) value = withContext(Dispatchers.Default) { shownApps(context, notices) }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { looked++ }
    var dialog by remember { mutableStateOf<String?>(null) }

    Page("Bank notices", actions = { IconButton({ nav.navigate("notices/add") }) { Icon(Icons.Filled.Add, "Add an app") } }) {
        ScrollBody {
            Panel {
                ListRow(
                    "Notification access",
                    if (allowed) "On" else "Allow",
                    valueColor = if (allowed) Color.Unspecified else MaterialTheme.colorScheme.error,
                ) { NoticeAccess.open(context) }
                issues.forEach { issue ->
                    RowLine()
                    ListRow(issue.label, issue.action, valueColor = MaterialTheme.colorScheme.error) { issue.fix(context) }
                }
                RowLine()
                ListRow("Notify", NOTIFY[notices.notify.coerceIn(NOTIFY.indices)]) { dialog = "notify" }
                RowLine()
                ListRow("Last read", whenRead(notices.readAtMillis))
                if (notices.hiddenAtMillis > 0 && !showsAll) {
                    RowLine()
                    ListRow("Hidden by Android", whenRead(notices.hiddenAtMillis), valueColor = MaterialTheme.colorScheme.error)
                }
            }
            if (apps.isNotEmpty()) {
                SectionTitle("Apps")
                Panel {
                    apps.forEachIndexed { index, app ->
                        if (index > 0) RowLine()
                        val choice = notices.apps[app.packageName]
                        val byCard = NoticeApp.of(app.packageName).purchasesOnly
                        AppRow(
                            app,
                            detail = if (byCard || choice?.on != true) null else s.accountById[choice?.accountId]?.name?.trim() ?: "No account",
                            on = choice?.on == true,
                            onClick = if (byCard || choice?.on != true) null else ({ dialog = "app:${app.packageName}" }),
                        ) { on ->
                            val account = choice?.accountId ?: s.accountNamed(NoticeApp.of(app.packageName, app.name))?.id
                            repo.notices.update { it.copy(apps = it.apps + (app.packageName to AppChoice(on, account, app.name))) }
                            if (on && notices.notify != NoticeSettings.NOTIFY_OFF && Build.VERSION.SDK_INT >= 33 && !OemAutostart.notificationsOn(context)) {
                                permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                            }
                        }
                    }
                }
            }
            if (notices.cards.isNotEmpty()) {
                SectionTitle("Cards")
                Panel {
                    notices.cards.entries.sortedBy { it.key }.forEachIndexed { index, (card, account) ->
                        if (index > 0) RowLine()
                        ListRow("•••• $card", s.accountById[account]?.name?.trim() ?: "No account") { dialog = "card:$card" }
                    }
                }
            }
            val unread = s.unread.size
            Panel {
                ListRow("Shops", "${s.shops.size}") { nav.navigate("notices/shops") }
                RowLine()
                ListRow("Not read", "$unread", valueColor = if (unread > 0) accentText() else Color.Unspecified) { nav.navigate("notices/unread") }
                RowLine()
                ListRow("Already in", "${s.drafts.count { it.state == DraftState.MATCHED }}") { nav.navigate("notices/matched") }
            }
        }
    }

    val open = dialog ?: return
    if (open == "notify") {
        OptionDialog("Notify", NOTIFY.indices.toList(), notices.notify, { NOTIFY[it] }, { dialog = null }) { choice ->
            repo.notices.update { it.copy(notify = choice) }
            dialog = null
        }
        return
    }
    val (kind, name) = open.split(':', limit = 2)
    val before = if (kind == "card") notices.cards[name] else notices.apps[name]?.accountId
    AccountDialog(s.accounts.filter { !it.archived }, allowNone = true, onDismiss = { dialog = null }, selected = before) { account ->
        repo.notices.update {
            if (kind == "card") {
                it.copy(cards = it.cards + (name to account))
            } else {
                val label = apps.firstOrNull { app -> app.packageName == name }?.name.orEmpty()
                it.copy(apps = it.apps + (name to (it.apps[name] ?: AppChoice(on = false, name = label)).copy(accountId = account)))
            }
        }
        scope.launch { repo.accountChosen(if (kind == "card") "" else name, if (kind == "card") name else "", before, account) }
        dialog = null
    }
}

private fun RestartIssue.fix(context: Context) = when (this) {
    RestartIssue.NOTIFICATIONS_OFF -> OemAutostart.openNotifications(context)
    RestartIssue.AUTOSTART_OFF -> OemAutostart.open(context)
    RestartIssue.BATTERY_OPTIMISED -> OemAutostart.askBattery(context)
}

private fun whenRead(millis: Long): String {
    if (millis == 0L) return "–"
    val at = Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault()).toLocalDateTime()
    return if (at.toLocalDate() == LocalDate.now()) Dates.time(at) else Dates.full(at)
}

/** An app on the phone. */
class PhoneApp(val packageName: String, val name: String, val icon: ImageBitmap?)

@Composable
private fun AppRow(app: PhoneApp, detail: String?, on: Boolean, onClick: (() -> Unit)?, onSwitch: (Boolean) -> Unit) {
    Row(Modifier.padding(end = 18.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(horizontal = 18.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AppIcon(app.icon, 40.dp)
            Column(Modifier.padding(start = 14.dp)) {
                Text(app.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (detail != null) Muted(detail, maxLines = 1)
            }
        }
        Switch(on, onSwitch, colors = SwitchDefaults.colors(checkedTrackColor = MaterialTheme.colorScheme.primary, checkedThumbColor = Color.Black))
    }
}

@Composable
private fun AppIcon(icon: ImageBitmap?, size: Dp) {
    if (icon != null) Image(icon, null, Modifier.size(size).clip(RoundedCornerShape(size / 4))) else Bubble("🏦", size)
}

/** The banks this app knows that are on the phone, and those added by hand. */
private fun shownApps(context: Context, notices: NoticeSettings): List<PhoneApp> {
    val known = NoticeApp.known.map { it.packageName }
    return (known + notices.apps.keys.filter { it !in known }).mapNotNull { name ->
        phoneApp(context, name) ?: notices.apps[name]?.takeIf { it.on }?.let { PhoneApp(name, NoticeApp.of(name, it.name).name, null) }
    }
}

private fun phoneApp(context: Context, packageName: String): PhoneApp? = try {
    val packages = context.packageManager
    val info = packages.getApplicationInfo(packageName, 0)
    val label = NoticeApp.of(packageName, packages.getApplicationLabel(info).toString()).name
    PhoneApp(packageName, label, runCatching { packages.getApplicationIcon(info).toBitmap(ICON_PIXELS, ICON_PIXELS).asImageBitmap() }.getOrNull())
} catch (_: PackageManager.NameNotFoundException) {
    null
}

private const val ICON_PIXELS = 120

/** Any other app on the phone, for a bank this app doesn't know. */
@Composable
fun NoticeAppsScreen() {
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val s = snap()
    val context = LocalContext.current
    var search by remember { mutableStateOf("") }
    val notices = notices()
    val names by produceState(emptyList<Pair<String, String>>()) {
        value = withContext(Dispatchers.Default) {
            val packages = context.packageManager
            packages.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
                .map { it.activityInfo.applicationInfo }.distinctBy { it.packageName }
                .filter { it.packageName != context.packageName && NoticeApp.known.none { app -> app.packageName == it.packageName } }
                .map { it.packageName to packages.getApplicationLabel(it).toString() }
                .sortedBy { it.second.lowercase() }
        }
    }
    Page("Add an app") {
        WalletField(search, { search = it }, Modifier.fillMaxWidth().padding(horizontal = 20.dp), "Search")
        LazyColumn(Modifier.weight(1f).padding(top = 8.dp), contentPadding = PaddingValues(bottom = 60.dp)) {
            items(names.filter { search.isBlank() || search.trim().lowercase() in it.second.lowercase() }, key = { it.first }) { (packageName, name) ->
                val app by produceState<PhoneApp?>(null, packageName) { value = withContext(Dispatchers.Default) { phoneApp(context, packageName) } }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable {
                            val account = s.accountNamed(NoticeApp.of(packageName, name))?.id
                            repo.notices.update { it.copy(apps = it.apps + (packageName to (it.apps[packageName] ?: AppChoice(accountId = account)).copy(on = true, name = name))) }
                            nav.leavePage()
                        }
                        .padding(horizontal = 24.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    AppIcon(app?.icon, 40.dp)
                    Text(name, Modifier.padding(start = 14.dp).weight(1f), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (notices.reads(packageName)) Icon(Icons.Filled.Check, "On", tint = accentText())
                }
            }
        }
    }
}

@Composable
private fun ShopBubble(shop: Shop, s: Snapshot) {
    val icon = if (shop.type == BillType.TRANSFER) "🪙" else s.categoryById[s.categoryOf(shop)]?.icon
    if (icon != null) return Bubble(icon, 44.dp)
    Box(Modifier.size(44.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
        Text("?", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 20.sp)
    }
}

/** "Food", "Food, Household" for one recorded under both, or the account a transfer is with. */
private fun Snapshot.shopDetail(shop: Shop): String =
    if (shop.type == BillType.TRANSFER) {
        "Transfer  ${accountById[shop.otherAccountId]?.name?.trim().orEmpty()}".trim()
    } else {
        shop.recentCategories.distinct().mapNotNull { categoryById[it]?.name }.joinToString(", ").ifEmpty { "Uncategorised" }
    }

@Composable
fun ShopsScreen() {
    val s = snap()
    val nav = LocalNav.current
    Page("Shops") {
        if (s.shops.isEmpty()) return@Page EmptyNote("No shops yet")
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 60.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(s.shops, key = { it.id }) { shop ->
                Panel(Modifier.clip(CardShape).clickable { nav.navigate("notices/shop/${shop.id}") }) {
                    Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        ShopBubble(shop, s)
                        Column(Modifier.padding(start = 14.dp).weight(1f)) {
                            Text(shop.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Muted(s.shopDetail(shop), maxLines = 1)
                        }
                        if (shop.byItself) Muted("By itself", maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable
fun ShopScreen(id: Long) {
    val s = snap()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val shop = s.shops.firstOrNull { it.id == id }
    var dialog by remember { mutableStateOf<String?>(null) }
    if (shop == null) return Page("Shop") {}
    val plain = if (shop.out) BillType.EXPENSE else BillType.INCOME
    Page(
        shop.name,
        actions = {
            IconButton({
                repo.deleteShop(shop)
                nav.leavePage()
            }) { Icon(Icons.Filled.Delete, "Delete shop", tint = Color(0xFFFF3B30)) }
        },
    ) {
        ScrollBody {
            Panel {
                ListRow("Name", shop.name) { dialog = "name" }
                RowLine()
                if (shop.type != BillType.TRANSFER) {
                    ListRow("Category", s.shopDetail(shop)) { dialog = "category" }
                    RowLine()
                }
                ListRow(if (shop.out) "Transfer to" else "Transfer from", s.accountById[shop.otherAccountId]?.name?.trim() ?: "–") { dialog = "account" }
                RowLine()
                ListRow("Tags", shop.tags.mapNotNull { s.tagById[it]?.name }.joinToString(", ").ifEmpty { "–" }) { dialog = "tags" }
            }
            Panel {
                if (shop.type != BillType.TRANSFER) {
                    SwitchRow("Counted in the budget", shop.inBudget) { repo.saveShop(shop.copy(inBudget = it)) }
                    RowLine()
                }
                // Turned off by hand, it isn't offered again.
                SwitchRow("Record by itself", shop.byItself) { repo.saveShop(shop.copy(byItself = it, declined = !it)) }
            }
        }
    }
    when (dialog) {
        "name" -> InputDialog("Name", shop.name, onDismiss = { dialog = null }) {
            if (it.isNotBlank()) repo.saveShop(shop.copy(name = it.trim()))
            dialog = null
        }
        "category" -> CategoryPicker(plain, shop.recentCategories.distinct().filter { it in s.categoryById }, onDismiss = { dialog = null }) {
            repo.saveShop(shop.under(it))
            dialog = null
        }
        "account" -> AccountDialog(s.accounts.filter { !it.archived }, allowNone = true, onDismiss = { dialog = null }, selected = shop.otherAccountId) {
            repo.saveShop(shop.copy(type = if (it == null) plain else BillType.TRANSFER, otherAccountId = it))
            dialog = null
        }
        "tags" -> TagDialog(s.tags, shop.tags, onDismiss = { dialog = null }) {
            repo.saveShop(shop.copy(tagIds = it.joinToString(",")))
            dialog = null
        }
    }
}

/** Notices with an amount but no meaning: a tap on the amount records it, and its wording can be copied after. */
@Composable
@OptIn(ExperimentalLayoutApi::class)
fun NotReadScreen() {
    val s = snap()
    val f = fmt()
    val base = prefs().baseCurrency
    val nav = LocalNav.current
    val undo = LocalBillUndo.current
    val context = LocalContext.current
    val unread = s.drafts.filter { it.state == DraftState.UNREAD }
    val newest = unread.maxOfOrNull { it.id } ?: 0L
    if (!LocalInspectionMode.current) {
        val repo = LocalRepo.current
        LaunchedEffect(newest) { repo.notices.update { it.copy(unreadSeenId = maxOf(it.unreadSeenId, newest)) } }
    }
    Page("Not read") {
        if (unread.isEmpty()) return@Page EmptyNote("Nothing here")
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 60.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(unread, key = { it.id }) { draft ->
                val app = notices().appOf(draft.apps.substringBefore(',')).name
                Panel {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row {
                            Muted(app, Modifier.weight(1f), maxLines = 1)
                            Muted(whenRead(draft.atMillis))
                        }
                        Text(draft.text.removePrefix("$app\n"), style = MaterialTheme.typography.bodyMedium)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (draft.bills.isEmpty()) {
                                NoticeReader.amounts(draft.text).distinct().forEach { amount ->
                                    val code = amount.codeFor(s.accountById[draft.accountId]?.currency, base)
                                    Pill(f.money(amount.cents, code), true) { nav.navigate(draftRoute(draft.id, amount, code)) }
                                }
                                Pill("Not a bill", false) { undo.close(draft, DraftState.TURNED_DOWN) }
                            } else {
                                Pill("Copy wording", false) { copyWording(context, draft.text, draft.note) }
                                Pill("Done", false) { undo.close(draft, DraftState.RECORDED) }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Notices of what the wallet had already: each with what it was matched to, and a ✓ to record it after all. */
@Composable
fun AlreadyInScreen() {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val matched = s.drafts.filter { it.state == DraftState.MATCHED }
    Page("Already in") {
        if (matched.isEmpty()) return@Page EmptyNote("Nothing here")
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 60.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(matched, key = { it.id }) { draft ->
                val bills = s.bills.filter { it.id in draft.bills }
                val rule = s.recurring.firstOrNull { it.id == draft.ruleId }
                Panel {
                    Row(Modifier.padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        DraftWords(draft, s, Modifier.weight(1f))
                        DraftAmount(draft, f, Modifier.padding(start = 10.dp))
                        Tick("Record after all", filled = false, Modifier.padding(start = 12.dp)) { nav.navigate(draftRoute(draft.id)) }
                    }
                    bills.forEach { bill ->
                        RowLine()
                        BillRow(bill, s, showDate = true, showAccount = true) { nav.openBill(bill.id) }
                    }
                    if (bills.isEmpty() && rule != null) {
                        RowLine()
                        ListRow(rule.note.ifEmpty { s.categoryLabel(rule.categoryId) }, "Recurring") { nav.navigate("recurring/view/${rule.id}") }
                    }
                }
            }
        }
    }
}
