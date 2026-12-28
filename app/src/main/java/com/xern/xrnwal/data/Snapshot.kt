package com.xern.xrnwal.data

import com.xern.xrnwal.domain.DateRange
import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.domain.Period
import com.xern.xrnwal.domain.PeriodRules
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.ceil

/** No server rates: every currency at the copy's rate ([Snapshot.dayRates]). */
val NO_DAY_RATES: (String, LocalDate) -> Double? = { _, _ -> null }

/** Every table in memory. Screens derive what they show from this, which keeps the sums testable. */
data class Snapshot(
    val ledgers: List<Ledger> = emptyList(),
    val accounts: List<Account> = emptyList(),
    val categories: List<Category> = emptyList(),
    val tags: List<Tag> = emptyList(),
    val bills: List<Bill> = emptyList(),
    val billTags: List<BillTag> = emptyList(),
    val budgets: List<Budget> = emptyList(),
    val recurring: List<Recurring> = emptyList(),
    val plans: List<SavingsPlan> = emptyList(),
    val deposits: List<SavingsDeposit> = emptyList(),
    val checklists: List<Checklist> = emptyList(),
    val checklistItems: List<ChecklistItem> = emptyList(),
    val reminders: List<Reminder> = emptyList(),
    val rates: List<CurrencyRate> = emptyList(),
    val baseCurrency: String = "AUD",
    val adjustments: List<BalanceAdjustment> = emptyList(),
    val templates: List<BillTemplate> = emptyList(),
    val shops: List<Shop> = emptyList(),
    /** Every [Draft], dealt with or not. [waiting] has those to confirm. */
    val drafts: List<Draft> = emptyList(),
    /**
     * The people ([AccountKind.PERSON] accounts; docs/next.md part 3). [accounts] has only your own, so
     * no list, picker or figure that reads it shows them or counts them; see [ownAccounts].
     */
    val people: List<Account> = emptyList(),
    /** How bills are split over categories and shared with [people]: see [allocations]. */
    val billParts: List<BillPart> = emptyList(),
    val billShares: List<BillShare> = emptyList(),
    // The other tables of copy version 4 (docs/next.md, "New data").
    val holdings: List<Holding> = emptyList(),
    val lots: List<Lot> = emptyList(),
    val valuations: List<Valuation> = emptyList(),
    val prices: List<Price> = emptyList(),
    val subscriptions: List<Subscription> = emptyList(),
    val taxKinds: List<TaxKind> = emptyList(),
    val views: List<SavedView> = emptyList(),
    // The server's rate of a currency on a day, for one that follows it (Rates.dayRates), or null: what
    // each holding's figure is valued at (rateOn). Not part of the copy.
    val dayRates: (String, LocalDate) -> Double? = NO_DAY_RATES,
) {
    val categoryById = categories.associateBy { it.id }
    val accountById = accounts.associateBy { it.id }
    val personById = people.associateBy { it.id }

    /**
     * Each bill's parts and shares, and who is a person (docs/next.md part 3): every figure that sums
     * bills by type or by category counts through these, so only your own part counts.
     */
    val allocations: Allocations by lazy { Allocations(billParts, billShares, people.mapTo(HashSet()) { it.id }) }
    private val partsByBill by lazy { billParts.groupBy { it.billId } }
    private val sharesByBill by lazy { billShares.groupBy { it.billId } }

    /** Bill [billId]'s parts, largest first (then in category order), or none for a bill of one category. */
    /** What of [bill] is in [categories], in its currency, when it is split and only some of it is; null for a bill that is all of one piece there. */
    fun partIn(bill: Bill, categories: Set<Long>): Long? {
        val parts = partsOf(bill.id)
        val inside = parts.filter { it.categoryId in categories }
        return if (parts.size < 2 || inside.isEmpty() || inside.size == parts.size) null else inside.sumOf { it.amountCents }
    }

    /** What a list names [bill] by: its category, "Food + Daily nes." for two parts, "Food + 2" for three. */
    fun billTitle(bill: Bill): String {
        val parts = partsOf(bill.id)
        return when (parts.size) {
            0, 1 -> categoryLabel(bill.categoryId)
            2 -> "${categoryLabel(parts[0].categoryId)} + ${categoryLabel(parts[1].categoryId)}"
            else -> "${categoryLabel(parts[0].categoryId)} + ${parts.size - 1}"
        }
    }

    /** What [bills] come to, your own part of each; with [categories], only the parts in them, as Reports ranks a category. */
    fun totals(bills: List<Bill>, categories: Set<Long>): Totals {
        if (categories.isEmpty()) return bills.totals(allocations)
        fun sum(type: Int) = bills.filter { it.type == type }.sumOf { bill -> allocations.byCategory(bill).sumOf { (id, c) -> if (id in categories) c else 0L } }
        return Totals(sum(BillType.EXPENSE), sum(BillType.INCOME))
    }

    fun partsOf(billId: Long): List<BillPart> = partsByBill[billId].orEmpty().sortedWith(compareByDescending<BillPart> { it.amountCents }.thenBy { it.categoryId })

    /** What each person owes you for bill [billId], in the bill's currency. */
    fun sharesOf(billId: Long): List<BillShare> = sharesByBill[billId].orEmpty()

    /** One of your accounts, or else a person: whoever a bill names as paying or receiving. */
    fun accountOrPerson(id: Long?): Account? = if (id == null) null else accountById[id] ?: personById[id]
    val ledgerById = ledgers.associateBy { it.id }
    val tagById = tags.associateBy { it.id }
    /** The drafts under To confirm, newest first. They count in no total. */
    val waiting: List<Draft> = drafts.filter { it.state == DraftState.WAITING }.sortedWith(compareByDescending<Draft> { it.atMillis }.thenByDescending { it.id })
    private val rateByCode = rates.associate { it.code to it.rate }
    private val tagsByBill = billTags.groupBy({ it.billId }, { it.tagId })

    fun rate(code: String): Double = if (code == baseCurrency) 1.0 else rateByCode[code] ?: 1.0
    fun tagsOf(billId: Long): List<Tag> = tagsByBill[billId].orEmpty().mapNotNull { tagById[it] }
    fun tagIdsOf(billId: Long): List<Long> = tagsByBill[billId].orEmpty()

    /**
     * An account's name on a bill or a recurring item: a person's name for a bill a person paid, "Deleted" for
     * one that is gone ([Recurring.accountGone]), null for none.
     */
    fun accountName(id: Long?): String? = if (id == null) null else accountOrPerson(id)?.name?.trim() ?: DELETED_ACCOUNT

    fun categoryLabel(id: Long?): String {
        val category = categoryById[id] ?: return "Uncategorised"
        return category.name
    }

    fun topCategory(id: Long?): Category? {
        val category = categoryById[id] ?: return null
        return category.parentId?.let { categoryById[it] } ?: category
    }

    /**
     * Whether a bill, a part of a split bill or a recurring item uses [category] or one of its
     * subcategories. Deleting it takes the subcategories too, and anything left using one would be
     * Uncategorised for good.
     */
    fun categoryInUse(category: Category): Boolean {
        val ids = categories.filter { it.parentId == category.id }.mapTo(hashSetOf(category.id)) { it.id }
        return bills.any { it.categoryId in ids } || recurring.any { it.categoryId in ids } || billParts.any { it.categoryId in ids }
    }

    /**
     * Whether ledger [id] may be deleted: any but the last, and any but the last in use. With none left, a bill saved went into
     * ledger 0, counted under All ledgers but shown in none, the widgets stopped redrawing, and the next
     * start took the wallet for a new one and added a second Cash account and every category again.
     * With only archived ones left, a new bill would have no ledger in use to start in.
     */
    fun canDeleteLedger(id: Long): Boolean {
        val ledger = ledgerById[id] ?: return false
        return ledgers.size > 1 && (ledger.archived || ledgersInUse.size > 1)
    }

    // Archived ledgers (docs/archived.md): kept for the record, their bills and recurring rules count
    // nowhere outside their own page. Balances still count every bill: it is money that moved.

    /** The ids of the archived ledgers. */
    val archivedLedgers: Set<Long> = ledgers.filter { it.archived }.mapTo(HashSet()) { it.id }

    /** The ledgers in use, in their order: Home's switcher, All ledgers and every picker. */
    val ledgersInUse: List<Ledger> = if (archivedLedgers.isEmpty()) ledgers else ledgers.inUse()

    /** The archived ledgers, in their order: last, under Archived, where they are listed at all. */
    val ledgersArchived: List<Ledger> get() = ledgers.filter { it.archived }

    fun isArchived(ledgerId: Long): Boolean = ledgerId in archivedLedgers

    /**
     * Every bill but those of archived ledgers: what everything outside a ledger's own page counts. A
     * bill of a ledger deleted by an older build is still counted, as All ledgers always counted it.
     */
    val billsInUse: List<Bill> by lazy { if (archivedLedgers.isEmpty()) bills else bills.filter { it.ledgerId !in archivedLedgers } }

    /** Every recurring rule but those of archived ledgers, as [billsInUse]. */
    val recurringInUse: List<Recurring> by lazy { if (archivedLedgers.isEmpty()) recurring else recurring.filter { it.ledgerId !in archivedLedgers } }

    /** Whether ledger [id] may be archived: one in use, but not the last, which new bills start in. */
    fun canArchiveLedger(id: Long): Boolean = ledgerById[id]?.archived == false && ledgersInUse.size > 1

    /**
     * The default ledger (docs/default-ledger.md): the first in use by sort, then id, as My Ledgers lists
     * them. Home, Reports and Search open on it, and a bill recorded with no page open starts in it.
     * [ALL_LEDGERS] while no ledger is in use.
     */
    val defaultLedger: Long by lazy { ledgersInUse.minWithOrNull(compareBy<Ledger>({ it.sort }, { it.id }))?.id ?: ALL_LEDGERS }

    /** The ledger chips Reports and Search open with: the [defaultLedger], or none while no ledger is in use. */
    val openingLedgers: Set<Long> get() = if (defaultLedger == ALL_LEDGERS) emptySet() else setOf(defaultLedger)

    /**
     * The ledger Home shows for [pick], the one picked on its switcher for the moment
     * ([com.xern.xrnwal.ui.AppUi.ledgerPick]): with none, the [defaultLedger]; All ledgers or a ledger
     * in use, as picked; one since archived or deleted, the [defaultLedger].
     */
    fun homeLedgerFor(pick: Long?): Long = when {
        pick == ALL_LEDGERS -> ALL_LEDGERS
        pick != null && ledgerById[pick]?.archived == false -> pick
        else -> defaultLedger
    }

    /** [ledgerId]'s bills, or with [ALL_LEDGERS] those of every ledger in use ([billsInUse]). */
    fun inLedger(ledgerId: Long): List<Bill> =
        if (ledgerId == ALL_LEDGERS) billsInUse else bills.filter { it.ledgerId == ledgerId }

    private fun inAccountCurrency(bill: Bill, account: Account, cents: Long): Long =
        if (bill.currency == account.currency) cents
        else Money.convert(Money.convert(cents, bill.rate), 1.0 / rate(account.currency))

    /** The account whose currency [Bill.toAmountCents] is in: a transfer's receiving one, else the bill's own. */
    private fun fixedAccountId(bill: Bill): Long? = if (bill.type == BillType.TRANSFER) bill.toAccountId else bill.accountId

    /** What [bill] puts into or takes from its account, in the account's currency: as fixed, or worked out today. */
    private fun landed(bill: Bill, account: Account): Long =
        if (bill.currency == account.currency) bill.amountCents
        else bill.toAmountCents ?: inAccountCurrency(bill, account, bill.amountCents)

    /**
     * The amount [bill] puts into or takes from an account in another currency, fixed as it is saved, so
     * that account's balance doesn't move when rates are refreshed: the receiving account of a transfer,
     * or the account of an expense or income. Null within one currency. [before] is the bill as stored,
     * when one is edited: on the same account in the same currency it keeps the rate it was recorded at,
     * its amount scaled to a new one.
     */
    fun fixedAmount(bill: Bill, before: Bill? = null): Long? {
        val account = accountOrPerson(fixedAccountId(bill)) ?: return null
        if (account.currency == bill.currency) return null
        val kept = before?.toAmountCents
        if (kept != null && before.type == bill.type && before.currency == bill.currency &&
            fixedAccountId(before) == account.id && before.amountCents > 0
        ) {
            return BigDecimal.valueOf(kept).multiply(BigDecimal.valueOf(bill.amountCents))
                .divide(BigDecimal.valueOf(before.amountCents), 0, RoundingMode.HALF_UP).toLong()
        }
        return inAccountCurrency(bill, account, bill.amountCents)
    }

    /**
     * [bill] added again at [nowMillis], as a new bill: at today's rate, and with what it puts into an
     * account in another currency fixed at today's rates, as one entered now would be. A currency with
     * no rate here any more keeps the rate the bill had, rather than counting one to one with the base.
     * A bill of an archived ledger goes again into [newLedger], as a new bill never starts in one.
     */
    fun againToday(bill: Bill, nowMillis: Long, newLedger: Long = defaultLedger.takeIf { it != ALL_LEDGERS } ?: bill.ledgerId): Bill {
        val rate = if (bill.currency == baseCurrency) 1.0 else rateByCode[bill.currency] ?: bill.rate
        val copy = bill.copy(
            id = 0, atMillis = nowMillis, offsetSeconds = localOffset(nowMillis), recurringId = null, rate = rate, toAmountCents = null,
            ledgerId = if (isArchived(bill.ledgerId)) newLedger else bill.ledgerId,
        )
        return copy.copy(toAmountCents = fixedAmount(copy))
    }

    /**
     * [bill], a transfer, with its two accounts swapped. A transfer is typed in its paying account's
     * currency and only what reaches the receiving account is fixed, so a paying side in another
     * currency is worked out at today's rate. Swapping just the accounts left the bill in the old
     * paying account's currency, and the new paying account was the one that floated. So when the bill
     * is in its paying account's currency, or has no paying account yet, and the receiving account has
     * another, the currency moves with the accounts: the amount becomes what the receiving account got
     * (as fixed, or at today's rates), what was paid becomes the fixed amount, and the fee and the
     * bill's value in the base currency go across at that same exchange. Swapped back, it is the bill
     * it was. Any other transfer has just its accounts swapped.
     */
    fun swapped(bill: Bill): Bill {
        val from = accountOrPerson(bill.accountId)
        val to = accountOrPerson(bill.toAccountId)
        if (to == null || to.currency == bill.currency || (from != null && from.currency != bill.currency)) {
            val plain = bill.copy(accountId = bill.toAccountId, toAccountId = bill.accountId, toAmountCents = null)
            return plain.copy(toAmountCents = fixedAmount(plain))
        }
        fun units(cents: Long) = if (Money.wholeUnits(to.currency)) Money.roundedToUnits(cents) else cents
        val paid = bill.amountCents.coerceAtLeast(0)
        val amount = units(if (paid > 0) landed(bill, to) else 0)
        fun across(cents: Long): Long = units(
            if (paid > 0) {
                BigDecimal.valueOf(cents).multiply(BigDecimal.valueOf(amount))
                    .divide(BigDecimal.valueOf(paid), 0, RoundingMode.HALF_UP).toLong()
            } else {
                inAccountCurrency(bill, to, cents)
            },
        )
        return bill.copy(
            accountId = to.id,
            toAccountId = from?.id,
            currency = to.currency,
            amountCents = amount,
            feeCents = across(bill.feeCents),
            rate = when {
                to.currency == baseCurrency -> 1.0
                amount > 0 -> bill.rate * paid / amount
                else -> rate(to.currency)
            },
            toAmountCents = if (from != null && paid > 0) paid else null,
        )
    }

    /**
     * The bills whose fixed amount is in [account]'s currency, re-expressed for its change to [currency]
     * at today's rates, as the rest of its balance is. A bill in [currency] itself needs none.
     */
    fun fixedAmountsIn(account: Account, currency: String): List<Bill> {
        if (currency == account.currency) return emptyList()
        return bills.filter { it.toAmountCents != null && fixedAccountId(it) == account.id }.map { bill ->
            val kept = bill.toAmountCents ?: 0
            bill.copy(toAmountCents = if (bill.currency == currency) null else Money.convert(kept, rate(account.currency) / rate(currency)))
        }
    }

    /**
     * [account] moved to [currency] with a balance there of [wanted], and the rows that change with it:
     * the bills of [fixedAmountsIn], and every correction of the account, converted at today's rates as
     * those are. Without a correction, the opening balance is set so the balance reads [wanted]. With
     * one, the latest correction holds the balance and the opening one counts for nothing, so a new
     * correction at [atMillis], with id 0, makes it read [wanted] where the converted figure doesn't.
     */
    fun changeCurrency(account: Account, currency: String, wanted: Long, atMillis: Long): CurrencyChange {
        val refixed = fixedAmountsIn(account, currency).associateBy { it.id }
        val moved = copy(bills = bills.map { refixed[it.id] ?: it })
        val corrections = adjustmentsOf(account.id)
        if (corrections.isEmpty()) {
            val movement = moved.balance(account.copy(currency = currency)) - account.openingCents
            return CurrencyChange(account.copy(currency = currency, openingCents = wanted - movement), refixed.values.toList(), emptyList())
        }
        val factor = rate(account.currency) / rate(currency)
        val converted = corrections.map {
            it.copy(beforeCents = Money.convert(it.beforeCents, factor), afterCents = Money.convert(it.afterCents, factor))
        }.reversed()
        val changed = account.copy(currency = currency, openingCents = Money.convert(account.openingCents, factor))
        val after = moved.copy(
            accounts = accounts.map { if (it.id == account.id) changed else it },
            adjustments = adjustments.filter { it.accountId != account.id } + converted,
        )
        val more = if (after.balance(changed) == wanted) emptyList() else listOf(after.correction(changed, wanted, atMillis))
        return CurrencyChange(changed, refixed.values.toList(), converted + more)
    }

    /** Change a single bill makes to an account, in the account's own currency. */
    fun effectOn(bill: Bill, account: Account): Long {
        var total = 0L
        when (bill.type) {
            BillType.EXPENSE -> if (bill.accountId == account.id) total -= landed(bill, account)
            BillType.INCOME -> if (bill.accountId == account.id) total += landed(bill, account)
            BillType.TRANSFER -> {
                if (bill.accountId == account.id) {
                    total -= inAccountCurrency(bill, account, bill.amountCents + bill.feeCents)
                }
                if (bill.toAccountId == account.id) total += landed(bill, account)
            }
        }
        return total
    }

    /**
     * [bill] as [account]'s page shows it: what it moved in (positive) or out (negative), in the
     * account's own currency, the fee counted on the paying side, and that fee in the same currency (0
     * on the receiving side). A transfer's amount alone, unsigned and in the bill's currency, read the
     * same on both its accounts' pages.
     */
    fun sideOf(bill: Bill, account: Account): AccountSide = AccountSide(
        effectOn(bill, account),
        if (bill.type == BillType.TRANSFER && bill.accountId == account.id && bill.feeCents != 0L) {
            inAccountCurrency(bill, account, bill.feeCents)
        } else {
            0
        },
    )

    /**
     * What savings plans have paid into [account], their receive account, in its own currency. With
     * [afterMillis], only what was paid in after then.
     */
    fun depositsInto(account: Account, afterMillis: Long? = null): Long = plans.filter { it.accountId == account.id }.sumOf { plan ->
        val cents = deposits.filter { it.planId == plan.id && (afterMillis == null || it.atMillis > afterMillis) }.sumOf { it.amountCents }
        inAccount(cents, plan, account)
    }

    /**
     * What savings plan deposits have taken out of [account], the one each came out of, in its own
     * currency. With [afterMillis], only what was taken after then. A deposit made before deposits came
     * out of an account took nothing out.
     */
    fun depositsOutOf(account: Account, afterMillis: Long? = null): Long = plans.sumOf { plan ->
        val cents = deposits.filter {
            it.planId == plan.id && it.fromAccountId == account.id && (afterMillis == null || it.atMillis > afterMillis)
        }.sumOf { it.amountCents }
        inAccount(cents, plan, account)
    }

    private fun inAccount(cents: Long, plan: SavingsPlan, account: Account): Long =
        if (cents == 0L || plan.currency == account.currency) cents
        else Money.convert(Money.convert(cents, rate(plan.currency)), 1.0 / rate(account.currency))

    /** The corrections of [accountId]'s balance, newest first. */
    fun adjustmentsOf(accountId: Long): List<BalanceAdjustment> =
        adjustments.filter { it.accountId == accountId }.sortedWith(compareByDescending<BalanceAdjustment> { it.atMillis }.thenByDescending { it.id })

    /**
     * The opening balance and every bill and deposit, in or out, or, once the balance has been
     * corrected, the latest correction and only what came after it: bills dated before a correction,
     * edited or added later, no longer move the balance, as the reference warns. A bill at the very
     * moment of the correction was already in it.
     */
    fun balance(account: Account): Long {
        val latest = adjustmentsOf(account.id).firstOrNull()
            ?: return account.openingCents + historyOf(account.id).sumOf { effectOn(it, account) } + sharedTo(account) +
                depositsInto(account) - depositsOutOf(account)
        return latest.afterCents + historyOf(account.id).filter { it.atMillis > latest.atMillis }.sumOf { effectOn(it, account) } +
            sharedTo(account, latest.atMillis) + depositsInto(account, latest.atMillis) - depositsOutOf(account, latest.atMillis)
    }

    /**
     * What [person] owes you for bills you paid: their shares, each in [person]'s currency. With
     * [afterMillis], only those of bills dated after then. A share counts only on an expense paid from
     * one of your own accounts (docs/cases/allocation.json), and only a person has any; for one of your
     * own accounts this is 0. As xrnhub's wallet.py shared_to().
     */
    fun sharedTo(person: Account, afterMillis: Long? = null): Long {
        if (person.kind != AccountKind.PERSON || billShares.isEmpty()) return 0
        var total = 0L
        for (bill in sharedBills) {
            if (afterMillis != null && bill.atMillis <= afterMillis) continue
            for (share in sharesOf(bill.id)) if (share.accountId == person.id) total += inAccountCurrency(bill, person, share.amountCents)
        }
        return total
    }

    /** The bills with shares that count: expenses paid from one of your own accounts. */
    private val sharedBills: List<Bill> by lazy {
        val ids = billShares.mapTo(HashSet()) { it.billId }
        bills.filter { it.id in ids && it.type == BillType.EXPENSE && !allocations.isPerson(it.accountId) }
    }

    /** [person]'s share of [bill], in [person]'s currency, when it counts; else 0. */
    fun shareOf(bill: Bill, person: Account): Long {
        if (bill.type != BillType.EXPENSE || allocations.isPerson(bill.accountId)) return 0
        val cents = sharesOf(bill.id).firstOrNull { it.accountId == person.id }?.amountCents ?: return 0
        return inAccountCurrency(bill, person, cents)
    }

    /**
     * What [bill] did to [person]'s balance, in [person]'s currency: a bill they paid takes it down, a
     * transfer with them moves it, and their share of a bill you paid puts it up.
     */
    fun personEffect(bill: Bill, person: Account): Long = effectOn(bill, person) + shareOf(bill, person)

    /**
     * Everything between you and [person], newest first: bills they paid, transfers with them, and
     * bills you paid that they share.
     */
    fun betweenYouAnd(person: Account): List<Bill> = bills.filter {
        it.accountId == person.id || it.toAccountId == person.id || shareOf(it, person) != 0L
    }.sortedWith(compareByDescending<Bill> { it.atMillis }.thenByDescending { it.id })

    /**
     * The transfer that settles up with [person]: what they owe you comes from them into [account];
     * what you owe them goes from [account] to them. Null when you are square. In [person]'s currency.
     */
    fun settleUp(person: Account, account: Account?, ledgerId: Long, atMillis: Long): Bill? {
        val owed = balance(person)
        if (owed == 0L) return null
        val bill = Bill(
            ledgerId = ledgerId,
            type = BillType.TRANSFER,
            accountId = if (owed > 0) person.id else account?.id,
            toAccountId = if (owed > 0) account?.id else person.id,
            amountCents = kotlin.math.abs(owed),
            currency = person.currency,
            rate = rate(person.currency),
            atMillis = atMillis,
        )
        return bill
    }

    /**
     * The correction that makes [account]'s balance read [wanted] from [atMillis] on. The balance counts
     * bills dated after then too, such as next week's rent, so the correction records the balance at its
     * own moment: [wanted] less what those later bills and deposits do. Before is measured the same way,
     * so the difference is the change typed, and the balance shown right after is [wanted].
     */
    fun correction(account: Account, wanted: Long, atMillis: Long): BalanceAdjustment {
        val later = bills.filter { it.atMillis > atMillis }.sumOf { effectOn(it, account) } +
            depositsInto(account, atMillis) - depositsOutOf(account, atMillis)
        return BalanceAdjustment(accountId = account.id, atMillis = atMillis, beforeCents = balance(account) - later, afterCents = wanted - later)
    }

    fun balanceInBase(account: Account): Long = Money.convert(balance(account), rate(account.currency))

    /**
     * Your accounts and the people, those included in the total and not archived: what someone owes
     * you is an asset, what you owe them a debt (docs/next.md part 3), as xrnhub's net_worth() counts.
     */
    fun netAssets(): AssetSummary {
        var assets = 0L
        var debts = 0L
        (accounts + people).filter { it.includeInTotal && !it.archived }.forEach {
            val value = balanceInBase(it)
            if (it.kind == AccountKind.CREDIT || value < 0) debts += value else assets += value
        }
        return AssetSummary(assets, debts)
    }

    /** The bills with [accountId] on either side, in [bills]' order: the only ones that move its balance. */
    fun historyOf(accountId: Long): List<Bill> = billsByAccount[accountId].orEmpty()

    /** Sorted out once: a balance is asked of every account, and by net worth's chart for every month. */
    private val billsByAccount: Map<Long, List<Bill>> by lazy {
        val out = HashMap<Long, ArrayList<Bill>>()
        for (bill in bills) {
            bill.accountId?.let { out.getOrPut(it) { ArrayList() } += bill }
            bill.toAccountId?.takeIf { it != bill.accountId }?.let { out.getOrPut(it) { ArrayList() } += bill }
        }
        out
    }
}

