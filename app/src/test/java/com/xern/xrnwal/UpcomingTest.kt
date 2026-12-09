package com.xern.xrnwal

import com.xern.xrnwal.data.ALL_LEDGERS
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.Recurring
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.name
import com.xern.xrnwal.data.nextExpense
import com.xern.xrnwal.data.upcoming
import com.xern.xrnwal.data.whenFrom
import com.xern.xrnwal.domain.RepeatKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime

/** Home's Upcoming: what recurring rules record in the next seven days. */
class UpcomingTest {
    private val food = Category(id = 1, type = BillType.EXPENSE, name = "Food", icon = "🍔")
    private val pay = Category(id = 2, type = BillType.INCOME, name = "Salary", icon = "💰")
    private val card = Account(id = 1, name = "Card", currency = "AUD")
    private val dong = Account(id = 2, name = "Dong wallet", currency = "VND")
    private val snapshot = Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "General"), Ledger(id = 2, name = "Trip")),
        accounts = listOf(card, dong),
        categories = listOf(food, pay),
        rates = listOf(CurrencyRate("VND", 0.00006)),
    )

    private val start = LocalDate.of(2026, 12, 1)

    private fun rule(id: Long, cents: Long, repeat: RepeatKind = RepeatKind.MONTHLY, value: Int = 1, generated: Int = 0, change: (Recurring) -> Recurring = { it }) = change(
        Recurring(
            id = id, ledgerId = 1, type = BillType.EXPENSE, categoryId = food.id, accountId = card.id, amountCents = cents,
            currency = "AUD", startEpochDay = start.toEpochDay(), repeatKind = repeat.name, repeatValue = value,
            minuteOfDay = 9 * 60, times = 0, generated = generated,
        ),
    )

    @Test
    fun upcomingListsWhatRulesRecordInTheNextSevenDaysWithTheirTotal() {
        val now = LocalDateTime.of(2026, 12, 4, 12, 0)
        // Rent on the 7th, monthly; the first, on 7 Dec, not recorded yet.
        val rent = rule(1, 165_000, value = 7)
        // A weekly gym on Fridays, already recorded this morning, 4 Dec: the next is the 11th.
        val gym = rule(2, 1_500, RepeatKind.WEEKLY, value = 5, generated = 1)
        // Pay, income in dong at today's rate.
        val salary = rule(3, 50_000_000, value = 10) { it.copy(type = BillType.INCOME, categoryId = pay.id, accountId = dong.id, currency = "VND") }
        // Due on the 20th: too far.
        val phone = rule(4, 3_000, value = 20)
        val s = snapshot.copy(recurring = listOf(phone, salary, gym, rent))
        val upcoming = s.upcoming(now, ALL_LEDGERS)
        assertEquals(
            listOf(LocalDateTime.of(2026, 12, 7, 9, 0) to 1L, LocalDateTime.of(2026, 12, 10, 9, 0) to 3L, LocalDateTime.of(2026, 12, 11, 9, 0) to 2L),
            upcoming.bills.map { it.at to it.rule.id },
        )
        assertEquals(166_500L, upcoming.expenseCents)
        assertEquals(3_000L, upcoming.incomeCents)
    }

    @Test
    fun upcomingLeavesOutWhatNoRuleWillRecord() {
        val now = LocalDateTime.of(2026, 12, 4, 12, 0)
        val daily = rule(1, 500, RepeatKind.DAILY, generated = 3)
        // Today at 9:00 is due but not recorded yet: the next start records it, so it isn't upcoming.
        assertEquals((5..11).map { LocalDate.of(2026, 12, it) }, snapshot.copy(recurring = listOf(daily)).upcoming(now, ALL_LEDGERS).bills.map { it.at.toLocalDate() })
        // A rule with its last time behind it, one into a deleted account or ledger, or another ledger.
        val finished = daily.copy(times = 3)
        val lastOne = daily.copy(times = 5)
        val noAccount = daily.copy(id = 2, accountId = 99)
        val noLedger = daily.copy(id = 3, ledgerId = 9)
        val trip = daily.copy(id = 4, ledgerId = 2)
        assertEquals(emptyList<Any>(), snapshot.copy(recurring = listOf(finished, noAccount, noLedger)).upcoming(now, ALL_LEDGERS).bills)
        assertEquals(listOf(LocalDate.of(2026, 12, 5)), snapshot.copy(recurring = listOf(lastOne)).upcoming(now, ALL_LEDGERS).bills.map { it.at.toLocalDate() })
        assertEquals(emptyList<Any>(), snapshot.copy(recurring = listOf(trip)).upcoming(now, 1).bills)
        assertEquals(7, snapshot.copy(recurring = listOf(trip)).upcoming(now, 2).bills.size)
        // Later today counts.
        assertEquals(LocalDateTime.of(2026, 12, 4, 9, 0), snapshot.copy(recurring = listOf(daily)).upcoming(LocalDateTime.of(2026, 12, 4, 8, 0), ALL_LEDGERS).bills.first().at)
    }

    @Test
    fun theBudgetCardNamesTheSoonestExpenseAndWhenItComes() {
        val now = LocalDateTime.of(2026, 12, 4, 12, 0)
        // Pay comes first, on the 5th, but it isn't an expense; rent on the 7th is.
        val salary = rule(1, 300_000, value = 5) { it.copy(type = BillType.INCOME, categoryId = pay.id) }
        val rent = rule(2, 165_000, value = 7) { it.copy(note = " Rent ") }
        val gym = rule(3, 1_500, value = 9)
        val s = snapshot.copy(recurring = listOf(gym, rent, salary))
        val next = s.upcoming(now, ALL_LEDGERS).nextExpense!!
        assertEquals(2L, next.rule.id)
        assertEquals("Rent", next.name(s))
        assertEquals("in 3 days", next.whenFrom(now.toLocalDate()))
        // With no note, its category names it.
        assertEquals("Food", s.upcoming(now, ALL_LEDGERS).bills.first { it.rule.id == 3L }.name(s))
    }

    @Test
    fun laterTodayAndTomorrowReadAsWords() {
        val now = LocalDateTime.of(2026, 12, 7, 6, 0)
        val s = snapshot.copy(recurring = listOf(rule(1, 165_000, value = 7), rule(2, 1_500, value = 8)))
        val bills = s.upcoming(now, ALL_LEDGERS).bills
        assertEquals(listOf("today", "tomorrow"), bills.map { it.whenFrom(now.toLocalDate()) })
    }

    @Test
    fun onlyIncomeToComeLeavesTheBudgetCardWithoutALine() {
        val now = LocalDateTime.of(2026, 12, 4, 12, 0)
        val s = snapshot.copy(recurring = listOf(rule(1, 300_000, value = 5) { it.copy(type = BillType.INCOME, categoryId = pay.id) }))
        assertNull(s.upcoming(now, ALL_LEDGERS).nextExpense)
    }
}
