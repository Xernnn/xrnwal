package com.xern.xrnwal.data

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.domain.MoneyWay
import com.xern.xrnwal.domain.NoticeApp
import com.xern.xrnwal.domain.NoticeReader
import com.xern.xrnwal.domain.NoticeReading
import com.xern.xrnwal.domain.ShopName
import kotlinx.serialization.Serializable
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.max

/** A notification of a bank's, as it reached the phone. [stamp] is the time the bank's app gave it, or [atMillis]. */
data class BankNotice(val app: String, val title: String, val text: String, val atMillis: Long, val stamp: Long = atMillis) {
    private val hash: String get() = sha256("$app\n$title\n$text").take(24)

    /** What [Draft.seen] keeps of it: enough to know it again, and nothing that could be read. */
    val mark: String get() = "$hash:$stamp:$atMillis"

    /** Whether [mark] is this notice's: the same words, at the bank's same time or within a minute. */
    fun isMarked(mark: String): Boolean {
        val (words, stamp, at) = mark.split(':').takeIf { it.size == 3 } ?: return false
        return words == hash && (stamp.toLongOrNull() == this.stamp || abs((at.toLongOrNull() ?: return false) - atMillis) <= SAME_NOTICE_MILLIS)
    }

    private companion object {
        const val SAME_NOTICE_MILLIS = 60_000L
    }
}

object DraftState {
    /** Waits under To confirm. */
    const val WAITING = 0

    /** Became the bills it names. Kept a week, so the same purchase told again is known. */
    const val RECORDED = 1

    /** Was in the wallet already: listed under Already in. */
    const val MATCHED = 2

    /** Not a bill, said the owner. Kept a week, as [RECORDED]. */
    const val TURNED_DOWN = 3

    /** Names money, but not what happened. Listed under Not read. */
    const val UNREAD = 4
}

/**
 * A bill read from a bank's notice, until the owner confirms it. It counts in no total, and stays on this
 * phone: it is in no backup file and no server copy. See `docs/bank-notices.md`. Serializable for the
 * Undo of a notification, which hands it back ([Recorded]).
 */
@Serializable
@Entity(indices = [Index("state")])
data class Draft(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val state: Int = DraftState.WAITING,
    /** The packages that told of it, comma separated: the bank's, and Google Wallet's for the same tap. */
    val apps: String,
    /** The [BankNotice.mark] of each notice, comma separated. */
    val seen: String,
    val atMillis: Long,
    val offsetSeconds: Int = localOffset(atMillis),
    /** Whether money left [accountId], or came into it. */
    val out: Boolean = true,
    /** The [BillType] it will be recorded as. */
    val type: Int = if (out) BillType.EXPENSE else BillType.INCOME,
    /** What is still to be recorded: less than [toldCents] once a part of the receipt is. */
    val amountCents: Long,
    val currency: String,
    /** The amount as the notice told it, by which it is known again. */
    val toldCents: Long = amountCents,
    /** What the shop asked, where that was in another currency than the account's. 0 for none. */
    val foreignCents: Long = 0,
    val foreignCurrency: String = "",
    val accountId: Long? = null,
    /** For a transfer, the owner's account on the other side. */
    val otherAccountId: Long? = null,
    val categoryId: Long? = null,
    /** The shop as the bill will name it, and as the notice wrote it. */
    val note: String = "",
    val shop: String = "",
    /** Tag ids, comma separated, as [Recurring.tagIds]. */
    val tagIds: String = "",
    val inBudget: Boolean = true,
    /** The card's last digits, where the notice names one. */
    val card: String = "",
    /** The notice's own words. Gone once the draft is dealt with. */
    val text: String = "",
    /** The bills it became, or was matched to, comma separated. */
    val billIds: String = "",
    /** The recurring rule that will record it, and the day it does. */
    val ruleId: Long? = null,
    val ruleDay: Long? = null,
) {
    val tags: List<Long> get() = ids(tagIds)
    val bills: List<Long> get() = ids(billIds)
    val date: LocalDate get() = LocalDate.ofEpochDay(Math.floorDiv(atMillis / 1000 + offsetSeconds, 86_400L))
    val untouched: Boolean get() = amountCents == toldCents

    fun toldBy(app: String): Boolean = app in apps.split(',')

    private fun ids(text: String) = text.split(',').mapNotNull { it.trim().toLongOrNull() }

    /** Dealt with: what it said goes, and what another notice of the same purchase is known by stays. */
    fun closed(state: Int, bills: List<Long> = this.bills): Draft {
        val kept = if (state == DraftState.MATCHED) this else copy(note = "", shop = "")
        return kept.copy(state = state, text = "", billIds = bills.joinToString(","))
    }
}

