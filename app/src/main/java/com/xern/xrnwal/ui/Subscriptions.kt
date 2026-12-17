package com.xern.xrnwal.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.xern.xrnwal.data.Subscription
import com.xern.xrnwal.data.SubscriptionCadence
import com.xern.xrnwal.data.SubscriptionFinder
import com.xern.xrnwal.data.SubscriptionStatus
import com.xern.xrnwal.domain.Dates
import com.xern.xrnwal.work.SubscriptionNotes
import java.time.LocalDate
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

internal fun cadenceLabel(cadence: String): String = when (cadence) {
    SubscriptionCadence.WEEKLY -> "Weekly"
    SubscriptionCadence.MONTHLY -> "Monthly"
    else -> "Yearly"
}

/**
 * Subscriptions found among the bills (data/SubscriptionFinder.kt): what they cost a month and a year,
 * and each one, which a tap opens to Track, Not a subscription or Make recurring.
 */
@Composable
fun SubscriptionsScreen() {
    val s = snap()
    val f = fmt()
    val context = LocalContext.current
    val today = LocalDate.now()
    val listing = remember(s.billsInUse, s.subscriptions, today) {
        SubscriptionFinder.list(SubscriptionFinder.find(s.billsInUse, today), s.subscriptions)
    }
    // Only the tracked ones cost, as xrnhub's Review counts them; one two charges late has stopped and is listed under Ended.
    val totals = remember(s.billsInUse, s.subscriptions, s.allocations, today) { SubscriptionFinder.totals(s.subscriptions, s.billsInUse, s.allocations, today) }
    val (ended, live) = listing.list.partition { it.status == SubscriptionStatus.TRACKED && it.decisionId in totals.ended }
    var open by remember { mutableStateOf<String?>(null) }
    // Kept on this phone, not synced. A page drawn without a phone has no preferences to read.
    var notices by remember { mutableStateOf(runCatching { SubscriptionNotes.enabled(context) }.getOrDefault(true)) }

    Page("Subscriptions") {
        ScrollBody {
            Panel {
                Row(Modifier.fillMaxWidth().padding(vertical = 14.dp)) {
                    SubFigure(f.money(totals.perMonth), "Per month", Modifier.weight(1f))
                    SubFigure(f.money(totals.perYear), "Per year", Modifier.weight(1f))
                }
            }
            if (listing.list.isEmpty()) EmptyNote("No subscriptions found")
            if (live.isNotEmpty()) {
                Panel {
                    live.forEachIndexed { i, shown ->
                        if (i > 0) Divider()
                        SubscriptionRow(shown, faded = false) { open = shown.key }
                    }
                }
            }
            if (ended.isNotEmpty()) {
                Muted("Ended", Modifier.padding(start = 4.dp, top = 6.dp))
                Panel {
                    ended.forEachIndexed { i, shown ->
                        if (i > 0) Divider()
                        SubscriptionRow(shown, faded = true) { open = shown.key }
                    }
                }
            }
            Panel {
                SwitchRow("Notifications", notices) { on ->
                    notices = on
                    SubscriptionNotes.setEnabled(context, on)
                }
            }
        }
    }
    listing.list.firstOrNull { it.key == open }?.let { SubscriptionDialog(it) { open = null } }
}

@Composable
private fun SubFigure(value: String, label: String, modifier: Modifier) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Muted(label)
        Text(value, Modifier.padding(top = 2.dp), style = MaterialTheme.typography.titleMedium)
    }
}

