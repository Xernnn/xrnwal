package com.xern.xrnwal.ui

import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.domain.NoticeAmount

/** The app's start screen, in the NavHost. */
const val START = "main"

/** The add page filled in with a [com.xern.xrnwal.data.Draft], and [amount] for one whose own wasn't read. */
fun draftRoute(id: Long, amount: NoticeAmount? = null, code: String? = null) =
    "edit?draft=$id" + if (amount != null) "&cents=${amount.cents}&code=$code" else ""

private val LINK = Regex("xrnwal://(bill|account|plan|draft)/([0-9]{1,19})")

/** A new bill of an amount worked out elsewhere: xrntool's calculator. In hundredths, as bills are kept. */
private val NEW = Regex("xrnwal://new\\?cents=([0-9]{1,13})&code=([A-Z]{3})")

/** Whether an address opened here is one of xrnwal's own: xrnhub's search opens what it found with them. */
fun isLink(address: String?): Boolean = address?.startsWith("xrnwal:") == true

/**
 * The page [link] leads to: a bill's, an account's or a savings plan's, as a tap on one opens it, the add
 * page with a draft or an amount in it, or [START] when the link isn't understood or what it names isn't in the wallet. Null is not yet: while
 * the lock screen is up nothing may be opened behind it, and the wallet may still be loading.
 */
fun linkRoute(link: String, lockShown: Boolean, s: Snapshot): String? {
    if (lockShown || s.ledgers.isEmpty()) return null
    // A subscription's notice opens the Subscriptions page.
    if (link == "xrnwal://subscriptions") return "subscriptions"
    NEW.matchEntire(link)?.let { m ->
        val (cents, code) = m.destructured
        return if (cents.toLong() > 0) "edit?cents=${cents.toLong()}&code=$code" else START
    }
    val (kind, number) = LINK.matchEntire(link)?.destructured ?: return START
    val id = number.toLongOrNull() ?: return START
    return when (kind) {
        "bill" -> if (s.bills.any { it.id == id }) "edit?id=$id" else START
        "draft" -> if (s.waiting.any { it.id == id }) draftRoute(id) else START
        "account" -> if (id in s.accountById) "account/$id" else START
        else -> if (s.plans.any { it.id == id }) "savings/plan/$id" else START
    }
}