/**
 * The accounts that are yours: all but the people ([AccountKind.PERSON]). What the database holds
 * goes through this into [Snapshot.accounts], the one place people are kept out of every account
 * list, picker and figure, until a page shows them on purpose from [Snapshot.people].
 */
fun List<Account>.ownAccounts(): List<Account> = filter { it.kind != AccountKind.PERSON }

/** The people among [this]: see [ownAccounts]. */
fun List<Account>.personAccounts(): List<Account> = filter { it.kind == AccountKind.PERSON }

/** What [Snapshot.accountName] calls an account that was deleted. */
const val DELETED_ACCOUNT = "Deleted"

/** See [Snapshot.sideOf]. */
data class AccountSide(val cents: Long, val feeCents: Long)

/** The rows [Snapshot.changeCurrency] rewrites. */
data class CurrencyChange(val account: Account, val bills: List<Bill>, val adjustments: List<BalanceAdjustment>)

data class AssetSummary(val assets: Long, val debts: Long) {
    val net: Long get() = assets + debts
}

data class Totals(val expense: Long, val income: Long) {
    val balance: Long get() = income - expense
}

/**
 * Expenses and income in the base currency, each bill counting only your own part ([by]): a bill
 * shared with people counts less what they owe you (docs/next.md part 3).
 */