// Reading a notice into a draft

private const val MINUTE_MILLIS = 60_000L
private const val DAY_MILLIS = 24 * 60 * MINUTE_MILLIS

/** How far apart two apps may tell of one purchase, at one amount, and abroad in two currencies. */
private const val SAME_PURCHASE_MILLIS = 10 * MINUTE_MILLIS
private const val ABROAD_MILLIS = 3 * MINUTE_MILLIS

/** What an amount in another currency may be off by: the bank's rate and fee against this app's rate. */
private const val ABROAD_SHARE = 0.05

/** How many days a recurring rule's date may be from the bank's. */
private const val RULE_DAYS = 3L

/** The draft [read] makes of [notice], filled with what the shop had before. */
fun Snapshot.draftOf(notice: BankNotice, read: NoticeReading.Moved, settings: NoticeSettings): Draft {
    val card = read.card.orEmpty()
    val account = settings.accountFor(notice.app, card)?.let(accountById::get)?.takeUnless { it.archived }
    val code = read.amount.codeFor(account?.currency, baseCurrency)
    val foreign = read.foreign?.let { it.cents to it.codeFor(account?.currency, baseCurrency) }?.takeIf { it.second != code }
    // The amount in the account's own currency is what it was charged, whichever the notice names first.
    val swap = foreign != null && foreign.second == account?.currency
    val draft = Draft(
        apps = notice.app,
        seen = notice.mark,
        atMillis = notice.atMillis,
        out = read.way == MoneyWay.OUT,
        amountCents = if (swap) foreign.first else read.amount.cents,
        currency = if (swap) foreign.second else code,
        foreignCents = if (swap) read.amount.cents else foreign?.first ?: 0,
        foreignCurrency = if (swap) code else foreign?.second.orEmpty(),
        accountId = account?.id,
        shop = read.shop.orEmpty(),
        card = card,
        text = listOf(notice.title, notice.text).filter { it.isNotBlank() }.joinToString("\n"),
    )
    val filled = filled(draft)
    if (filled.categoryId != null || filled.type == BillType.TRANSFER || choices(filled).isNotEmpty()) return filled
    val named = read.category?.let(NoticeReader::fold) ?: return filled
    return filled.copy(categoryId = categories.firstOrNull { it.type == filled.type && it.active && NoticeReader.fold(it.name) == named }?.id)
}

/** [draft] with the name, category, tags and budget switch its shop had last time, as far as the wallet still has them. */
fun Snapshot.filled(draft: Draft): Draft {
    val shop = shopOf(draft)
    val plain = draft.copy(
        type = if (draft.out) BillType.EXPENSE else BillType.INCOME,
        otherAccountId = null,
        note = shop?.name ?: ShopName.tidy(draft.shop),
        tagIds = shop?.tags.orEmpty().filter { it in tagById }.joinToString(","),
        inBudget = shop?.inBudget ?: true,
    )
    val other = shop?.otherAccountId?.let(accountById::get)?.takeUnless { it.archived || it.id == draft.accountId }
    if (shop?.type == BillType.TRANSFER && other != null) return plain.copy(type = BillType.TRANSFER, otherAccountId = other.id, categoryId = null)
    return plain.copy(categoryId = recentCategories(plain).singleOrNull())
}

