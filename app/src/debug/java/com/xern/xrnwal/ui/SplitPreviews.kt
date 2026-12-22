package com.xern.xrnwal.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.tooling.preview.Preview
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.PERSON_COLOR
import com.xern.xrnwal.data.PartEntry
import com.xern.xrnwal.data.Seed
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.ShareEntry
import com.xern.xrnwal.data.Snapshot
import java.time.LocalDate
import java.time.ZoneId

// Split bills and people (docs/next.md part 3) drawn without a phone: android preview render "?:app"
// --fqn=com.xern.xrnwal.ui.SplitPreviewsKt.<Name>. A made-up wallet; nobody's real money.

private val day: LocalDate = LocalDate.now()
private fun at(daysAgo: Long, hour: Int): Long = day.minusDays(daysAgo).atTime(hour, 10).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

private val categories: List<Category> =
    Seed.expenseCategories.mapIndexed { i, (name, icon) -> Category(id = i + 1L, type = BillType.EXPENSE, name = name, icon = icon, sort = i) } +
        Seed.incomeCategories.mapIndexed { i, (name, icon) -> Category(id = 21L + i, type = BillType.INCOME, name = name, icon = icon, sort = i) }
private fun cat(name: String) = categories.first { it.name == name && it.type == BillType.EXPENSE }.id

private const val EVERYDAY = 2L
private const val SAM = 101L
private const val RILEY = 102L
private const val SUPERMARKET = 11L
private const val DINNER = 12L

private val splitSnapshot: Snapshot = run {
    fun bill(id: Long, daysAgo: Long, hour: Int, cents: Long, category: String?, account: Long? = EVERYDAY, note: String = "", type: Int = BillType.EXPENSE, to: Long? = null) =
        Bill(id = id, ledgerId = 1, type = type, categoryId = category?.let(::cat), accountId = account, toAccountId = to, amountCents = cents, currency = "AUD", note = note, atMillis = at(daysAgo, hour))
    Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "General")),
        accounts = listOf(
            Account(id = 1, name = "Cash", icon = "💵", color = 0xFF4CAF50, openingCents = 18_000, sort = 0),
            Account(id = EVERYDAY, name = "Everyday", icon = "💳", color = 0xFF7C83FD, openingCents = 240_000, sort = 1),
        ),
        people = listOf(
            Account(id = SAM, name = "Sam", kind = AccountKind.PERSON, icon = "👤", color = PERSON_COLOR, sort = 0),
            Account(id = RILEY, name = "Riley", kind = AccountKind.PERSON, icon = "👤", color = 0xFF4DB6AC, sort = 1),
        ),
        categories = categories,
        bills = listOf(
            bill(SUPERMARKET, 0, 17, 12_480, "Food", note = "Supermarket"),
            bill(13, 0, 9, 450, "Drink", note = "Flat white"),
            bill(DINNER, 1, 20, 9_000, "Food", note = "Dinner"),
            bill(14, 2, 15, 4_500, "Fun", account = RILEY, note = "Concert"),
            bill(15, 2, 9, 3_000, null, account = SAM, type = BillType.TRANSFER, to = EVERYDAY),
            bill(16, 3, 11, 6_000, "Daily nes.", note = "Groceries"),
            bill(17, 3, 8, 420, "Trans", note = "Opal"),
        ).sortedWith(compareByDescending<Bill> { it.atMillis }.thenByDescending { it.id }),
        billParts = listOf(
            BillPart(SUPERMARKET, cat("Food"), 9_000), BillPart(SUPERMARKET, cat("Daily nes."), 3_480),
            BillPart(16, cat("Daily nes."), 4_000), BillPart(16, cat("Food"), 2_000),
        ),
        billShares = listOf(BillShare(DINNER, SAM, 3_000), BillShare(DINNER, RILEY, 3_000), BillShare(16, SAM, 2_000)),
    )
}

private val light = sampleSettings.copy(themeMode = Settings.THEME_LIGHT)

@Preview(name = "Home, split and shared", widthDp = 393, heightDp = 1000)
@Composable
fun HomeSplitPreview() = Frame(snapshot = splitSnapshot) { HomeScreen() }