fun Iterable<Bill>.totals(by: Allocations): Totals {
    var expense = 0L
    var income = 0L
    forEach {
        when (it.type) {
            BillType.EXPENSE -> expense += by.ownBase(it)
            BillType.INCOME -> income += by.ownBase(it)
        }
    }
    return Totals(expense, income)
}

fun List<Bill>.inRange(range: DateRange): List<Bill> = filter { it.date in range }

/** The bills Home, Reports, Calendar and the widgets count: those after [today] only when Include future bills is on. */
fun List<Bill>.counted(includeFuture: Boolean, today: LocalDate): List<Bill> =
    if (includeFuture) this else filter { it.date <= today }

/**
 * A month against its budget. [budgetCents] is what the month may spend: the budget set, plus with
 * rollover on what the months before left of theirs ([carriedCents], less when they overspent).
 */
data class BudgetStatus(
    val budgetCents: Long,
    val spentCents: Long,
    val dailyAverageCents: Long,
    val carriedCents: Long = 0,
) {
    /** The budget as set, without what was carried in. */
    val setCents: Long get() = budgetCents - carriedCents
    val remainingCents: Long get() = budgetCents - spentCents
    val remainingPercent: Int
        get() = if (budgetCents <= 0) 0
        else (remainingCents.coerceAtLeast(0) * 100 / budgetCents).toInt()
}

