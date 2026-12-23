package com.xern.xrnwal.data

import java.time.LocalDateTime

/**
 * The add page after Save and next, for a receipt entered as a bill per category: empty, on what the
 * bills of one receipt share. [round] tells it from the page before, which may have shared the same.
 */
data class NextBill(val round: Int, val type: Int, val ledgerId: Long, val accountId: Long?, val currency: String, val at: LocalDateTime) {
    companion object {
        fun after(saved: Bill, at: LocalDateTime, before: NextBill?) =
            NextBill((before?.round ?: 0) + 1, saved.type, saved.ledgerId, saved.accountId, saved.currency, at)
    }
}