@Composable
private fun SubscriptionRow(shown: SubscriptionFinder.Shown, faded: Boolean, onClick: () -> Unit) {
    val s = snap()
    val f = fmt()
    val found = shown.found
    val recurring = shown.recurringId != null && s.recurring.any { it.id == shown.recurringId }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .alpha(if (faded) 0.5f else 1f)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Bubble(s.categoryById[found.categoryId]?.icon ?: "🔁", 44.dp)
        Column(Modifier.padding(start = 12.dp).weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    found.name,
                    Modifier.weight(1f, fill = false),
                    style = MaterialTheme.typography.bodyLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (found.upSince != null) {
                    Icon(Icons.Filled.ArrowUpward, "Price up", Modifier.padding(start = 4.dp).size(16.dp), tint = f.expenseColor)
                }
                // Made recurring, it is tracked as well: one mark says both.
                when {
                    recurring -> Mark("Recurring")
                    shown.status == SubscriptionStatus.TRACKED -> Mark("Tracked")
                }
            }
            Muted("${cadenceLabel(found.cadence)} · ${Dates.short(found.nextDue)}", Modifier.padding(top = 3.dp), maxLines = 1)
        }
        Column(Modifier.padding(start = 8.dp), horizontalAlignment = Alignment.End) {
            Text(f.money(found.lastCents, found.currency), style = MaterialTheme.typography.bodyLarge)
            Muted("${f.money(found.yearlyBase)} / yr", Modifier.padding(top = 3.dp), maxLines = 1)
        }
    }
}

@Composable
private fun Mark(text: String) {
    Text(
        text,
        Modifier
            .padding(start = 6.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .padding(horizontal = 6.dp, vertical = 1.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelSmall,
        maxLines = 1,
        softWrap = false,
    )
}

/** One subscription: its bills, and what to do with it. */
@Composable
private fun SubscriptionDialog(shown: SubscriptionFinder.Shown, onDismiss: () -> Unit) {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val scope = rememberCoroutineScope()
    val found = shown.found
    val bills = found.billIds.mapNotNull { id -> s.bills.firstOrNull { it.id == id } }.reversed()
    val recurring = shown.recurringId?.takeIf { id -> s.recurring.any { it.id == id } }
    var busy by remember { mutableStateOf(false) }

    fun decide(status: Int, recurringId: Long? = shown.recurringId) = Subscription(
        id = shown.decisionId ?: 0,
        key = found.key,
        name = found.name,
        categoryId = found.categoryId,
        cadence = found.cadence,
        status = status,
        recurringId = recurringId,
    )

    DialogCard(onDismiss) {
        Text(found.name, Modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
        Muted(cadenceLabel(found.cadence), Modifier.fillMaxWidth().padding(top = 2.dp))
        Column(Modifier.padding(vertical = 10.dp).heightIn(max = 260.dp).verticalScroll(rememberScrollState())) {
            bills.forEach { bill ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable { onDismiss(); nav.openBill(bill.id) }
                        .padding(horizontal = 6.dp, vertical = 9.dp),
                ) {
                    Text(Dates.short(bill.date) + if (bill.date.year != LocalDate.now().year) ", ${bill.date.year}" else "", Modifier.weight(1f))
                    Text(f.money(bill.amountCents, bill.currency))
                }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (shown.status != SubscriptionStatus.TRACKED) {
                PrimaryButton("Track", Modifier.fillMaxWidth(), enabled = !busy) {
                    busy = true
                    scope.launch { repo.saveSubscription(decide(SubscriptionStatus.TRACKED)); onDismiss() }
                }
            }
            if (recurring == null) {
                GhostButton("Make recurring", Modifier.fillMaxWidth()) {
                    if (busy) return@GhostButton
                    val newest = bills.firstOrNull() ?: return@GhostButton
                    busy = true
                    scope.launch {
                        val id = repo.dao.put(SubscriptionFinder.recurringFor(found, newest, LocalDate.now()))
                        repo.saveSubscription(decide(SubscriptionStatus.TRACKED, id))
                        // The page reads the rule from the wallet as it opens.
                        repo.snapshot.first { wallet -> wallet.recurring.any { it.id == id } }
                        onDismiss()
                        nav.navigate("recurring/edit?id=$id")
                    }
                }
            } else {
                GhostButton("Recurring", Modifier.fillMaxWidth()) {
                    onDismiss()
                    nav.navigate("recurring/edit?id=$recurring")
                }
            }
            GhostButton("Not a subscription", Modifier.fillMaxWidth()) {
                if (busy) return@GhostButton
                busy = true
                scope.launch { repo.saveSubscription(decide(SubscriptionStatus.NOT_ONE)); onDismiss() }
            }
        }
    }
}