object Stats {
    /**
     * Spending against a monthly budget. Budgets span the ledgers in use: an archived one's bills don't
     * count, even those in the budget (docs/archived.md). Bills marked as outside the budget
     * do not count, and future bills count only when [includeFuture] is on.
     */
    fun budget(
        snapshot: Snapshot,
        month: YearMonth,
        rules: PeriodRules,
        today: LocalDate,
        budgetCents: Long,
        includeFuture: Boolean,
        categoryId: Long? = null,
    ): BudgetStatus {
        val range = rules.monthRange(month)
        val by = snapshot.allocations
        // Your own part only; a category's budget counts the parts in it or its subcategories.
        fun counts(id: Long?) = id == categoryId || snapshot.categoryById[id]?.parentId == categoryId
        val spent = snapshot.billsInUse.asSequence()
            .filter { it.type == BillType.EXPENSE && it.inBudget && it.date in range }
            .filter { includeFuture || it.date <= today }
            .sumOf { bill ->
                if (categoryId == null) by.ownBase(bill) else by.byCategory(bill).sumOf { (id, cents) -> if (counts(id)) cents else 0L }
            }
        val daysLeft = if (today in range) ChronoUnit.DAYS.between(today, range.endInclusive) + 1 else 0
        val remaining = (budgetCents - spent).coerceAtLeast(0)
        return BudgetStatus(budgetCents, spent, if (daysLeft > 0) remaining / daysLeft else 0)
    }

