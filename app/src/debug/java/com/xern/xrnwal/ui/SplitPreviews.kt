package com.xern.xrnwal.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountKind
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillShare
import com.xern.xrnwal.data.BillSplit
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.PERSON_COLOR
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

/** The add page with [parts] in its strip, the last being typed into. */
@Composable
private fun SplitSample(settings: Settings, vararg parts: Pair<String, String>) = Frame(settings = settings, snapshot = splitSnapshot) {
    val first = BillSplit.start(cat(parts.first().first), "124.8")
    BillEditScreen(0, NO_DATE, BillType.EXPENSE, sample = parts.drop(1).fold(first) { split, (name, text) -> split.pick(cat(name)).type(text) })
}

@Preview(name = "Split in two", widthDp = 393, heightDp = 873)
@Composable
fun SplitTwoPreview() = SplitSample(Settings(), "Food" to "", "Daily nes." to "34.8")

@Preview(name = "Split in two, light", widthDp = 393, heightDp = 873)
@Composable
fun SplitTwoLightPreview() = SplitSample(light, "Food" to "", "Daily nes." to "34.8")

@Preview(name = "Split in three", widthDp = 393, heightDp = 873)
@Composable
fun SplitThreePreview() = SplitSample(Settings(), "Food" to "", "Daily nes." to "34.8", "Drink" to "12+4.5")

@Preview(name = "Split in six, over the bill", widthDp = 393, heightDp = 873)
@Composable
fun SplitSixPreview() = SplitSample(light, "Food" to "", "Daily nes." to "34.8", "Drink" to "16.5", "Gift" to "45", "Snacks" to "20", "Health" to "31")

@Preview(name = "Rows of split bills", widthDp = 393, heightDp = 640)
@Composable
fun SplitRowsPreview() = Frame(snapshot = manyParts) { SplitRows() }

@Preview(name = "Rows of split bills, light", widthDp = 393, heightDp = 640)
@Composable
fun SplitRowsLightPreview() = Frame(settings = light, snapshot = manyParts) { SplitRows() }

/** Two, three and six parts, then the first again as a list of Daily nes. shows it. */
@Composable
private fun SplitRows() = Column(Modifier.padding(16.dp)) {
    BillDays(manyParts.bills, manyParts) {}
    BillDays(manyParts.bills.takeLast(1), manyParts, categories = setOf(cat("Daily nes."))) {}
}

private val manyParts: Snapshot = run {
    val split = listOf(
        listOf("Food" to 9_000L, "Daily nes." to 3_480L),
        listOf("Food" to 6_220L, "Daily nes." to 2_200L, "Drink" to 1_050L),
        listOf("Food" to 112_050L, "Daily nes." to 22_045L, "Drink" to 10_599L, "Gift" to 4_500L, "Snacks" to 1_999L, "Health" to 1_500L),
    )
    splitSnapshot.copy(
        bills = split.mapIndexed { i, parts ->
            Bill(id = i + 1L, ledgerId = 1, type = BillType.EXPENSE, categoryId = cat("Food"), accountId = EVERYDAY, amountCents = parts.sumOf { it.second }, currency = "AUD", note = "Supermarket", atMillis = at(0, 9 + i))
        }.reversed(),
        billParts = split.flatMapIndexed { i, parts -> parts.map { (name, cents) -> BillPart(i + 1L, cat(name), cents) } },
        billShares = emptyList(),
    )
}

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
