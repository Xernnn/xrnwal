package com.xern.xrnwal.data

import java.time.LocalDate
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