    /**
     * The monthly budget for [month] as Home's card, the Budget page, Reports and the widgets count it,
     * or null with Budget off or no monthly budget set. With rollover on ([Settings.rolloverMonth]),
     * what [carried] brings in is added: the month may spend that much more, or less after an overspend.
     */
    fun overall(snapshot: Snapshot, settings: Settings, month: YearMonth, today: LocalDate): BudgetStatus? {
        val set = snapshot.budgets.firstOrNull { it.categoryId == null }?.amountCents ?: 0
        if (!settings.budgetEnabled || set <= 0) return null
        val rules = settings.periodRules
        val carry = carried(snapshot, month, rules, today, set, settings.includeFuture, settings.rolloverMonth)
        return budget(snapshot, month, rules, today, set + carry, settings.includeFuture).copy(carriedCents = carry)
    }

    /**
     * Rollover: what the accounting months from [from] up to, but not including, [month] left of a
     * [budgetCents] budget each, less what they spent over it. Spending is counted as [budget] counts
     * it (every ledger in use, only bills in the budget, future ones only with [includeFuture]), so a month
     * still running carries what it has left so far. Nothing is carried into [from] itself or a month
     * before it, or with no [from] (rollover off). The budget is today's for every month, as budgets
     * keep no history.
     */
    fun carried(
        snapshot: Snapshot,
        month: YearMonth,
        rules: PeriodRules,
        today: LocalDate,
        budgetCents: Long,
        includeFuture: Boolean,
        from: YearMonth?,
    ): Long {
        if (from == null || month <= from) return 0
        val range = DateRange(rules.monthRange(from).start, rules.monthRange(month.minusMonths(1)).endInclusive)
        val spent = snapshot.billsInUse.asSequence()
            .filter { it.type == BillType.EXPENSE && it.inBudget && it.date in range }
            .filter { includeFuture || it.date <= today }
            .sumOf { snapshot.allocations.ownBase(it) }
        return budgetCents * ChronoUnit.MONTHS.between(from, month) - spent
    }

