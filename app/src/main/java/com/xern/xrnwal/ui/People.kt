package com.xern.xrnwal.ui

import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.PERSON_COLOR
import com.xern.xrnwal.data.PERSON_ICON
import com.xern.xrnwal.data.newPerson
import com.xern.xrnwal.data.owedLabel
import kotlinx.coroutines.launch

// People (docs/next.md part 3): names in your wallet, each an account of kind 2 whose balance is what
// they owe you (above 0) or you owe them (below 0). Their own section on Accounts, and a page each.

/** One person on Accounts: their bubble, name and balance; a tap opens their page. */
@Composable
fun PersonRow(person: Account, hide: Boolean) {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val balance = s.balance(person)
    Panel(Modifier.padding(vertical = 5.dp).clickable { nav.navigate("person/${person.id}") }) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            AccountBubble(person.name, person.icon, person.color, 48.dp)
            Text(
                person.name.trim(),
                Modifier.padding(start = 12.dp).weight(1f),
                style = MaterialTheme.typography.bodyLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Column(horizontalAlignment = Alignment.End) {
                // The label says who owes whom, so the figure goes without a sign.
                Text(if (hide) "****" else f.money(kotlin.math.abs(balance), person.currency), style = MaterialTheme.typography.bodyLarge)
                if (balance != 0L) Muted(owedLabel(balance))
            }
        }
    }
}

/** The People section of Accounts: those not archived, in their order. */
@Composable
fun PeopleGroup(people: List<Account>, hide: Boolean) {
    if (people.isEmpty()) return
    SectionTitle("People")
    Column { people.forEach { PersonRow(it, hide) } }
}

/**
 * A person's page: what they owe you or you owe them, everything between you (bills they paid,
 * bills you paid that they share, settling up), each by what it did to the balance, and Settle,
 * which opens the transfer that squares you.
 */
@Composable
fun PersonScreen(id: Long) {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val person = s.personById[id]
    var menu by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    if (person == null) {
        Page("Person") { EmptyNote("This person no longer exists") }
        return
    }
    val balance = s.balance(person)
    val between = remember(s, id) { s.betweenYouAnd(person) }

    Page(
        person.name.trim(),
        actions = {
            IconButton({ menu = true }) { Icon(Icons.Filled.MoreVert, "More") }
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem({ Text("Rename") }, {
                    menu = false
                    renaming = true
                })
                DropdownMenuItem({ Text(if (person.archived) "Unarchive" else "Archive") }, {
                    menu = false
                    repo.save { put(person.copy(archived = !person.archived)) }
                })
                DropdownMenuItem({ Text("Delete", color = Color(0xFFFF3B30)) }, {
                    menu = false
                    confirm = true
                })
            }
        },
    ) {
        ScrollBody {
            Panel {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    AccountBubble(person.name, person.icon, person.color, 56.dp)
                    Text(person.name.trim(), Modifier.padding(start = 14.dp).weight(1f), style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Divider()
                ListRow(
                    owedLabel(balance),
                    f.money(kotlin.math.abs(balance), person.currency),
                    chevron = false,
                    valueColor = when {
                        balance > 0 -> f.incomeColor
                        balance < 0 -> f.expenseColor
                        else -> Color.Unspecified
                    },
                )
                if (person.currency != f.base) ListRow("In ${f.base}", f.money(s.balanceInBase(person)), chevron = false)
            }
            if (balance != 0L) {
                PrimaryButton("Settle", Modifier.fillMaxWidth()) { nav.navigate("edit?settle=$id") }
            }
            if (between.isEmpty()) {
                EmptyNote("No bills with ${person.name.trim()}")
            } else {
                Panel {
                    between.forEachIndexed { index, bill ->
                        if (index > 0) Divider()
                        BillRow(bill, s, showDate = true, showAccount = false, person = person) { nav.openBill(bill.id) }
                    }
                }
            }
        }
    }
    if (renaming) {
        InputDialog("Rename", initial = person.name.trim(), placeholder = "Name", onDismiss = { renaming = false }) { name ->
            renaming = false
            if (name.isNotBlank()) scope.launch { repo.savePerson(person.copy(name = name.trim())) }
        }
    }
    if (confirm) {
        ConfirmDialog(
            "Delete ${person.name.trim()}?",
            "Their bills stay, but they will no longer be linked to anyone. This cannot be undone.",
            onDismiss = { confirm = false },
        ) {
            confirm = false
            repo.deletePerson(person)
            Toast.makeText(context, "Person deleted", Toast.LENGTH_SHORT).show()
            nav.leavePage()
        }
    }
}

/** Adding a person from Accounts: a name is all one is. */
@Composable
fun AddPersonDialog(onDismiss: () -> Unit, onAdded: (Long) -> Unit) {
    val s = snap()
    val settings = prefs()
    val repo = LocalRepo.current
    val scope = rememberCoroutineScope()
    InputDialog("Add person", placeholder = "Name", onDismiss = onDismiss) { name ->
        if (name.isBlank()) {
            onDismiss()
            return@InputDialog
        }
        val person = newPerson(name, settings.baseCurrency, (s.people.maxOfOrNull { it.sort } ?: -1) + 1)
        scope.launch { onAdded(repo.savePerson(person)) }
    }
}

/** The icon of a person on Accounts' add page. */
@Composable
internal fun PersonOption(onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AccountBubble("Person", PERSON_ICON, PERSON_COLOR, 42.dp)
        Text("Person", Modifier.padding(start = 12.dp), style = MaterialTheme.typography.bodyLarge)
    }
}