/** Whether two drafts are of one shop, whose name both notices give. */
fun Draft.sameShop(other: Draft): Boolean = out == other.out && ShopName.key(shop).let { it.isNotEmpty() && it == ShopName.key(other.shop) }

fun Snapshot.shopOf(draft: Draft): Shop? {
    val key = ShopName.key(draft.shop).ifEmpty { return null }
    return shops.firstOrNull { it.key == key && it.out == draft.out }
}

/**
 * The categories of the last bills there, newest first: from what the shop was recorded under, or, before
 * the first time, from the bills that carry its name already.
 */
private fun Snapshot.recentCategories(draft: Draft): List<Long> {
    val type = if (draft.out) BillType.EXPENSE else BillType.INCOME
    val learned = shopOf(draft)?.recentCategories.orEmpty()
    val recent = learned.ifEmpty {
        val name = ShopName.key(draft.note).ifEmpty { return emptyList() }
        bills.asSequence().filter { it.type == type && it.note.isNotBlank() && ShopName.key(it.note) == name }
            .sortedByDescending { it.atMillis }.take(Shop.RECENT).mapNotNull { it.categoryId }.toList()
    }
    return recent.distinct().filter { id -> categoryById[id].let { it != null && it.type == type && it.active } }
}

/** For a draft without a category, those its shop had, newest first: a supermarket's bills go under several. */
fun Snapshot.choices(draft: Draft): List<Long> =
    if (draft.categoryId != null || draft.type == BillType.TRANSFER) emptyList() else recentCategories(draft)

// One purchase, one bill

sealed interface Weighed {
    /** The same notice again. */
    data object Seen : Weighed

    /** Another app told of a purchase there is a draft of already: [draft], to be stored in its place. */
    data class Joined(val draft: Draft) : Weighed

    /** A new one, waiting or [DraftState.MATCHED]. */
    data class Fresh(val draft: Draft) : Weighed
}

/** What [told], just read from [notice], is to this wallet. */
fun Snapshot.weigh(notice: BankNotice, told: Draft): Weighed {
    if (drafts.any { it.saw(notice) }) return Weighed.Seen
    twin(told)?.let { return Weighed.Joined(joined(it, told)) }
    val answer = answerTo(told) ?: return Weighed.Fresh(told)
    return Weighed.Fresh(told.answered(answer))
}

fun Draft.saw(notice: BankNotice): Boolean = seen.split(',').any(notice::isMarked)

fun Draft.answered(answer: Answer): Draft =
    closed(DraftState.MATCHED, (bills + answer.billIds).distinct()).copy(ruleId = answer.ruleId, ruleDay = answer.ruleDay)

private fun agree(a: Long?, b: Long?): Boolean = a == null || b == null || a == b

/** Whether the two amounts are one seen in two currencies, at today's rates. */
private fun Snapshot.nearly(cents: Long, code: String, otherCents: Long, other: String): Boolean {
    if (code == other) return false
    val a = Money.convert(cents, knownRate(code) ?: return false)
    val b = Money.convert(otherCents, knownRate(other) ?: return false)
    return abs(a - b) <= ABROAD_SHARE * max(a, b)
}

private fun Draft.told(): List<Pair<Long, String>> =
    listOfNotNull(toldCents to currency, (foreignCents to foreignCurrency).takeIf { foreignCents > 0 })

/** The draft of the same purchase another app told of: Google Wallet's for the bank's, and the other way round. */
private fun Snapshot.twin(told: Draft): Draft? {
    val others = drafts.filter {
        it.state != DraftState.UNREAD && it.out == told.out && !it.toldBy(told.apps) && agree(it.accountId, told.accountId)
    }
    fun within(millis: Long) = others.filter { abs(it.atMillis - told.atMillis) <= millis }
    fun List<Draft>.nearest() = minByOrNull { abs(it.atMillis - told.atMillis) }
    within(SAME_PURCHASE_MILLIS).filter { other -> other.told().any { it in told.told() } }.nearest()?.let { return it }
    return within(ABROAD_MILLIS).filter {
        it.accountId != null && told.accountId != null && nearly(it.toldCents, it.currency, told.toldCents, told.currency)
    }.nearest()
}

