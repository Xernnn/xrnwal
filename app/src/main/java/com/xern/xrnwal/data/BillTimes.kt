package com.xern.xrnwal.data

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.temporal.ChronoUnit

/** The time of another bill on a day, offered on the date page as "12:41 · Coles". */
data class DayTime(val time: LocalTime, val label: String)

/** What a bill is called on a time chip: its note, else its category, or for a transfer its two accounts. */
fun Snapshot.billLabel(bill: Bill): String = when {
    bill.note.isNotBlank() -> bill.note.trim()
    bill.type == BillType.TRANSFER -> "${accountName(bill.accountId) ?: "?"} » ${accountName(bill.toAccountId) ?: "?"}"
    else -> categoryLabel(bill.categoryId)
}

/**
 * The times of the bills already on [date] in [ledger], to the minute, for one receipt entered as a
 * bill per category: the ones entered last first (the highest id), each time once, at most [limit].
 * The bill being edited, [except], is left out, and so are those a recurring rule recorded, whose
 * time is the rule's and not a purchase's.
 */
fun Snapshot.timesOn(date: LocalDate, ledger: Long, except: Long = 0, limit: Int = 4): List<DayTime> =
    bills.asSequence()
        .filter { it.ledgerId == ledger && it.id != except && it.recurringId == null && it.date == date }
        .sortedByDescending { it.id }
        .map { DayTime(it.dateTime.toLocalTime().truncatedTo(ChronoUnit.MINUTES), billLabel(it)) }
        .distinctBy { it.time }
        .take(limit)
        .toList()

/** The time of the bill this phone saved last as a new one, and when it was saved ([AppUi][com.xern.xrnwal.ui.AppUi]). */
data class LastEntry(val at: LocalDateTime, val savedMillis: Long)

/** How long after a bill is saved the next one is offered its time. */
const val SAME_TIME_WINDOW_MILLIS = 5 * 60_000L

/**
 * The time of the bill saved last, to the minute, for a new bill opened at [nowMillis] whose time is
 * [page]: only within [SAME_TIME_WINDOW_MILLIS] of that save, as the next part of the same receipt,
 * and only when the page doesn't have that minute already. Null otherwise.
 */
fun LastEntry?.sameTimeFor(page: LocalDateTime, nowMillis: Long): LocalDateTime? {
    val last = this ?: return null
    if (nowMillis - last.savedMillis !in 0..SAME_TIME_WINDOW_MILLIS) return null
    val at = last.at.truncatedTo(ChronoUnit.MINUTES)
    return at.takeUnless { it == page.truncatedTo(ChronoUnit.MINUTES) }
}
