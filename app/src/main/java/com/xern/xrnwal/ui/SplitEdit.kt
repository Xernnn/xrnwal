package com.xern.xrnwal.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.Circle
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.BillSplit
import com.xern.xrnwal.data.ShareEntry
import com.xern.xrnwal.data.SplitForm
import com.xern.xrnwal.data.newPerson
import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Money
import kotlin.math.abs
import kotlinx.coroutines.launch

// The bill page's Split and Share (docs/next.md part 3): a split's parts are a strip over the page's own
// keypad, and Share is a page of its own over it, with a keypad that types into the share chosen.

/** A page over the bill page, edge to edge as the account picker is ([AccountDialog]). */
@Composable
internal fun OverPage(title: String, onBack: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Dialog(onBack, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Column(Modifier.fillMaxSize().statusBarsPadding()) {
                Row(Modifier.fillMaxWidth().height(60.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
                    Text(title, Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge)
                    Spacer(Modifier.size(48.dp))
                }
                content()
            }
        }
    }
}

/** The amount a share holds, as the keypad shows it; outlined in the accent while the keypad types into it. */
@Composable
private fun AmountCell(amount: String, chosen: Boolean, label: String, onClick: () -> Unit) {
    val format = prefs().moneyFormat
    Box(
        Modifier
            .widthIn(min = 96.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .border(if (chosen) 2.dp else 0.dp, if (chosen) MaterialTheme.colorScheme.primary else Color.Transparent, RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.CenterEnd,
    ) {
        Text(Calculator.display(amount, format.groupChar, format.decimalChar), style = MaterialTheme.typography.bodyLarge, maxLines = 1)
    }
}

/**
 * A split bill's parts over the keypad (data/BillSplit.kt): a line each with its category and amount.
 * A tap chooses the one the keypad types into, and the ✕ on the chosen line takes it off. "rest" marks
 * the part that takes what the others leave, in red while they come to more than the bill; past three
 * parts the others scroll under it, so it is always in sight.
 */
@Composable
internal fun SplitStrip(split: BillSplit, onChoose: (Int) -> Unit, onRemove: (Int) -> Unit) {
    val s = snap()
    val f = fmt()
    val format = prefs().moneyFormat
    val pinned = split.rest?.takeIf { split.parts.size > 3 }
    val listed = split.parts.indices.filter { it != pinned }
    val scroll = rememberScrollState()
    val line = 42.dp
    val lineSize = with(LocalDensity.current) { line.toPx() }
    LaunchedEffect(split.chosen, split.parts.size) {
        val at = listed.indexOf(split.chosen)
        if (at >= 0) scroll.animateScrollTo(((at - 1) * lineSize).toInt().coerceAtLeast(0))
    }

    @Composable
    fun Line(index: Int) {
        val part = split.parts[index]
        val on = index == split.chosen
        val name = s.categoryLabel(part.categoryId)
        val cents = split.cents[index]
        Row(
            Modifier
                .fillMaxWidth()
                .height(line)
                .clip(RoundedCornerShape(12.dp))
                .background(if (on) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent)
                .selectable(on, role = Role.RadioButton) { onChoose(index) }
                .padding(start = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Glyph(s.categoryById[part.categoryId]?.icon ?: "⭐", 24.dp)
            Text(name, Modifier.padding(start = 12.dp).weight(1f), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (index == split.rest && split.parts.size > 1) Muted("rest", Modifier.padding(horizontal = 10.dp))
            Text(
                if (index == split.rest) {
                    (if (cents < 0) "-" else "") + Calculator.display(Calculator.format(Money.fromCents(abs(cents))), format.groupChar, format.decimalChar)
                } else {
                    Calculator.display(part.amount, format.groupChar, format.decimalChar)
                },
                color = if (cents < 0) f.expenseColor else Color.Unspecified,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (on) FontWeight.Bold else null,
                maxLines = 1,
            )
            Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                if (on && split.parts.size > 1) {
                    IconButton({ onRemove(index) }) { Icon(Icons.Filled.Close, "Remove $name", Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant) }
                }
            }
        }
    }
    Column(Modifier.fillMaxWidth().padding(top = 6.dp)) {
        pinned?.let { Line(it) }
        Column(Modifier.heightIn(max = line * if (pinned == null) 3f else 2.5f).verticalScroll(scroll)) { listed.forEach { Line(it) } }
    }
}

/**
 * Share: what each person owes you for a bill you paid, in the bill's [currency]; you keep the rest
 * ("Yours"). A person is picked with the circle; "Evenly" shares [amountCents] between you and those
 * picked. A new person can be added here.
 */
@Composable
internal fun SharePage(amountCents: Long, currency: String, shares: List<ShareEntry>, onChange: (List<ShareEntry>) -> Unit, onDone: () -> Unit) {
    val s = snap()
    val f = fmt()
    val settings = prefs()
    val repo = LocalRepo.current
    val scope = rememberCoroutineScope()
    var chosen by remember { mutableStateOf(shares.firstOrNull()?.personId) }
    var adding by remember { mutableStateOf(false) }
    // Newly added ones show at once, before the wallet has them.
    var added by remember { mutableStateOf(emptyList<Account>()) }
    val shown = (s.people.filter { !it.archived || shares.any { e -> e.personId == it.id } } + added.filter { a -> s.people.none { it.id == a.id } })
    val yours = amountCents - shares.sumOf { SplitForm.cents(it.amount) }

    fun pick(person: Long) {
        if (shares.none { it.personId == person }) onChange(shares + ShareEntry(person))
        chosen = person
    }

    OverPage("Share", onDone) {
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Panel {
                ListRow("Amount", f.money(amountCents, currency), chevron = false)
                Divider()
                ListRow("Yours", f.money(yours, currency), chevron = false, valueColor = if (yours < 0) f.expenseColor else Color.Unspecified)
            }
            Panel {
                shown.forEachIndexed { index, person ->
                    if (index > 0) Divider()
                    val share = shares.firstOrNull { it.personId == person.id }
                    Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        IconButton({
                            if (share == null) {
                                pick(person.id)
                            } else {
                                onChange(shares.filter { it.personId != person.id })
                                if (chosen == person.id) chosen = shares.firstOrNull { it.personId != person.id }?.personId
                            }
                        }) {
                            if (share != null) Icon(Icons.Filled.CheckCircle, "Shares it", tint = MaterialTheme.colorScheme.primary)
                            else Icon(Icons.Outlined.Circle, "Doesn't share it", tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Row(
                            Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).clickable { pick(person.id) }.padding(4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            AccountBubble(person.name, person.icon, person.color, 40.dp)
                            Text(person.name.trim(), Modifier.padding(start = 10.dp), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        if (share != null) AmountCell(share.amount, chosen == person.id, "${person.name.trim()}'s share") { chosen = person.id }
                    }
                }
                if (shown.isNotEmpty()) Divider()
                Row(
                    Modifier.fillMaxWidth().clickable { adding = true }.padding(horizontal = 18.dp, vertical = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Add, null, tint = MaterialTheme.colorScheme.primary)
                    Text("Add person", Modifier.padding(start = 10.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
        val typing = shares.firstOrNull { it.personId == chosen }
        Surface(color = MaterialTheme.colorScheme.surface, shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)) {
            Column(Modifier.navigationBarsPadding().padding(horizontal = 17.dp, vertical = 14.dp)) {
                Keypad(
                    amount = typing?.amount ?: "0",
                    decimal = settings.moneyFormat.decimalChar,
                    dateLabel = "Evenly",
                    onAmount = { text -> typing?.let { t -> onChange(shares.map { if (it.personId == t.personId) it.copy(amount = text) else it }) } },
                    onDate = {
                        val even = SplitForm.evenly(amountCents, shares.map { it.personId }).associateBy { it.personId }
                        onChange(shares.map { even[it.personId] ?: it })
                    },
                    onSave = onDone,
                )
            }
        }
    }
    if (adding) {
        InputDialog("Add person", placeholder = "Name", onDismiss = { adding = false }) { name ->
            adding = false
            if (name.isBlank()) return@InputDialog
            val person = newPerson(name, settings.baseCurrency, (s.people.maxOfOrNull { it.sort } ?: -1) + 1)
            scope.launch {
                val id = repo.savePerson(person)
                added = added + person.copy(id = id)
                onChange(shares + ShareEntry(id))
                chosen = id
            }
        }
    }
}
