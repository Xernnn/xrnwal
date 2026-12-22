package com.xern.xrnwal.data

import com.xern.xrnwal.domain.RepeatKind
import com.xern.xrnwal.domain.SavingsType
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import kotlin.random.Random

/** The made-up wallet the Guide's pictures show: a year up to [today] of someone's ordinary money. Nobody's, and never stored. */
class GuideWallet(private val today: LocalDate) {
    private val categories: List<Category> =
        Seed.expenseCategories.mapIndexed { i, (name, icon) -> Category(id = i + 1L, type = BillType.EXPENSE, name = name, icon = icon, sort = i) } +
            Seed.incomeCategories.mapIndexed { i, (name, icon) -> Category(id = 101L + i, type = BillType.INCOME, name = name, icon = icon, sort = i) }

    fun category(name: String, type: Int = BillType.EXPENSE): Long = categories.first { it.name == name && it.type == type }.id

    private fun at(day: LocalDate, hour: Int, minute: Int = 0): Long = day.atTime(LocalTime.of(hour, minute)).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

    private fun bill(id: Long, day: LocalDate, hour: Int, category: String?, cents: Long, account: Long = EVERYDAY, note: String = "", type: Int = BillType.EXPENSE, to: Long? = null, tax: Long? = null) =
        Bill(
            id = id, ledgerId = 1, type = type, categoryId = category?.let { category(it, type) }, accountId = account, toAccountId = to,
            amountCents = cents, currency = "AUD", note = note, atMillis = at(day, hour, (id * 7 % 60).toInt()), taxId = tax,
        )

    /** The same year each time it's drawn. */
    private val year: List<Bill> = buildList {
        val random = Random(11)
        var id = 100L
        fun cents(low: Int, high: Int) = (low + random.nextInt(high - low)) * 100L + random.nextInt(20) * 5
        var day = YearMonth.from(today).minusMonths(11).atDay(1)
        // Yesterday and today are the bills written out below.
        while (day < today.minusDays(1)) {
            if (random.nextInt(100) < 60) add(bill(id++, day, 12, "Food", cents(9, 28), note = listOf("Noodles", "Sandwich", "Sushi")[random.nextInt(3)]))
            if (day.dayOfWeek <= DayOfWeek.FRIDAY && random.nextInt(100) < 60) add(bill(id++, day, 8, "Trans", 480, note = "Train"))
            if (day.dayOfWeek == DayOfWeek.SATURDAY) add(bill(id++, day, 11, "Daily nes.", cents(25, 70), note = "Supermarket"))
            if (day.dayOfWeek == DayOfWeek.FRIDAY && random.nextInt(100) < 50) add(bill(id++, day, 20, "Fun", cents(18, 60), CARD, "Cinema"))
            when (day.dayOfMonth) {
                1 -> add(bill(id++, day, 9, "Rent", 140_000, note = "Rent"))
                2 -> add(bill(id++, day, 9, "Salary", 420_000, note = "Pay", type = BillType.INCOME))
                5 -> add(bill(id++, day, 7, "Digital", if (day > today.minusMonths(2)) 1_299 else 1_199, CARD, "Music"))
                9 -> add(bill(id++, day, 7, "Membership", 4_500, CARD, "Gym"))
                16 -> add(bill(id++, day, 15, "Education", cents(20, 60), note = "Course books", tax = 1))
                21 -> if (random.nextInt(100) < 60) add(bill(id++, day, 18, "Side job", cents(150, 420), note = "Tutoring", type = BillType.INCOME))
            }
            day = day.plusDays(1)
        }
    }

    private val recent: List<Bill> = listOf(
        bill(SPLIT, today, 10, "Food", 8_420, note = "Supermarket"),
        bill(12, today, 9, "Drink", 520, CASH, "Coffee"),
        bill(SHARED, today.minusDays(1), 19, "Food", 9_000, CARD, "Dinner for three"),
        bill(14, today.minusDays(1), 13, "Fun", 4_800, RILEY, "Mini golf"),
        bill(15, today.minusDays(1), 8, "Trans", 480, note = "Train"),
    )