@Preview(name = "Home, split and shared, light", widthDp = 393, heightDp = 1000)
@Composable
fun HomeSplitLightPreview() = Frame(settings = light, snapshot = splitSnapshot) { HomeScreen() }

@Preview(name = "Home with its bar", widthDp = 393, heightDp = 850)
@Composable
fun ShellPreview() = Frame(snapshot = splitSnapshot) { MainShell() }

@Preview(name = "Home with its bar, light", widthDp = 393, heightDp = 850)
@Composable
fun ShellLightPreview() = Frame(settings = light, snapshot = splitSnapshot) { MainShell() }

@Preview(name = "Bill, split and shared", widthDp = 393, heightDp = 873)
@Composable
fun BillSplitPreview() = Frame(snapshot = splitSnapshot) { BillEditScreen(16, NO_DATE, BillType.EXPENSE) }

@Preview(name = "Bill, paid by Riley, light", widthDp = 393, heightDp = 873)
@Composable
fun BillPaidByPreview() = Frame(settings = light, snapshot = splitSnapshot) { BillEditScreen(14, NO_DATE, BillType.EXPENSE) }

@Preview(name = "Settle up with Sam", widthDp = 393, heightDp = 873)
@Composable
fun SettlePreview() = Frame(snapshot = splitSnapshot) { BillEditScreen(0, NO_DATE, BillType.EXPENSE, settle = SAM) }

@Composable
private fun SplitPageSample(left: Boolean) {
    var parts by remember { mutableStateOf(listOf(PartEntry(cat("Food"), "90"), PartEntry(cat("Daily nes."), if (left) "20+4.8" else "34.8"))) }
    SplitPage(BillType.EXPENSE, 12_480, "AUD", parts, onChange = { parts = it }) {}
}

@Preview(name = "Split", widthDp = 393, heightDp = 873)
@Composable
fun SplitPagePreview() = Frame(snapshot = splitSnapshot) { SplitPageSample(left = false) }

@Preview(name = "Split, some left, light", widthDp = 393, heightDp = 873)
@Composable
fun SplitPageLeftPreview() = Frame(settings = light, snapshot = splitSnapshot) { SplitPageSample(left = true) }

@Preview(name = "Share", widthDp = 393, heightDp = 873)
@Composable
fun SharePagePreview() = Frame(snapshot = splitSnapshot) {
    var shares by remember { mutableStateOf(listOf(ShareEntry(SAM, "30"), ShareEntry(RILEY, "30"))) }
    SharePage(9_000, "AUD", shares, onChange = { shares = it }) {}
}

@Preview(name = "Share, light", widthDp = 393, heightDp = 873)
@Composable
fun SharePageLightPreview() = Frame(settings = light, snapshot = splitSnapshot) {
    var shares by remember { mutableStateOf(listOf(ShareEntry(SAM, "20"))) }
    SharePage(6_000, "AUD", shares, onChange = { shares = it }) {}
}

@Preview(name = "Paid by", widthDp = 393, heightDp = 873)
@Composable
fun PaidByPreview() = Frame(snapshot = splitSnapshot) {
    AccountDialog(splitSnapshot.accounts, allowNone = true, onDismiss = {}, selected = RILEY, people = splitSnapshot.people, peopleTitle = "Paid by") {}
}

@Preview(name = "Accounts, people", widthDp = 393, heightDp = 1100)
@Composable
fun AccountsPeoplePreview() = Frame(snapshot = splitSnapshot) { AccountsScreen() }

@Preview(name = "Accounts, people, light", widthDp = 393, heightDp = 1100)
@Composable
fun AccountsPeopleLightPreview() = Frame(settings = light, snapshot = splitSnapshot) { AccountsScreen() }

@Preview(name = "Person, owes you", widthDp = 393, heightDp = 873)
@Composable
fun PersonPreview() = Frame(snapshot = splitSnapshot) { PersonScreen(SAM) }

@Preview(name = "Person, you owe, light", widthDp = 393, heightDp = 873)
@Composable
fun PersonLightPreview() = Frame(settings = light, snapshot = splitSnapshot) { PersonScreen(RILEY) }

@Preview(name = "Add account, person", widthDp = 393, heightDp = 1200)
@Composable
fun AddAccountPersonPreview() = Frame(snapshot = splitSnapshot) { AccountEditScreen(0) }