/** [draft] and [told] as one: the bank knows the account and what it was charged, and the name that reads better is kept. */
private fun Snapshot.joined(draft: Draft, told: Draft): Draft {
    val both = draft.copy(
        apps = "${draft.apps},${told.apps}",
        seen = "${draft.seen},${told.seen}",
        card = draft.card.ifEmpty { told.card },
    )
    if (draft.state != DraftState.WAITING) return both
    val (bank, other) = if (NoticeApp.of(draft.apps.substringBefore(',')).purchasesOnly) told to draft else draft to told
    val earlier = if (draft.atMillis <= told.atMillis) draft else told
    val one = both.copy(
        atMillis = earlier.atMillis,
        offsetSeconds = earlier.offsetSeconds,
        accountId = bank.accountId ?: other.accountId,
        shop = ShopName.cleaner(draft.shop, told.shop).orEmpty(),
        text = bank.text,
    ).let {
        if (!draft.untouched) return@let it
        val foreign = bank.told().getOrNull(1) ?: other.told().firstOrNull { money -> money.second != bank.currency }
        it.copy(
            amountCents = bank.toldCents, toldCents = bank.toldCents, currency = bank.currency,
            foreignCents = foreign?.first ?: 0, foreignCurrency = foreign?.second.orEmpty(),
        )
    }
    val filled = filled(one)
    if (filled.categoryId != null || filled.type == BillType.TRANSFER || choices(filled).isNotEmpty()) return filled
    return filled.copy(categoryId = draft.categoryId ?: told.categoryId)
}

/** What in the wallet a draft is already: bills, or one a recurring rule is about to record. */
data class Answer(val billIds: List<Long> = emptyList(), val ruleId: Long? = null, val ruleDay: Long? = null)

/**
 * The bills that are [draft]'s purchase, or null. One bill answers one notice only, so those another draft
 * became or was matched to are out: two coffees at one price on one day are two. A transfer answers two,
 * the bank's the money left and the bank's it came to.
 */
fun Snapshot.answerTo(draft: Draft): Answer? {
    val others = drafts.filter { it.id != draft.id || draft.id == 0L }
    val taken = drafts.flatMapTo(HashSet()) { d -> d.bills.map { it to d.out } }
    fun free(bill: Bill) = (bill.id to draft.out) !in taken && (bill.type == BillType.TRANSFER || (bill.id to !draft.out) !in taken)
    // As pairs of a rule and a day, to hold against a bill's, which may have no rule.
    val rules: Set<Pair<Long?, Long?>> = others.filter { it.ruleId != null }.mapTo(HashSet()) { it.ruleId to it.ruleDay }
    val free = bills.filter { free(it) && (it.recurringId to it.date.toEpochDay()) !in rules && isMoneyOf(draft, it) }

    val typed = free.filter { it.recurringId == null && abs(it.atMillis - draft.atMillis) <= DAY_MILLIS }
    typed.filter { bill -> moneyIn(bill, draft).any { draft.leaves(it) } }
        .minByOrNull { abs(it.atMillis - draft.atMillis) }?.let { return Answer(listOf(it.id)) }
    receipt(draft, typed)?.let { return Answer(it) }

    fun close(bill: Bill) = moneyIn(bill, draft).any { draft.leaves(it) || (draft.untouched && nearly(it.first, it.second, draft.amountCents, draft.currency)) }
    free.filter { it.recurringId != null && abs(it.date.toEpochDay() - draft.date.toEpochDay()) <= RULE_DAYS && close(it) }
        .minByOrNull { abs(it.atMillis - draft.atMillis) }?.let { return Answer(listOf(it.id)) }
    return recurring.firstNotNullOfOrNull { rule ->
        stepsAround(rule, draft.date).firstNotNullOfOrNull { day ->
            val bill = rule.billAt(day.atTime(rule.minuteOfDay / 60, rule.minuteOfDay % 60), baseCurrency, rates, accounts)
            Answer(ruleId = rule.id, ruleDay = day.toEpochDay())
                .takeIf { (rule.id to day.toEpochDay()) !in rules && isMoneyOf(draft, bill) && close(bill) }
        }
    }
}