    /** Income minus expenses, your own part of each, for everything up to the period's end. */
    fun carriedBalance(bills: List<Bill>, end: LocalDate, by: Allocations): Long =
        bills.filter { it.date <= end }.totals(by).balance

    /**
     * Units an average divides by. The current period counts only what has elapsed: of a year, the
     * accounting months begun by [today].
     */
    fun averageUnits(period: Period, range: DateRange, today: LocalDate, rules: PeriodRules = PeriodRules()): Long {
        if (period is Period.Year) {
            return if (today in range) ChronoUnit.MONTHS.between(YearMonth.of(period.year, 1), rules.monthOf(today)) + 1 else 12
        }
        // A financial year counts its calendar months begun by today, as a year does its accounting ones.
        if (period is Period.FinancialYear) {
            return if (today in range) ChronoUnit.MONTHS.between(rules.fyMonths(period.year).first(), YearMonth.from(today)) + 1 else 12
        }
        val end = if (today in range) today else range.endInclusive
        return ChronoUnit.DAYS.between(range.start, end) + 1
    }

    fun average(totalCents: Long, units: Long): Long =
        if (units <= 0) 0 else Math.round(totalCents.toDouble() / units)

    /** One step of a trend: its label under the chart, its total, and the day it starts on. */
    data class Point(val label: String, val cents: Long, val date: LocalDate)

