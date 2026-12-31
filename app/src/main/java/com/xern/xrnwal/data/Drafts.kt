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

/**
 * How far apart two apps may tell of one purchase at one amount, the same where both name its shop, and
 * abroad in two currencies. A phone without signal at the till hears the bank an hour later.
 */
private const val SAME_PURCHASE_MILLIS = 10 * MINUTE_MILLIS
private const val SAME_SHOP_MILLIS = 12 * 60 * MINUTE_MILLIS
private const val ABROAD_MILLIS = 3 * MINUTE_MILLIS

/** How far a bill typed by hand may be from the notice on another day: a late dinner, typed after midnight. */
private const val TYPED_MILLIS = 6 * 60 * MINUTE_MILLIS

/** What an amount in another currency may be off by: the bank's rate and fee against this app's rate. */
private const val ABROAD_SHARE = 0.05

/** How many days a recurring rule's date may be from the bank's, where the notice has the rule's name. Else it is that day's only. */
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
 * the first time, from the bills that carry its name already, in the ledgers in use.
 */
private fun Snapshot.recentCategories(draft: Draft): List<Long> {
    val type = if (draft.out) BillType.EXPENSE else BillType.INCOME
    val learned = shopOf(draft)?.recentCategories.orEmpty()
    val recent = learned.ifEmpty {
        val name = ShopName.key(draft.note).ifEmpty { return emptyList() }
        billsInUse.asSequence().filter { it.type == type && it.note.isNotBlank() && ShopName.key(it.note) == name }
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

/** The shop of [draft], which one that is dealt with has only in its bill. */
private fun Snapshot.nameOf(draft: Draft): String =
    draft.shop.ifEmpty { draft.bills.firstNotNullOfOrNull { id -> bills.firstOrNull { it.id == id }?.note }.orEmpty() }

/** The draft of the same purchase another app told of: Google Wallet's for the bank's, and the other way round. */
private fun Snapshot.twin(told: Draft): Draft? {
    val others = drafts.filter {
        it.state != DraftState.UNREAD && it.out == told.out && !it.toldBy(told.apps) && agree(it.accountId, told.accountId) &&
            // Where an account isn't known, two names that are nothing alike are two purchases.
            !((it.accountId == null || told.accountId == null) && ShopName.differ(nameOf(it), told.shop))
    }
    fun within(millis: Long) = others.filter { abs(it.atMillis - told.atMillis) <= millis }
    fun List<Draft>.nearest() = minByOrNull { abs(it.atMillis - told.atMillis) }
    fun List<Draft>.same() = filter { other -> other.told().any { it in told.told() } }.nearest()
    within(SAME_PURCHASE_MILLIS).same()?.let { return it }
    within(SAME_SHOP_MILLIS).filter { ShopName.akin(nameOf(it), told.shop) }.same()?.let { return it }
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
 * the bank's the money left and the bank's it came to. An archived ledger's bills and rules answer none.
 */
fun Snapshot.answerTo(draft: Draft): Answer? {
    val others = drafts.filter { it.id != draft.id || draft.id == 0L }
    // What an app's unread notice was recorded as still answers another app's, which could be read.
    val taken = drafts.filter { d -> d.state != DraftState.UNREAD || d.apps.split(',').any(draft::toldBy) }
        .flatMapTo(HashSet()) { d -> d.bills.map { it to d.out } }
    fun free(bill: Bill) = (bill.id to draft.out) !in taken && (bill.type == BillType.TRANSFER || (bill.id to !draft.out) !in taken)
    // As pairs of a rule and a day, to hold against a bill's, which may have no rule.
    val rules: Set<Pair<Long?, Long?>> = others.filter { it.ruleId != null }.mapTo(HashSet()) { it.ruleId to it.ruleDay }
    val free = billsInUse.filter { free(it) && (it.recurringId to it.date.toEpochDay()) !in rules && isMoneyOf(draft, it) }

    val nearest = compareBy<Bill>({ !ShopName.akin(it.note, draft.shop) }, { abs(it.atMillis - draft.atMillis) })
    val typed = free.filter { it.recurringId == null && draft.isTimeOf(it) }
    typed.filter { bill -> moneyIn(bill, draft).any { draft.leaves(it) } }.minWithOrNull(nearest)?.let { return Answer(listOf(it.id)) }
    receipt(draft, typed)?.let { return Answer(it) }

    fun close(bill: Bill) = moneyIn(bill, draft).any { draft.leaves(it) || (draft.untouched && nearly(it.first, it.second, draft.amountCents, draft.currency)) }
    // A weekly $20 for the gym, three days either way, would take every $20 of the week for its own.
    fun daysFor(bill: Bill) = if (bill.type == BillType.TRANSFER || ShopName.akin(bill.note, draft.shop)) RULE_DAYS else 0
    free.filter { it.recurringId != null && abs(it.date.toEpochDay() - draft.date.toEpochDay()) <= daysFor(it) && close(it) }
        .minWithOrNull(nearest)?.let { return Answer(listOf(it.id)) }
    return recurringInUse.firstNotNullOfOrNull { rule ->
        stepsAround(rule, draft.date).firstNotNullOfOrNull { day ->
            val bill = rule.billAt(day.atTime(rule.minuteOfDay / 60, rule.minuteOfDay % 60), baseCurrency, rates, accounts)
            Answer(ruleId = rule.id, ruleDay = day.toEpochDay())
                .takeIf { (rule.id to day.toEpochDay()) !in rules && abs(day.toEpochDay() - draft.date.toEpochDay()) <= daysFor(bill) && isMoneyOf(draft, bill) && close(bill) }
        }
    }
}

/** Whether a draft that waits is in the wallet already. */
fun Snapshot.answersSome(): Boolean = waiting.any { answerTo(it) != null }

/**
 * The drafts that wait whose purchase is in the wallet by now, closed. Of two at one amount, a bill is
 * that of the one it names, or else of the one nearest to it.
 */
fun Snapshot.closings(): List<Draft> {
    var wallet = this
    val closed = mutableListOf<Draft>()
    while (true) {
        val bills = wallet.bills.associateBy { it.id }
        fun named(draft: Draft, answer: Answer) = answer.billIds.any { id -> ShopName.akin(bills[id]?.note.orEmpty(), draft.shop) }
        fun away(draft: Draft, answer: Answer): Long = answer.billIds.mapNotNull(bills::get).minOfOrNull { abs(it.atMillis - draft.atMillis) }
            ?: (abs((answer.ruleDay ?: 0) - draft.date.toEpochDay()) * DAY_MILLIS)
        // Oldest first, where nothing else tells them apart.
        val (draft, answer) = wallet.waiting.reversed().mapNotNull { draft -> wallet.answerTo(draft)?.let { draft to it } }
            .minWithOrNull(compareBy({ (draft, answer) -> !named(draft, answer) }, { (draft, answer) -> away(draft, answer) })) ?: return closed
        val done = draft.answered(answer)
        closed += done
        wallet = wallet.copy(drafts = wallet.drafts.map { if (it.id == done.id) done else it })
    }
}

/**
 * Whether [bill], typed by hand, can be this purchase by its time: the same day, or near enough on the
 * next. Not merely within 24 hours, where yesterday's coffee would hide today's. A transfer may arrive a
 * day later, and names both accounts.
 */
private fun Draft.isTimeOf(bill: Bill): Boolean {
    val away = abs(bill.atMillis - atMillis)
    return bill.date == date || away <= if (bill.type == BillType.TRANSFER) DAY_MILLIS else TYPED_MILLIS
}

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

/**
 * The ledger a new bill goes in (docs/default-ledger.md): [pick], the ledger picked on Home for the
 * moment ([com.xern.xrnwal.ui.AppUi.ledgerPick]), while it is one in use; else, with All ledgers or no
 * pick, as for a bank notice recorded from its notification, the default ledger. Never an archived one
 * (docs/archived.md), but where every ledger is, as two devices archiving one each at once can leave them.
 */
fun Snapshot.newBillLedger(pick: Long?): Long =
    pick?.takeIf { ledgerById[it]?.archived == false } ?: defaultLedger.takeIf { it != ALL_LEDGERS } ?: ledgers.firstOrNull()?.id ?: 0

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
    val fee = if (bill.type == BillType.TRANSFER && out) bill.feeCents else 0
    val left = if (bill.currency == currency) amountCents - bill.amountCents - fee else 0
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
data class Recorded(
    val before: Draft,
    val billId: Long,
    val categoryId: Long?,
    val shopBefore: Shop?,
    val shopAfter: Shop?,
    /** The bill's amount and time, by which it is known again: another phone's may have its number. */
    val cents: Long,
    val atMillis: Long,
    /** The account the card, or the app, was given with this bill. */
    val taught: Long? = null,
)

/**
 * The draft to put back for Undo, or null once something else became of it or of its bill: a notification's
 * Undo can be a day old. What another app told of it meanwhile stays known.
 */
fun Snapshot.takenBack(recorded: Recorded): Draft? {
    val now = drafts.firstOrNull { it.id == recorded.before.id }?.takeIf { it.bills.lastOrNull() == recorded.billId } ?: return null
    val bill = bills.firstOrNull { it.id == recorded.billId }
    if (bill != null && bill.amountCents != recorded.cents && bill.atMillis != recorded.atMillis) return null
    return recorded.before.copy(apps = now.apps, seen = now.seen)
}

/**
 * Whether [draft] is recorded as it arrives: its shop is set to, nothing about it is left to choose, and
 * no other app told of the same money that day. That may be this purchase, late or under another name.
 */
fun Snapshot.recordsItself(draft: Draft): Boolean =
    shopOf(draft)?.byItself == true && draft.state == DraftState.WAITING && draft.accountId != null && hasRate(draft) &&
        (draft.categoryId != null || draft.type == BillType.TRANSFER) &&
        drafts.none { other ->
            other.id != draft.id && other.out == draft.out && draft.apps.split(',').none(other::toldBy) && agree(other.accountId, draft.accountId) &&
                abs(other.atMillis - draft.atMillis) <= DAY_MILLIS && other.told().any { it in draft.told() }
        }

/** How long a notice that was dealt with is known, in days, so that read again it isn't a new bill. */
private const val KNOWN_DAYS = 7

/**
 * Whether [notice] is too old at [now] for a new draft. The listener reads the whole shade again at each
 * update and restart, and a notice still there after its draft was forgotten ([expired]) came back.
 */
fun tooOld(notice: BankNotice, now: Long): Boolean = now - notice.atMillis > KNOWN_DAYS * DAY_MILLIS

/**
 * [drafts] without what has had its time: what was dealt with after a week, what was in already or
 * couldn't be read after 30 days. One that waits stays until the owner says.
 */
fun expired(drafts: List<Draft>, now: Long): List<Draft> = drafts.filter {
    val days = when (it.state) {
        DraftState.WAITING -> return@filter false
        DraftState.MATCHED, DraftState.UNREAD -> 30
        else -> KNOWN_DAYS
    }
    now - it.atMillis > days * DAY_MILLIS
}

/**
 * [draft] waiting again where the bills it became, or was matched to, were in the wallet [before] and
 * aren't in this one: the server's copy was taken, or an older file restored. A bill is known by its
 * amount or time too, since another phone may have given its number to another.
 */
fun Snapshot.reopened(draft: Draft, before: Map<Long, Bill>): Draft {
    val here = bills.associateBy { it.id }
    val left = draft.bills.filter { id ->
        val was = before[id] ?: return@filter true
        here[id].let { it != null && (it.amountCents == was.amountCents || it.atMillis == was.atMillis) }
    }
    if (left.size == draft.bills.size || draft.state == DraftState.TURNED_DOWN) return draft
    val less = draft.copy(billIds = left.joinToString(","))
    if (left.isNotEmpty() || draft.state == DraftState.UNREAD) return less
    return less.copy(state = DraftState.WAITING, amountCents = draft.toldCents, ruleId = null, ruleDay = null)
}

/** This wallet with its drafts [mended]. */
fun Snapshot.mended(): Snapshot = drafts.map(::mended).let { if (it == drafts) this else copy(drafts = it) }

/** [draft] without an account, category or tag that isn't in this wallet: deleted, or gone with a restore. */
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