/** Whether a draft that waits is in the wallet already. */
fun Snapshot.answersSome(): Boolean = waiting.any { answerTo(it) != null }

/** Whether [bill] moves money the way [draft] does, in its account or in none. A transfer has to name the account. */
private fun isMoneyOf(draft: Draft, bill: Bill): Boolean = when (bill.type) {
    BillType.TRANSFER -> draft.accountId != null && draft.accountId == (if (draft.out) bill.accountId else bill.toAccountId)
    BillType.EXPENSE -> draft.out && agree(bill.accountId, draft.accountId)
    else -> !draft.out && agree(bill.accountId, draft.accountId)
}

/** What [bill] comes to, in each currency it is known in: a bank tells of a transfer with its fee or without. */
private fun Snapshot.moneyIn(bill: Bill, draft: Draft): List<Pair<Long, String>> = buildList {
    val arrives = bill.type == BillType.TRANSFER && !draft.out
    val fixed = accountById[if (bill.type == BillType.TRANSFER) bill.toAccountId else bill.accountId]?.currency
    if (bill.type != BillType.TRANSFER || !arrives || bill.toAmountCents == null) add(bill.amountCents to bill.currency)
    if (bill.toAmountCents != null && fixed != null && (bill.type != BillType.TRANSFER || arrives)) add(bill.toAmountCents to fixed)
    if (bill.type == BillType.TRANSFER && draft.out && bill.feeCents > 0) add(bill.amountCents + bill.feeCents to bill.currency)
}

/** Whether [money] is exactly what of this draft is still to be recorded. */
private fun Draft.leaves(money: Pair<Long, String>): Boolean =
    money == amountCents to currency || (untouched && foreignCents > 0 && money == foreignCents to foreignCurrency)

/** One receipt entered as a bill per category: those of one minute, under one name first, that add up to [draft]. */
private fun receipt(draft: Draft, typed: List<Bill>): List<Long>? {
    val parts = typed.filter { it.type != BillType.TRANSFER }
    fun sum(of: (Bill) -> Any): List<Long>? = parts.groupBy(of).values
        .filter { it.size > 1 && draft.leaves(it.sumOf(Bill::amountCents) to it.first().currency) }
        .minByOrNull { abs(it.first().atMillis - draft.atMillis) }?.map { it.id }
    fun moment(bill: Bill) = Triple(bill.atMillis / MINUTE_MILLIS, bill.currency, bill.accountId)
    return sum { moment(it) to NoticeReader.fold(it.note.trim()) } ?: sum(::moment)
}

/** The days near [date] on which [rule] has still to record a bill. */
private fun Snapshot.stepsAround(rule: Recurring, date: LocalDate): List<LocalDate> {
    if (rule.ledgerId !in ledgerById || rule.accountGone(accountById.keys) || rule.problem() != null) return emptyList()
    return generateSequence(rule.generated) { it + 1 }
        .takeWhile { rule.times == 0 || it < rule.times }
        .take(MAX_STEPS)
        .map { rule.rule.occurrence(rule.start, it) }
        .takeWhile { !it.isAfter(date.plusDays(RULE_DAYS)) }
        .filter { !it.isBefore(date.minusDays(RULE_DAYS)) }
        .toList()
}

private const val MAX_STEPS = 2_000

// Recording

/** The ledger a new bill goes in: the one Home shows, or the first while it shows them all. */
fun Snapshot.newBillLedger(settings: Settings): Long =
    settings.activeLedger.takeIf { it in ledgerById } ?: ledgers.firstOrNull()?.id ?: 0