    /**
     * Monthly points for a year, one per accounting month as [rules] place them; daily points otherwise.
     * Income or expenses only, your own part of each ([by]).
     */
    fun trend(bills: List<Bill>, period: Period, range: DateRange, type: Int, rules: PeriodRules = PeriodRules(), by: Allocations): List<Point> {
        val matching = bills.filter { it.type == type && it.date in range }
        if (period is Period.Year) {
            val byMonth = matching.groupBy { rules.monthOf(it.date).monthValue }
            return (1..12).map { month ->
                Point(
                    java.time.Month.of(month).getDisplayName(TextStyle.SHORT, Locale.ENGLISH),
                    byMonth[month].orEmpty().sumOf { by.ownBase(it) },
                    rules.monthRange(YearMonth.of(period.year, month)).start,
                )
            }
        }
        // A financial year: its twelve calendar months from the first, which cover it exactly.
        if (period is Period.FinancialYear) {
            val byMonth = matching.groupBy { YearMonth.from(it.date) }
            return rules.fyMonths(period.year).map { month ->
                Point(month.month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH), byMonth[month].orEmpty().sumOf { by.ownBase(it) }, month.atDay(1))
            }
        }
        val byDay = matching.groupBy { it.date }
        return generateSequence(range.start) { it.plusDays(1) }
            .takeWhile { it <= range.endInclusive }
            .map { Point(it.dayOfMonth.toString(), byDay[it].orEmpty().sumOf { bill -> by.ownBase(bill) }, it) }
            .toList()
    }

    /**
     * Which points of a chart squeezed to fit its width get a label, when only [room] labels fit
     * side by side. Days are labelled on dates that read as a pattern (the 1st, 4th, 7th...; or the
     * 1st, 8th, 15th, 22nd; ...; at most every month's first), and a year's months every so many.
     * Two labels never come closer than the spacing needed for [room] of them.
     */
    fun fitLabels(dates: List<LocalDate>, monthly: Boolean, room: Int): List<Int> {
        val count = dates.size
        if (count == 0) return emptyList()
        val gap = ceil(count / room.coerceAtLeast(1).toDouble()).toInt()
        if (gap <= 1) return dates.indices.toList()
        if (monthly) return dates.indices.filter { it % gap == 0 }
        val marks: Set<Int>? = when {
            gap <= 2 -> (1..29 step 2).toSet()
            gap <= 3 -> (1..28 step 3).toSet()
            gap <= 7 -> setOf(1, 8, 15, 22)
            gap <= 10 -> setOf(1, 11, 21)
            gap <= 15 -> setOf(1, 16)
            else -> null
        }
        val everyMonths = ceil(gap / 30.0).toInt()
        val picked = mutableListOf<Int>()
        dates.forEachIndexed { index, date ->
            val wanted = if (marks != null) date.dayOfMonth in marks
            else date.dayOfMonth == 1 && (date.monthValue - 1) % everyMonths == 0
            if (wanted && (picked.isEmpty() || index - picked.last() >= gap)) picked += index
        }
        return picked
    }

    data class Rank(val category: Category?, val cents: Long, val share: Double, val count: Int)

    /**
     * Spending by category, largest first. [topLevel] folds subcategories into their parent. Your own
     * part of each bill counts, each part of a split bill under its own category; a row's count is the
     * bills with any of their own part in it.
     */
    fun ranking(snapshot: Snapshot, bills: List<Bill>, type: Int, topLevel: Boolean): List<Rank> {
        val by = snapshot.allocations
        val matching = bills.filter { it.type == type }
        val total = matching.sumOf { by.ownBase(it) }
        // In the order each key is first met, as groupBy kept it, so equal sums keep their order.
        val cents = LinkedHashMap<Long?, Long>()
        val counts = HashMap<Long?, Int>()
        for (bill in matching) {
            val parts = by.byKey(bill) { id -> (if (topLevel) snapshot.topCategory(id) else snapshot.categoryById[id])?.id }
            for ((key, value) in parts) {
                if (value == 0L) continue
                cents[key] = (cents[key] ?: 0) + value
                counts[key] = (counts[key] ?: 0) + 1
            }
        }
        return cents.map { (id, sum) ->
            Rank(snapshot.categoryById[id], sum, if (total == 0L) 0.0 else sum * 100.0 / total, counts[id] ?: 0)
        }.sortedByDescending { it.cents }
    }

    /** The largest bills of [type] by your own part of each ([by]). */
    fun top(bills: List<Bill>, type: Int, limit: Int = 10, by: Allocations): List<Bill> =
        bills.filter { it.type == type }.sortedByDescending { by.ownBase(it) }.take(limit)
}
