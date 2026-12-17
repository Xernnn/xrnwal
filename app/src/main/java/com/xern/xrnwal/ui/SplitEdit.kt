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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.PartEntry
import com.xern.xrnwal.data.ShareEntry
import com.xern.xrnwal.data.SplitForm
import com.xern.xrnwal.data.newPerson
import com.xern.xrnwal.domain.Calculator
import kotlinx.coroutines.launch

// The bill page's Split and Share (docs/next.md part 3): each a page of its own over the bill page,
// with the keypad below, which types into the part or share chosen, sums and all.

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

/** The amount a part or share holds, as the keypad shows it; outlined in the accent while the keypad types into it. */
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
 * Split: the bill shared out over categories, each part a category and an amount in the bill's
 * [currency]. What is left of [amountCents] to place shows until it is 0. "Rest" gives the chosen part
 * what the others leave. [type] is the bill's, whose categories the parts take.
 */
@Composable
internal fun SplitPage(type: Int, amountCents: Long, currency: String, parts: List<PartEntry>, onChange: (List<PartEntry>) -> Unit, onDone: () -> Unit) {
    val s = snap()
    val f = fmt()
    val settings = prefs()
    var chosen by remember { mutableIntStateOf(parts.lastIndex.coerceAtLeast(0)) }
    var picking by remember { mutableStateOf<Int?>(null) }
    val at = chosen.coerceIn(0, (parts.size - 1).coerceAtLeast(0))
    val left = SplitForm.left(amountCents, parts)
    fun change(index: Int, part: PartEntry) = onChange(parts.mapIndexed { i, p -> if (i == index) part else p })

    OverPage("Split", onDone) {
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Panel {
                ListRow("Amount", f.money(amountCents, currency), chevron = false)
                if (left != 0L) {
                    Divider()
                    ListRow("Left", f.money(left, currency), chevron = false, valueColor = f.expenseColor)
                }
            }
            Panel {
                parts.forEachIndexed { index, part ->
                    if (index > 0) Divider()
                    val category = s.categoryById[part.categoryId]
                    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).clickable { picking = index }.padding(4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Bubble(category?.icon ?: "⭐", 40.dp)
                            if (category != null) {
                                Text(category.name, Modifier.padding(start = 10.dp), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            } else {
                                Muted("Category", Modifier.padding(start = 10.dp))
                            }
                        }
                        AmountCell(part.amount, index == at, "Part ${index + 1} amount") { chosen = index }
                        IconButton({
                            onChange(parts.filterIndexed { i, _ -> i != index })
                            if (chosen >= index && chosen > 0) chosen--
                        }) { Icon(Icons.Filled.Close, "Remove part", Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                }
                if (parts.isNotEmpty()) Divider()
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable {
                            onChange(parts + PartEntry(null))
                            chosen = parts.size
                            picking = parts.size
                        }
                        .padding(horizontal = 18.dp, vertical = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Add, null, tint = MaterialTheme.colorScheme.primary)
                    Text("Add part", Modifier.padding(start = 10.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
        if (parts.isNotEmpty()) {
            Surface(color = MaterialTheme.colorScheme.surface, shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)) {
                Column(Modifier.navigationBarsPadding().padding(horizontal = 17.dp, vertical = 14.dp)) {
                    Keypad(
                        amount = parts[at].amount,
                        decimal = settings.moneyFormat.decimalChar,
                        dateLabel = "Rest",
                        onAmount = { change(at, parts[at].copy(amount = it)) },
                        onDate = { onChange(SplitForm.rest(amountCents, parts, at)) },
                        onSave = onDone,
                    )
                }
            }
        }
    }
    picking?.let { index ->
        CategoryPicker(type, parts.getOrNull(index)?.categoryId, onDismiss = { picking = null }) {
            if (index in parts.indices) change(index, parts[index].copy(categoryId = it.id))
            picking = null
        }
    }
}

/** A category for a part: the bill page's grid of top-level ones, then a subcategory where it has any. */
@Composable
private fun CategoryPicker(type: Int, selected: Long?, onDismiss: () -> Unit, onPick: (Category) -> Unit) {
    val s = snap()
    var parent by remember { mutableStateOf<Category?>(null) }
    OverPage("Category", onDismiss) {
        CategoryGrid(
            categories = s.categories.filter { it.type == type && it.parentId == null && it.active },
            selected = setOfNotNull(s.topCategory(selected)?.id),
            showEdit = false,
            onEdit = {},
        ) { category ->
            if (s.categories.any { it.parentId == category.id && it.active }) parent = category else onPick(category)
        }
    }
    parent?.let { top ->
        val options = listOf(top) + s.categories.filter { it.parentId == top.id && it.active }
        OptionDialog(top.name, options, s.categoryById[selected], { it.name }, { parent = null }) {
            parent = null
            onPick(it)
        }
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