/** Whether a draft can be recorded as it stands: its currency has a rate. */
fun Snapshot.hasRate(draft: Draft): Boolean = knownRate(draft.currency) != null

/** The bill [draft] becomes, under [categoryId]. */
fun Snapshot.billOf(draft: Draft, ledgerId: Long, categoryId: Long? = draft.categoryId): Bill {
    val transfer = draft.type == BillType.TRANSFER
    val bill = Bill(
        ledgerId = ledgerId,
        type = draft.type,
        categoryId = categoryId.takeUnless { transfer },
        accountId = if (transfer && !draft.out) draft.otherAccountId else draft.accountId,
        toAccountId = if (!transfer) null else if (draft.out) draft.otherAccountId else draft.accountId,
        amountCents = draft.amountCents,
        currency = draft.currency,
        rate = rate(draft.currency),
        note = draft.note.trim(),
        atMillis = draft.atMillis,
        inBudget = draft.inBudget,
        offsetSeconds = draft.offsetSeconds,
    )
    return bill.copy(toAmountCents = fixedAmount(bill))
}

/**
 * The draft once [bill] was recorded for it as [billId]. Less than its amount leaves the rest waiting, for
 * a receipt entered in parts, and without the category that part had. Otherwise it is dealt with. What one
 * already in was matched to is let go. One that couldn't be read stays under Not read with the shop typed
 * for it, so its wording can be copied without the shop.
 */
fun Draft.after(bill: Bill, billId: Long): Draft {
    val left = if (bill.currency == currency) amountCents - bill.amountCents else 0
    val parts = (bills + billId).joinToString(",")
    if (state == DraftState.UNREAD) return copy(billIds = parts, note = bill.note.trim())
    if (state == DraftState.WAITING && left > 0) {
        return copy(amountCents = left, billIds = parts, categoryId = categoryId.takeIf { it != bill.categoryId })
    }
    return closed(DraftState.RECORDED, (if (state == DraftState.WAITING) bills else emptyList()) + billId).copy(ruleId = null, ruleDay = null)
}

/** What became of a notice: the draft it is now, and the bill where it was recorded as it came. */
data class Taken(val draft: Draft, val recorded: Recorded? = null)

/** A draft made into the bill [billId], and what was there before, for Undo. */
@Serializable
data class Recorded(val before: Draft, val billId: Long, val categoryId: Long?, val shopBefore: Shop?, val shopAfter: Shop?)

/** Whether [draft] is recorded as it arrives: its shop is set to, and nothing about it is left to choose. */
fun Snapshot.recordsItself(draft: Draft): Boolean =
    shopOf(draft)?.byItself == true && draft.state == DraftState.WAITING && draft.accountId != null && hasRate(draft) &&
        (draft.categoryId != null || draft.type == BillType.TRANSFER)

/**
 * [drafts] without what has had its time: what was dealt with after a week, what was in already or
 * couldn't be read after 30 days. One that waits stays until the owner says.
 */
fun expired(drafts: List<Draft>, now: Long): List<Draft> = drafts.filter {
    val days = when (it.state) {
        DraftState.WAITING -> return@filter false
        DraftState.MATCHED, DraftState.UNREAD -> 30
        else -> 7
    }
    now - it.atMillis > days * DAY_MILLIS
}

/** [draft] without an account or category that isn't in this wallet, as after a restore. */
fun Snapshot.mended(draft: Draft): Draft = draft.copy(
    accountId = draft.accountId?.takeIf { it in accountById },
    categoryId = draft.categoryId?.takeIf { it in categoryById },
    tagIds = draft.tags.filter { it in tagById }.joinToString(","),
).let {
    if (it.type == BillType.TRANSFER && it.otherAccountId !in accountById) {
        it.copy(type = if (it.out) BillType.EXPENSE else BillType.INCOME, otherAccountId = null)
    } else {
        it
    }
}