    private fun rule(id: Long, name: String, category: String, cents: Long, inDays: Long, type: Int = BillType.EXPENSE): Recurring {
        val start = today.plusDays(inDays).minusMonths(3)
        return Recurring(
            id = id, ledgerId = 1, type = type, categoryId = category(category, type), accountId = EVERYDAY, amountCents = cents, currency = "AUD", note = name,
            startEpochDay = start.toEpochDay(), repeatKind = RepeatKind.MONTHLY.name, repeatValue = start.dayOfMonth, times = 0, generated = 3,
        )
    }

    /** A bank's notice waiting on Home, [minutesAgo] old at [now]. */
    private fun draft(id: Long, shop: String, category: String, cents: Long, minutesAgo: Long, now: Long) = Draft(
        id = id, apps = "", seen = "", atMillis = now - minutesAgo * 60_000, amountCents = cents, currency = "AUD", accountId = EVERYDAY,
        categoryId = category(category), note = shop, shop = shop,
    )

    val snapshot = Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "General"), Ledger(id = 2, name = "Trip", cover = 4, sort = 1), Ledger(id = 3, name = "Old flat", cover = 2, sort = 2, archived = true)),
        accounts = listOf(
            Account(id = EVERYDAY, name = "Everyday", icon = "💳", color = 0xFF7C83FD, openingCents = 240_000, sort = 0),
            Account(id = CASH, name = "Cash", icon = "💵", color = 0xFF4CAF50, openingCents = 18_000, sort = 1),
            Account(id = SAVER, name = "Saver", icon = "🐖", color = 0xFFD94CB5, openingCents = 900_000, sort = 2),
            Account(id = CARD, name = "Credit card", kind = AccountKind.CREDIT, icon = "💳", color = 0xFFFF9800, sort = 3),
        ),
        people = listOf(
            Account(id = SAM, name = "Sam", kind = AccountKind.PERSON, icon = "👤", color = 0xFF26A69A, sort = 0),
            Account(id = RILEY, name = "Riley", kind = AccountKind.PERSON, icon = "👤", color = 0xFF5C6BC0, sort = 1),
        ),
        categories = categories,
        bills = (year + recent).sortedWith(compareByDescending<Bill> { it.atMillis }.thenByDescending { it.id }),
        billParts = listOf(BillPart(SPLIT, category("Food"), 6_220), BillPart(SPLIT, category("Daily nes."), 2_200)),
        billShares = listOf(BillShare(SHARED, SAM, 3_000), BillShare(SHARED, RILEY, 3_000)),
        tags = listOf(Tag(id = 1, name = "Trip", color = 0xFF42A5F5), Tag(id = 2, name = "Moving", color = 0xFFEC407A, sort = 1), Tag(id = 3, name = "Work", color = 0xFF66BB6A, sort = 2)),
        billTags = listOf(BillTag(14, 1)) + year.takeLast(30).take(4).map { BillTag(it.id, 1) } + year.takeLast(9).map { BillTag(it.id, 3) } + year.filter { it.note == "Supermarket" }.takeLast(4).map { BillTag(it.id, 2) },
        budgets = listOf(Budget(id = 1, amountCents = 300_000), Budget(id = 2, categoryId = category("Food"), amountCents = 60_000)),
        recurring = listOf(
            rule(1, "Phone plan", "Digital", 3_500, 2),
            rule(2, "Internet", "Service", 6_900, 5),
        ),
        plans = listOf(
            SavingsPlan(id = 1, type = SavingsType.FLEXIBLE.name, name = "Holiday", icon = "🏖️", targetCents = 300_000, currency = "AUD", startEpochDay = today.minusMonths(3).toEpochDay(), accountId = SAVER, fromAccountId = EVERYDAY),
        ),
        deposits = listOf(80L, 45L, 12L).mapIndexed { i, ago -> SavingsDeposit(id = i + 1L, planId = 1, amountCents = 40_000, atMillis = at(today.minusDays(ago), 9), fromAccountId = EVERYDAY) },
        checklists = listOf(Checklist(id = 1, name = "Groceries"), Checklist(id = 2, name = "Before the trip", sort = 1)),
        checklistItems = listOf("Milk" to true, "Bread" to false, "Eggs" to false).mapIndexed { i, (text, done) -> ChecklistItem(id = i + 1L, checklistId = 1, text = text, done = done, sort = i) } +
            ChecklistItem(id = 4, checklistId = 2, text = "Travel card"),
        reminders = listOf(Reminder(id = 1, name = "Evening", minuteOfDay = 1_260)),
        rates = listOf(CurrencyRate("USD", 1.52), CurrencyRate("EUR", 1.66, 1), CurrencyRate("JPY", 0.0101, 2)),
        templates = listOf(
            template(1, "Coffee", "☕", "Drink", 520, CASH),
            template(2, "Train", "", "Trans", 480),
            template(3, "Lunch at uni", "🍜", "Food", 0),
            template(4, "Groceries", "🛒", "Daily nes.", 0),
            BillTemplate(id = 5, type = BillType.TRANSFER, categoryId = null, accountId = EVERYDAY, toAccountId = SAVER, amountCents = 20_000, currency = "AUD", name = "To savings", icon = "🐖", sort = 4),
        ),
        shops = listOf(
            Shop(id = 1, key = "cornercoffee", name = "Corner Coffee", type = BillType.EXPENSE, recent = "${category("Drink")}", byItself = true),
            Shop(id = 2, key = "harbourgrocer", name = "Harbour Grocer", type = BillType.EXPENSE, recent = "${category("Food")}"),
            Shop(id = 3, key = "harbourbooks", name = "Harbour Books", type = BillType.EXPENSE, recent = "${category("Education")}"),
        ),
        holdings = listOf(
            Holding(id = 1, name = "World index fund", kind = HoldingKind.SHARES, symbol = "WORLD"),
            Holding(id = 2, name = "Super", kind = HoldingKind.SUPER, sort = 1),
        ),
        lots = listOf(Lot(id = 1, holdingId = 1, epochDay = today.minusMonths(8).toEpochDay(), units = "40", cents = 392_000)),
        prices = (0L..8L).map { Price("WORLD", today.minusMonths(it).toEpochDay(), 112.4 - it * 1.8, "AUD") },
        valuations = listOf(Valuation(2, today.minusMonths(5).toEpochDay(), 1_840_000), Valuation(2, today.minusDays(20).toEpochDay(), 1_935_000)),
        subscriptions = listOf(
            Subscription(id = 1, key = "music", name = "Music", categoryId = category("Digital")),
            Subscription(id = 2, key = "gym", name = "Gym", categoryId = category("Membership")),
        ),
        taxKinds = listOf(TaxKind(1, "Study"), TaxKind(2, "Work", 1), TaxKind(3, "Donations", 2)),
    )

    /** With two bills read from a bank's notices, waiting to be confirmed. */
    val withNotices = System.currentTimeMillis().let { now ->
        snapshot.copy(drafts = listOf(draft(1, "Corner Coffee", "Drink", 550, 20, now), draft(2, "Harbour Grocer", "Food", 6_392, 95, now)))
    }

    private fun template(id: Long, name: String, icon: String, category: String, cents: Long, account: Long = EVERYDAY) = BillTemplate(
        id = id, type = BillType.EXPENSE, categoryId = category(category), accountId = account, amountCents = cents, currency = "AUD", note = name, name = name, icon = icon, sort = id.toInt() - 1,
    )

    companion object {
        const val EVERYDAY = 1L
        const val CASH = 2L
        const val SAVER = 3L
        const val CARD = 4L
        const val SAM = 11L
        const val RILEY = 12L
        const val SPLIT = 11L
        const val SHARED = 13L
        const val COFFEE = 1L
        const val TO_SAVINGS = 5L
    }
}
