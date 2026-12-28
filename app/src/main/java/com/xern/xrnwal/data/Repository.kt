package com.xern.xrnwal.data

import android.content.Context
import androidx.room.withTransaction
import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.domain.NoticeReader
import com.xern.xrnwal.domain.NoticeReading
import com.xern.xrnwal.domain.ShopName
import com.xern.xrnwal.work.DraftNotes
import com.xern.xrnwal.work.Reminders
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.Base64

/**
 * Written into every backup and server copy. Raise it when an older app couldn't read the newer shape,
 * or would drop part of it and send the copy back without. 3: the day a reminder counts from, and the
 * offset from UTC each bill and correction was entered at. 4: the tables, columns and settings of
 * docs/next.md's "New data", all at once: split bills and people, holdings, subscriptions, tax labels,
 * saved views, the financial year and automatic rates. 5: archived ledgers ([Ledger.archived],
 * docs/archived.md), which an app of version 4 would put back as in use with a whole copy. The first
 * change this app sends says so ([ChangeSync], `copyVersion`), and the server raises the copy to it.
 */
const val BACKUP_VERSION = 5

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class Backup(
    val version: Int = BACKUP_VERSION,
    val settings: String,
    val ledgers: List<Ledger>,
    val accounts: List<Account>,
    val categories: List<Category>,
    val tags: List<Tag>,
    val bills: List<Bill>,
    val billTags: List<BillTag>,
    val budgets: List<Budget>,
    val recurring: List<Recurring>,
    val plans: List<SavingsPlan>,
    val deposits: List<SavingsDeposit>,
    val checklists: List<Checklist>,
    val checklistItems: List<ChecklistItem>,
    val reminders: List<Reminder>,
    val rates: List<CurrencyRate>,
    /** Base64 image data by file name, so a backup restores completely on another phone. */
    val photos: Map<String, String> = emptyMap(),
    /** Since version 2. An older app would drop them and send the copy back without, so it refuses one. */
    val adjustments: List<BalanceAdjustment> = emptyList(),
    /**
     * Left out while there are none, so a wallet without templates writes the same copy as before
     * them, and an update alone sends nothing. Apps from before them ignore it, as they ignore any key
     * they lack, so [BACKUP_VERSION] stays: such an app that sends a copy back sends it without them.
     */
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val templates: List<BillTemplate> = emptyList(),
    /** As [templates]: left out while there are none, and ignored by apps from before them. */
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val shops: List<Shop> = emptyList(),
    // Since version 4 (docs/next.md, "New data"). Always written; a copy from before them has none.
    val billParts: List<BillPart> = emptyList(),
    val billShares: List<BillShare> = emptyList(),
    val holdings: List<Holding> = emptyList(),
    val lots: List<Lot> = emptyList(),
    val valuations: List<Valuation> = emptyList(),
    val prices: List<Price> = emptyList(),
    val subscriptions: List<Subscription> = emptyList(),
    val taxKinds: List<TaxKind> = emptyList(),
    val views: List<SavedView> = emptyList(),
) {
    /**
     * Every list in the order the server's copy keeps it: by id, the rates by code, and the tables
     * keyed by two columns by both (bill then tag, bill then category, bill then account, holding then
     * day, symbol then day). The sync compares the copy's text to see what changed, so the same wallet
     * must always write the same text.
     */
    fun inOrder(): Backup = copy(
        ledgers = ledgers.sortedBy { it.id },
        accounts = accounts.sortedBy { it.id },
        categories = categories.sortedBy { it.id },
        tags = tags.sortedBy { it.id },
        bills = bills.sortedBy { it.id },
        billTags = billTags.sortedWith(compareBy({ it.billId }, { it.tagId })),
        budgets = budgets.sortedBy { it.id },
        recurring = recurring.sortedBy { it.id },
        plans = plans.sortedBy { it.id },
        deposits = deposits.sortedBy { it.id },
        checklists = checklists.sortedBy { it.id },
        checklistItems = checklistItems.sortedBy { it.id },
        reminders = reminders.sortedBy { it.id },
        rates = rates.sortedBy { it.code },
        adjustments = adjustments.sortedBy { it.id },
        templates = templates.sortedBy { it.id },
        shops = shops.sortedBy { it.id },
        billParts = billParts.sortedWith(compareBy({ it.billId }, { it.categoryId })),
        billShares = billShares.sortedWith(compareBy({ it.billId }, { it.accountId })),
        holdings = holdings.sortedBy { it.id },
        lots = lots.sortedBy { it.id },
        valuations = valuations.sortedWith(compareBy({ it.holdingId }, { it.epochDay })),
        prices = prices.sortedWith(compareBy({ it.symbol }, { it.epochDay })),
        subscriptions = subscriptions.sortedBy { it.id },
        taxKinds = taxKinds.sortedBy { it.id },
        views = views.sortedBy { it.id },
    )
}

/** A backup or server copy this app can read but couldn't use. The message says why, for the owner. */
class UnusableBackup(message: String) : Exception(message)

object BackupReader {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    /**
     * Parses a backup file or server copy, or throws: [UnusableBackup] when it holds something this app
     * would take and then fail on. Settings, recurring items and rates are read again each time the app
     * opens, so a single value out of range closed it on every launch. Nothing is changed here, so a copy
     * refused leaves the phone as it was.
     */
    fun read(text: String): Backup {
        val backup = json.decodeFromString<Backup>(text)
        // This app would drop what it can't read, then send that back to the server without it.
        if (backup.version > BACKUP_VERSION) throw UnusableBackup("it was made by a newer version of the app")
        val problem = json.decodeFromString<Settings>(backup.settings).problem()
            ?: backup.recurring.firstNotNullOfOrNull { it.problem() }
            ?: backup.plans.firstNotNullOfOrNull { it.problem() }
            ?: backup.reminders.firstNotNullOfOrNull { it.problem() }
            ?: backup.templates.firstNotNullOfOrNull { it.problem() }
            ?: backup.shops.firstNotNullOfOrNull { it.problem() }
            ?: backup.holdings.firstNotNullOfOrNull { it.problem() }
            ?: backup.lots.firstNotNullOfOrNull { it.problem() }
            ?: backup.valuations.firstNotNullOfOrNull { it.problem() }
            ?: backup.prices.firstNotNullOfOrNull { it.problem() }
            ?: backup.subscriptions.firstNotNullOfOrNull { it.problem() }
            // A rate is divided by. Zero gives infinity, which the Currencies page can't show and sync can't send.
            ?: backup.rates.firstOrNull { !(it.rate.isFinite() && it.rate > 0) }?.let { "${it.code} has a rate of ${it.rate}" }
            // Every list of bills works out their dates, which no offset beyond a zone's can give.
            ?: backup.bills.firstNotNullOfOrNull { offsetProblem("a bill", it.offsetSeconds) }
            ?: backup.adjustments.firstNotNullOfOrNull { offsetProblem("a balance correction", it.offsetSeconds) }
        if (problem != null) throw UnusableBackup(problem)
        return backup
    }

    /**
     * The photo files a copy names, by file name alone, leaving out any name that isn't a plain file
     * name. A backup file keeps each as a path on the phone that made it, in the folder of an app id
     * that may not be this one (xrnwallet's, before the rename).
     */
    fun photoNames(body: String): List<String> =
        json.decodeFromString<Backup>(body).bills.mapNotNull { it.photo }.map { File(it).name }
            .filter(::isSafePhotoName).distinct()
}

object PhotoFiles {
    /** The longest side a bill's photo is kept at: receipts stay readable, backups a sensible size. */
    const val LONG_EDGE = 1600

    /** The cache folder the camera writes into, shared through the FileProvider (res/xml/file_paths.xml). */
    const val CAMERA_FOLDER = "camera"

    /** The power of two a picture of [width] by [height] is decoded at: the smallest still at least [LONG_EDGE]. */
    fun sample(width: Int, height: Int): Int {
        var sample = 1
        while (maxOf(width, height) / (sample * 2) >= LONG_EDGE) sample *= 2
        return sample
    }

    /** What a decoded picture is scaled by to bring its longest side down to [LONG_EDGE]; never up. */
    fun scale(width: Int, height: Int): Float = minOf(1f, LONG_EDGE.toFloat() / maxOf(width, height, 1))

    /** As the server's own grace: a photo just picked for a bill not saved yet, or just come down, stays. */
    private const val GRACE_MILLIS = 24 * 60 * 60 * 1000L

    /**
     * Deletes the files in [folder] that no bill names, and returns their names. Deleting a bill,
     * removing or replacing its photo, leaving an edit unsaved and restoring each leave one behind.
     * Only files at least a day old go.
     */
    fun sweep(folder: File, bills: List<Bill>, now: Long): List<String> {
        val named = bills.mapNotNullTo(HashSet()) { bill -> bill.photo?.let { File(it).name } }
        return folder.listFiles().orEmpty()
            .filter { it.isFile && it.name !in named && now - it.lastModified() >= GRACE_MILLIS && it.delete() }
            .map { it.name }
    }
}

/** The rows a change of base currency rewrites. */
data class Rebased(val bills: List<Bill>, val rates: List<CurrencyRate>, val budgets: List<Budget>) {
    companion object {
        /**
         * Moves the base from [previous] to [code], or null when [code] has no rate. Each bill's own
         * rate is rescaled, so converted history stays consistent instead of being revalued, except a
         * bill already in [code], which is now simply in the base. Budgets are sums of the base, so they
         * are converted at today's rate, as balances are.
         */
        fun of(previous: String, code: String, bills: List<Bill>, rates: List<CurrencyRate>, budgets: List<Budget>): Rebased? {
            val pivot = rates.firstOrNull { it.code == code }?.rate ?: return null
            val rebased = rates.filter { it.code != code }.map { it.copy(rate = it.rate / pivot) }
            return Rebased(
                bills = bills.map { it.copy(rate = if (it.currency == code) 1.0 else it.rate / pivot) },
                rates = rebased + CurrencyRate(previous, 1.0 / pivot, rebased.size),
                budgets = budgets.map { it.copy(amountCents = Money.convert(it.amountCents, 1.0 / pivot)) },
            )
        }
    }
}

class Repository(
    private val context: Context,
    private val db: AppDatabase,
    val store: SettingsStore,
    val notices: NoticeStore,
    private val scope: CoroutineScope,
) {
    val dao: AppDao = db.dao()
    val splits: SplitDao = db.splits()
    val holdings: HoldingDao = db.holdings()
    val subscriptions: SubscriptionDao = db.subscriptions()
    val tax: TaxDao = db.tax()
    val views: ViewDao = db.views()
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    /**
     * Each day's exchange rates from the phone's own server (data/Rates.kt, docs/next.md part 2), asked
     * only with a sync login, and not while a refused login holds sync back.
     */
    val rates = Rates({ store.settings.value }, ::rateSource, signedIn = { runCatching { SyncStore(context).address() != null }.getOrDefault(false) })

    private fun rateSource(): RateSource? {
        val sync = SyncStore(context)
        if (sync.holdsBack(System.currentTimeMillis())) return null
        // A login the server turns down holds the sync back too (SyncStore.refusal).
        return sync.login()?.takeUnless { it.incomplete }?.let { RefusalsNoted(RateServer(it), sync) }
    }

    val snapshot: StateFlow<Snapshot> = run {
        val flows: List<Flow<List<*>>> = listOf(
            dao.ledgers(), dao.accounts(), dao.categories(), dao.tags(), dao.bills(), dao.billTags(),
            dao.budgets(), dao.recurring(), dao.plans(), dao.deposits(), dao.checklists(),
            dao.checklistItems(), dao.reminders(), dao.rates(), dao.adjustments(), dao.templates(), dao.shops(), dao.drafts(),
            splits.parts(), splits.shares(), holdings.holdings(), holdings.lots(), holdings.valuations(), holdings.prices(),
            subscriptions.subscriptions(), tax.taxKinds(), views.views(),
        )
        val tables = combine(flows) { it.toList() }
        @Suppress("UNCHECKED_CAST")
        // The rates' version too, so holdings are valued again as the server's rates by day come in.
        combine(tables, store.settings, rates.version) { t, settings, _ ->
            val allAccounts = t[1] as List<Account>
            Snapshot(
                ledgers = t[0] as List<Ledger>,
                accounts = allAccounts.ownAccounts(),
                categories = t[2] as List<Category>,
                tags = t[3] as List<Tag>,
                bills = t[4] as List<Bill>,
                billTags = t[5] as List<BillTag>,
                budgets = t[6] as List<Budget>,
                recurring = t[7] as List<Recurring>,
                plans = t[8] as List<SavingsPlan>,
                deposits = t[9] as List<SavingsDeposit>,
                checklists = t[10] as List<Checklist>,
                checklistItems = t[11] as List<ChecklistItem>,
                reminders = t[12] as List<Reminder>,
                rates = t[13] as List<CurrencyRate>,
                baseCurrency = settings.baseCurrency,
                adjustments = t[14] as List<BalanceAdjustment>,
                templates = t[15] as List<BillTemplate>,
                shops = t[16] as List<Shop>,
                drafts = t[17] as List<Draft>,
                people = allAccounts.personAccounts(),
                billParts = t[18] as List<BillPart>,
                billShares = t[19] as List<BillShare>,
                holdings = t[20] as List<Holding>,
                lots = t[21] as List<Lot>,
                valuations = t[22] as List<Valuation>,
                prices = t[23] as List<Price>,
                subscriptions = t[24] as List<Subscription>,
                taxKinds = t[25] as List<TaxKind>,
                views = t[26] as List<SavedView>,
                dayRates = rates.dayRates(settings.baseCurrency),
            ).mended()
        }.stateIn(scope, SharingStarted.Eagerly, Snapshot())
    }

    private fun launchIo(block: suspend () -> Unit) {
        scope.launch(Dispatchers.IO) { block() }
    }

    suspend fun seedIfEmpty() {
        if (dao.ledgerCount() > 0) return
        val base = store.settings.value.baseCurrency
        db.withTransaction {
            dao.put(Ledger(name = "General", currency = base))
            dao.put(Account(name = "Cash", icon = "💵", color = 0xFF4CAF50, currency = base))
            dao.putCategories(
                Seed.expenseCategories.mapIndexed { i, (name, icon) ->
                    Category(type = BillType.EXPENSE, name = name, icon = icon, sort = i)
                } + Seed.incomeCategories.mapIndexed { i, (name, icon) ->
                    Category(type = BillType.INCOME, name = name, icon = icon, sort = i)
                },
            )
        }
    }

    // Bills

    suspend fun saveBill(bill: Bill, tagIds: List<Long>): Long = db.withTransaction {
        val id = dao.put(bill)
        // Only the tags taken off go: the sync sends a row deleted and made again as a new one.
        dao.deleteBillTagsExcept(id, tagIds)
        dao.putBillTags(tagIds.map { BillTag(id, it) })
        id
    }

    /**
     * [bill] with its tags, and its [parts] and [shares] in place of the ones it had (docs/next.md part
     * 3), in one transaction. A transfer keeps none, whatever is given. The id it was saved under.
     */
    suspend fun saveBill(bill: Bill, tagIds: List<Long>, parts: List<BillPart>, shares: List<BillShare>): Long = db.withTransaction {
        val id = dao.put(bill)
        // Only the rows taken off go, and the rest are written over: the sync sends a row deleted and
        // made again as a new one, every field and all, over another device's edit of it.
        dao.deleteBillTagsExcept(id, tagIds)
        dao.putBillTags(tagIds.map { BillTag(id, it) })
        val keptParts = if (bill.type != BillType.TRANSFER) parts else emptyList()
        val keptShares = if (bill.type == BillType.EXPENSE) shares else emptyList()
        splits.deletePartsExcept(id, keptParts.map { it.categoryId })
        splits.deleteSharesExcept(id, keptShares.map { it.accountId })
        splits.putParts(keptParts.map { it.copy(billId = id) })
        splits.putShares(keptShares.map { it.copy(billId = id) })
        id
    }

    /**
     * The bill page's [page] of a stored bill it had [opened]: an edit another device made to it since, which
     * a sync put in under the page, keeps what the page didn't change ([BillWhole.savedOver]).
     */
    suspend fun saveBill(page: BillWhole, opened: BillWhole): Long = db.withTransaction {
        val id = opened.bill.id
        val now = dao.billNow(id)?.let { BillWhole(it, dao.tagIdsNow(id), splits.partsNow(id), splits.sharesNow(id)) }
        val saved = if (now == null) page else page.savedOver(opened, now, snapshot.value::fixedAmount)
        saveBill(saved.bill, saved.tagIds, saved.parts, saved.shares)
    }

    fun updateBill(bill: Bill) = launchIo { dao.put(bill) }

    fun deleteBill(id: Long) = launchIo {
        db.withTransaction { deleteBillNow(id) }
    }

    /** Bill [id] with its tags, parts and shares, inside a transaction already open. */
    private suspend fun deleteBillNow(id: Long) {
        dao.deleteBillTags(id)
        splits.deletePartsOf(id)
        splits.deleteSharesOf(id)
        dao.deleteBill(id)
    }

    // Generic saves used by the editors

    fun save(block: suspend AppDao.() -> Unit) = launchIo { dao.block() }

    /**
     * Its recurring items go too, as they would only ever record into a ledger that isn't there. The last
     * ledger stays, and the last in use: see [Snapshot.canDeleteLedger].
     */
    fun deleteLedger(ledger: Ledger) = launchIo {
        db.withTransaction {
            if (!Snapshot(ledgers = dao.ledgersNow()).canDeleteLedger(ledger.id)) return@withTransaction
            dao.deleteBillTagsOfLedger(ledger.id)
            splits.deletePartsOfLedger(ledger.id)
            splits.deleteSharesOfLedger(ledger.id)
            dao.deleteBillsOfLedger(ledger.id)
            dao.deleteRecurringOfLedger(ledger.id)
            dao.delete(ledger)
        }
    }

    /**
     * Archives [ledger] or puts it back in use (docs/archived.md). The last ledger in use stays in use
     * ([Snapshot.canArchiveLedger]): a new bill has to start in one. Home showing it shows the default
     * ledger, as when one is deleted ([Snapshot.homeLedgerFor]).
     */
    fun archiveLedger(ledger: Ledger, archived: Boolean) = launchIo {
        db.withTransaction {
            val ledgers = Snapshot(ledgers = dao.ledgersNow())
            val now = ledgers.ledgerById[ledger.id] ?: return@withTransaction
            if (now.archived == archived || (archived && !ledgers.canArchiveLedger(ledger.id))) return@withTransaction
            dao.put(now.copy(archived = archived))
        }
    }

    /** Its bills stay, unlinked. Its balance corrections go, as they mean nothing without it. */
    fun deleteAccount(account: Account) = launchIo {
        db.withTransaction {
            dao.detachAccount(account.id)
            dao.detachToAccount(account.id)
            dao.deleteAdjustmentsOf(account.id)
            dao.delete(account)
        }
    }

    /** Saves [person] (docs/next.md part 3), new or renamed; the id it has. */
    suspend fun savePerson(person: Account): Long = withContext(Dispatchers.IO) { dao.put(person) }

    /**
     * A person, as an account goes ([deleteAccount]): their bills stay, no longer linked to
     * anyone, and what they owed you for bills you paid goes with them, so those bills are all yours.
     */
    fun deletePerson(person: Account) = launchIo {
        db.withTransaction {
            dao.detachAccount(person.id)
            dao.detachToAccount(person.id)
            dao.deleteAdjustmentsOf(person.id)
            splits.deleteSharesOfPerson(person.id)
            dao.delete(person)
        }
    }

    /** Records that [account] really holds [wanted] now, as [Snapshot.correction] in [s] works it out. */
    fun adjustBalance(s: Snapshot, account: Account, wanted: Long) = launchIo {
        dao.put(s.correction(account, wanted, System.currentTimeMillis()))
    }

    fun deleteAdjustment(adjustment: BalanceAdjustment) = launchIo { dao.delete(adjustment) }

    /**
     * Keeps [template]: one already there (its id) as it now is in its place, a new one at the end of the
     * row. False, with nothing written, when another already fills the add page the same way.
     */
    suspend fun saveTemplate(template: BillTemplate): Boolean = withContext(Dispatchers.IO) {
        db.withTransaction {
            val kept = dao.templatesNow()
            if (kept.any { it.id != template.id && it.sameAs(template) }) return@withTransaction false
            val sort = kept.firstOrNull { it.id == template.id }?.sort ?: ((kept.maxOfOrNull { it.sort } ?: -1) + 1)
            dao.put(template.copy(sort = sort))
            true
        }
    }

    /** Puts the templates in [order]; only those that moved are written. */
    fun orderTemplates(order: List<BillTemplate>) = launchIo {
        dao.putTemplates(order.mapIndexed { i, t -> t.copy(sort = i) }.filterIndexed { i, _ -> order[i].sort != i })
    }

    fun deleteTemplate(template: BillTemplate) = launchIo { dao.delete(template) }

    // Bills from banks' notices. See docs/bank-notices.md.

    /**
     * The wallet as the database has it, for a notice that starts the app: [snapshot] is still empty then.
     * Only what [weigh] and [filled] look at.
     */
    private suspend fun walletNow() = Snapshot(
        ledgers = dao.ledgersNow(),
        accounts = dao.accountsNow().ownAccounts(),
        categories = dao.categoriesNow(),
        tags = dao.tagsNow(),
        bills = dao.billsNow(),
        recurring = dao.recurringNow(),
        rates = dao.ratesNow(),
        baseCurrency = store.settings.value.baseCurrency,
        shops = dao.shopsNow(),
        drafts = dao.draftsNow(),
    ).mended()

    /**
     * Takes a notice of an app that is switched on. Null for one without money, or seen before. The
     * checks and the change are one transaction: Google Wallet and the bank tell of a purchase within
     * the same second, and have to find each other.
     */
    suspend fun take(notice: BankNotice): Taken? = withContext(Dispatchers.IO) {
        val reading = NoticeReader.read(notices.settings.value.appOf(notice.app), notice.title, notice.text)
        if (reading is NoticeReading.Nothing) return@withContext null
        db.withTransaction {
            val wallet = walletNow()
            if (reading !is NoticeReading.Moved) {
                if (wallet.drafts.any { it.saw(notice) }) return@withTransaction null
                val amount = (reading as NoticeReading.Unread).amounts.first()
                val account = wallet.accountById[notices.settings.value.accountFor(notice.app, "")]
                val unread = Draft(
                    state = DraftState.UNREAD, apps = notice.app, seen = notice.mark, atMillis = notice.atMillis,
                    amountCents = amount.cents, currency = amount.codeFor(account?.currency, wallet.baseCurrency), accountId = account?.id,
                    text = listOf(notice.title, notice.text).filter { it.isNotBlank() }.joinToString("\n"),
                )
                return@withTransaction Taken(unread.copy(id = dao.put(unread)))
            }
            reading.card?.let { card ->
                notices.update { if (card in it.cards) it else it.copy(cards = it.cards + (card to wallet.accountOfCard(notice.text)?.id)) }
            }
            when (val weighed = wallet.weigh(notice, wallet.draftOf(notice, reading, notices.settings.value))) {
                Weighed.Seen -> null
                is Weighed.Joined -> {
                    dao.put(weighed.draft)
                    val known = notices.settings.value.joined(weighed.draft)
                    if (known != notices.settings.value) {
                        notices.update { it.joined(weighed.draft) }
                        accountChosen(notice.app, weighed.draft.card, null, weighed.draft.accountId)
                    }
                    Taken(weighed.draft)
                }
                is Weighed.Fresh -> {
                    val draft = weighed.draft.copy(id = dao.put(weighed.draft))
                    val recorded = if (wallet.recordsItself(draft)) record(wallet, draft, draft.categoryId) else null
                    Taken(draft, recorded)
                }
            }
        }
    }

    /** [ledgerPick]: the ledger picked on Home for the moment, when recorded from a page; null from a notification. */
    private suspend fun record(wallet: Snapshot, draft: Draft, categoryId: Long?, ledgerPick: Long? = null): Recorded =
        record(wallet, draft, wallet.billOf(draft, wallet.newBillLedger(ledgerPick), categoryId), draft.tags)

    /** Writes [bill] for [draft], and what its shop learns from it. */
    private suspend fun record(wallet: Snapshot, draft: Draft, bill: Bill, tagIds: List<Long>): Recorded {
        val shop = wallet.learned(draft, bill, tagIds)
        val billId = saveBill(bill, tagIds)
        dao.put(draft.after(bill, billId))
        val after = shop?.let { it.copy(id = dao.put(it)) }
        refill { it.id != draft.id && it.sameShop(draft) }
        return Recorded(draft, billId, bill.categoryId, wallet.shopOf(draft), after, bill.amountCents, bill.atMillis)
    }

    /**
     * Records a draft as it stands, under [categoryId] where one was chosen for it. One already in can be
     * recorded all the same. Null when it is gone, has no rate or no category, or was recorded a moment
     * ago elsewhere. It goes in the ledger a new bill would ([newBillLedger]): Home's [ledgerPick] from a
     * page, the default ledger from a notification.
     */
    suspend fun recordDraft(id: Long, categoryId: Long? = null, ledgerPick: Long? = null): Recorded? = withContext(Dispatchers.IO) {
        db.withTransaction {
            val wallet = walletNow()
            val draft = wallet.drafts.firstOrNull { it.id == id }?.takeIf { it.state == DraftState.WAITING || it.state == DraftState.MATCHED }
                ?.takeIf { wallet.hasRate(it) && (it.type == BillType.TRANSFER || (categoryId ?: it.categoryId) != null) } ?: return@withTransaction null
            record(wallet, draft, categoryId ?: draft.categoryId, ledgerPick)
        }
    }

    /**
     * Records the add page's [bill] for [opened], the draft as the page found it. Null, and nothing saved,
     * when the notification's button, a sync or a rule dealt with it while the page was open.
     */
    suspend fun recordDraftAs(opened: Draft, bill: Bill, tagIds: List<Long>): Recorded? = withContext(Dispatchers.IO) {
        db.withTransaction {
            val wallet = walletNow()
            val draft = wallet.drafts.firstOrNull { it.id == opened.id } ?: opened
            if (draft.state != opened.state) return@withTransaction null
            val recorded = record(wallet, draft, bill, tagIds)
            // The account picked for a new card, or a new app, is its from now on.
            val account = if (bill.type == BillType.TRANSFER && !draft.out) bill.toAccountId else bill.accountId
            val known = notices.settings.value
            val taught = known.learned(draft, account) { it !in wallet.accountById }
            if (taught == known || account == null) return@withTransaction recorded
            notices.update { it.learned(draft, account) { id -> id !in wallet.accountById } }
            accountChosen(draft.apps.substringBefore(','), draft.card, null, account)
            recorded.copy(taught = account)
        }
    }

    /** Fills the waiting drafts [of] a shop again, once that shop has changed. */
    private suspend fun refill(of: (Draft) -> Boolean) {
        val wallet = walletNow()
        wallet.waiting.filter(of).forEach { draft -> wallet.filled(draft).let { if (it != draft) dao.put(it) } }
    }

    fun saveShop(shop: Shop) = launchIo {
        db.withTransaction {
            dao.put(shop)
            refill { it.out == shop.out && ShopName.key(it.shop) == shop.key }
        }
    }

    fun deleteShop(shop: Shop) = launchIo {
        db.withTransaction {
            dao.delete(shop)
            refill { it.out == shop.out && ShopName.key(it.shop) == shop.key }
        }
    }

    /** Takes a recorded draft back: its bill goes, it waits again, and its shop and card forget. See [takenBack]. */
    suspend fun unrecord(recorded: Recorded) = withContext(Dispatchers.IO) {
        db.withTransaction {
            val before = walletNow().takenBack(recorded) ?: return@withTransaction
            deleteBillNow(recorded.billId)
            dao.put(before)
            recorded.taught?.let { account ->
                notices.update { it.forgot(before, account) }
                accountChosen(before.apps.substringBefore(','), before.card, account, null)
            }
            // Only a shop that is still as this left it: a later bill, or its page, has the last word.
            val shop = recorded.shopAfter?.takeIf { it in dao.shopsNow() } ?: return@withTransaction
            if (recorded.shopBefore != null) dao.put(recorded.shopBefore) else dao.delete(shop)
            refill { it.id != recorded.before.id && it.sameShop(recorded.before) }
        }
    }

    /** Closes a draft without a bill: not one, or already in. Returns it as it was, for Undo, or null when it is dealt with. */
    suspend fun closeDraft(id: Long, state: Int): Draft? = withContext(Dispatchers.IO) {
        db.withTransaction {
            val draft = dao.draftsNow().firstOrNull { it.id == id && it.state != DraftState.RECORDED && it.state != DraftState.TURNED_DOWN }
                ?: return@withTransaction null
            dao.put(draft.closed(state))
            draft
        }
    }

    fun putDraft(draft: Draft) = launchIo { dao.put(draft) }

    /** Closes the drafts whose purchase was typed by hand, or recorded by a rule, while they waited. */
    suspend fun closeAnswered() = withContext(Dispatchers.IO) {
        db.withTransaction { dao.putDrafts(walletNow().closings()) }
    }

    suspend fun expireDrafts(now: Long = System.currentTimeMillis()) = withContext(Dispatchers.IO) {
        db.withTransaction { dao.deleteDrafts(expired(dao.draftsNow(), now)) }
    }

    /** Gives the drafts of [app] that have no account, or had [before], the one now chosen for it. */
    suspend fun accountChosen(app: String, card: String, before: Long?, accountId: Long?) = withContext(Dispatchers.IO) {
        db.withTransaction {
            val wallet = walletNow()
            wallet.waiting.filter { it.accountId == before && (if (card.isEmpty()) it.card.isEmpty() && it.toldBy(app) else it.card == card) }
                .forEach { dao.put(wallet.filled(it.copy(accountId = accountId)).copy(categoryId = it.categoryId)) }
        }
    }

    fun deleteChecklist(checklist: Checklist) = launchIo {
        db.withTransaction {
            dao.deleteItemsOf(checklist.id)
            dao.delete(checklist)
        }
    }

    fun deletePlan(plan: SavingsPlan) = launchIo {
        db.withTransaction {
            dao.deleteDepositsOf(plan.id)
            dao.delete(plan)
        }
    }

    /**
     * Changes plan [id] to what its editor holds ([edited]), against the wallet as it is now: a sync may
     * have brought its first deposit, or taken the plan away, while the editor was open. False, with
     * nothing written, when the plan is gone or its two accounts would be one.
     */
    suspend fun editPlan(id: Long, entered: SavingsPlan): Boolean = withContext(Dispatchers.IO) {
        db.withTransaction {
            val plan = dao.plansNow().firstOrNull { it.id == id } ?: return@withTransaction false
            val next = plan.edited(entered, hasDeposits = dao.depositsNow().any { it.planId == id }) ?: return@withTransaction false
            dao.put(next)
            true
        }
    }

    /** Takes one deposit back: what it moved goes back to the accounts, which are worked out from the deposits. */
    suspend fun deleteDeposit(id: Long) = withContext(Dispatchers.IO) { dao.deleteDeposit(id) }

    /** Undo after a delete: the deposit as it was, under its own id ([canRestore]). */
    suspend fun restoreDeposit(deposit: SavingsDeposit) = withContext(Dispatchers.IO) {
        db.withTransaction {
            if (canRestore(deposit, dao.plansNow(), dao.depositsNow())) dao.put(deposit)
        }
    }

    fun deleteTag(tag: Tag) = launchIo {
        db.withTransaction {
            dao.deleteTagLinks(tag.id)
            dao.delete(tag)
        }
    }

    /** Sets the alarm of the one saved only; the others keep theirs. */
    fun saveReminder(reminder: Reminder) = launchIo {
        val id = dao.put(reminder)
        Reminders.schedule(context, reminder.copy(id = id))
    }

    fun deleteReminder(reminder: Reminder) = launchIo {
        dao.delete(reminder)
        Reminders.cancel(context, reminder.id)
    }

    // Recurring bills

    /**
     * Records everything due up to [now]. Safe to call repeatedly: progress is kept on the rule. A rule
     * in an archived ledger records nothing ([dueSteps]).
     */
    suspend fun runRecurring(now: LocalDateTime = LocalDateTime.now()) {
        db.withTransaction {
            val knownTags = dao.tagsNow().map { it.id }.toSet()
            val rates = dao.ratesNow()
            val accounts = dao.accountsNow()
            val accountIds = accounts.mapTo(HashSet()) { it.id }
            dueSteps(dao.recurringNow(), dao.ledgersNow(), accountIds, now).forEach { (rule, due) ->
                due.forEach { addRuleBill(rule, it, knownTags, rates, accounts) }
                dao.put(rule.copy(generated = rule.generated + due.size))
            }
        }
    }

    /** Records a bill on each of [dates], for dates a rule passed without one. None into an archived ledger. */
    suspend fun recordDates(rule: Recurring, dates: List<LocalDate>) {
        db.withTransaction {
            if (dao.ledgersNow().any { it.id == rule.ledgerId && it.archived }) return@withTransaction
            val knownTags = dao.tagsNow().map { it.id }.toSet()
            val rates = dao.ratesNow()
            val accounts = dao.accountsNow()
            dates.forEach { addRuleBill(rule, it.atTime(rule.minuteOfDay / 60, rule.minuteOfDay % 60), knownTags, rates, accounts) }
        }
    }

    private suspend fun addRuleBill(
        rule: Recurring,
        at: LocalDateTime,
        knownTags: Set<Long>,
        rates: List<CurrencyRate>,
        accounts: List<Account>,
    ) {
        val billId = dao.put(rule.billAt(at, store.settings.value.baseCurrency, rates, accounts))
        dao.putBillTags(rule.tags.filter { it in knownTags }.map { BillTag(billId, it) })
    }

    // Import and export

    /**
     * Adds rows to the database, creating any ledger, account, category or tag it has not seen.
     * Rows matching an existing bill are skipped, so importing a file twice changes nothing. Matching
     * counts occurrences, because two genuinely identical bills in one file must both be kept.
     */
    suspend fun importRows(rows: List<ImportRow>): Int = withContext(Dispatchers.IO) {
        db.withTransaction {
            val base = store.settings.value.baseCurrency
            val ledgers = dao.ledgersNow().associateBy { it.name.lowercase() }.toMutableMap()
            val accounts = BillCsv.accountsByName(dao.accountsNow())
            val categories = dao.categoriesNow().toMutableList()
            val tags = dao.tagsNow().associateBy { it.name.lowercase() }.toMutableMap()
            val rates = dao.ratesNow().associateBy { it.code }.toMutableMap()
            val existing = AlreadyStored(dao.billsNow().map { BillCsv.fingerprint(it.dateTime, it.amountCents, it.note, it.type) })
            val accountCurrencies = BillCsv.accountCurrencies(rows, base)

            suspend fun ledgerFor(name: String): Ledger {
                val key = name.ifEmpty { "General" }.lowercase()
                return ledgers.getOrPut(key) {
                    val ledger = Ledger(name = name.ifEmpty { "General" }, currency = base)
                    ledger.copy(id = dao.put(ledger))
                }
            }

            suspend fun accountFor(name: String): Account? {
                if (name.isBlank()) return null
                return accounts.getOrPut(name.trim().lowercase()) {
                    val account = Account(name = name.trim(), currency = accountCurrencies[name.trim().lowercase()] ?: base)
                    account.copy(id = dao.put(account))
                }
            }

            suspend fun categoryFor(name: String, type: Int, parent: Long?): Category? {
                if (name.isBlank()) return null
                return categories.firstOrNull {
                    it.type == type && it.parentId == parent && it.name.equals(name, ignoreCase = true)
                } ?: run {
                    val category = Category(type = type, name = name, icon = Seed.iconFor(name, type), parentId = parent, sort = categories.size)
                    category.copy(id = dao.put(category)).also { categories += it }
                }
            }

            var added = 0
            for (row in rows) {
                val millis = BillCsv.millisOf(row.at)
                if (existing.claim(BillCsv.fingerprint(row.at, row.cents, row.note, row.type))) continue
                val parent = if (row.type == BillType.TRANSFER) null else categoryFor(row.category, row.type, null)
                val category = if (parent != null && row.subcategory.isNotBlank()) {
                    categoryFor(row.subcategory, row.type, parent.id)
                } else {
                    parent
                }
                val rate = row.rate ?: rates[row.currency]?.rate ?: 1.0
                if (row.currency != base && row.currency !in rates) {
                    val entry = CurrencyRate(row.currency, rate, rates.size)
                    dao.put(entry)
                    rates[row.currency] = entry
                }
                val id = dao.put(
                    Bill(
                        ledgerId = ledgerFor(row.ledger).id,
                        type = row.type,
                        categoryId = category?.id,
                        accountId = accountFor(row.account)?.id,
                        toAccountId = accountFor(row.toAccount)?.id,
                        amountCents = row.cents,
                        currency = row.currency,
                        rate = rate,
                        feeCents = row.feeCents,
                        note = row.note,
                        atMillis = millis,
                        inBudget = row.inBudget,
                    ),
                )
                val links = row.tags.map { name ->
                    val tag = tags.getOrPut(name.lowercase()) {
                        val created = Tag(name = name)
                        created.copy(id = dao.put(created))
                    }
                    BillTag(id, tag.id)
                }
                dao.putBillTags(links)
                added++
            }
            added
        }
    }

    /** Writes a backup file to [out]: everything, photos included, a photo at a time. See [BackupFile]. */
    suspend fun backup(out: OutputStream) = withContext(Dispatchers.IO) {
        val bills = dao.billsNow()
        BackupFile.write(
            out,
            Backup(
                settings = store.export(),
                ledgers = dao.ledgersNow(),
                accounts = dao.accountsNow(),
                categories = dao.categoriesNow(),
                tags = dao.tagsNow(),
                bills = bills,
                billTags = dao.billTagsNow(),
                budgets = dao.budgetsNow(),
                recurring = dao.recurringNow(),
                plans = dao.plansNow(),
                deposits = dao.depositsNow(),
                checklists = dao.checklistsNow(),
                checklistItems = dao.checklistItemsNow(),
                reminders = dao.remindersNow(),
                rates = dao.ratesNow(),
                adjustments = dao.adjustmentsNow(),
                templates = dao.templatesNow(),
                shops = dao.shopsNow(),
                billParts = splits.partsNow(),
                billShares = splits.sharesNow(),
                holdings = holdings.holdingsNow(),
                lots = holdings.lotsNow(),
                valuations = holdings.valuationsNow(),
                prices = holdings.pricesNow(),
                subscriptions = subscriptions.subscriptionsNow(),
                taxKinds = tax.taxKindsNow(),
                views = views.viewsNow(),
            ).inOrder(),
            bills.mapNotNull { it.photo }.map(::File).filter(File::exists),
        )
    }

    /** Where a backup file's photos wait between [readBackup] and [restore]. */
    private val stagedPhotos: File get() = File(context.cacheDir, "restore-photos")

    /**
     * Reads a backup file from [input], its photos into a folder of their own, and returns the rest once
     * [BackupReader] takes it, for [restore]. Nothing here changes; a file refused leaves nothing behind.
     */
    suspend fun readBackup(input: InputStream): String = withContext(Dispatchers.IO) {
        val folder = stagedPhotos.apply { deleteRecursively(); mkdirs() }
        try {
            BackupFile.read(input, folder).also { BackupReader.read(it) }
        } catch (e: Exception) {
            folder.deleteRecursively()
            throw e
        }
    }

    /** See [BackupReader.photoNames]. */
    fun photosIn(body: String): List<String> = BackupReader.photoNames(body)

    fun photoFile(name: String): File = File(File(context.filesDir, "photos"), name)

    /** Clears out the photo files no bill names any more. */
    suspend fun sweepPhotos() = withContext(Dispatchers.IO) {
        PhotoFiles.sweep(File(context.filesDir, "photos"), dao.billsNow(), System.currentTimeMillis())
    }

    /**
     * Replaces everything with a backup file [readBackup] read, and its photos. This phone keeps its own
     * app lock, as a file holds none.
     */
    suspend fun restore(text: String) {
        try {
            replace(text, staged = stagedPhotos)
        } finally {
            withContext(Dispatchers.IO) { stagedPhotos.deleteRecursively() }
        }
    }

    /**
     * Replaces everything with a backup. The file is fully parsed and checked by [BackupReader] before
     * anything is deleted. The photo files in [staged] move in first. The changes it records aren't
     * edits to send: while connected, the whole wallet goes over the server's instead
     * ([SyncManager.restoreHere]), so it forgets every change waiting, in the same transaction.
     */
    private suspend fun replace(text: String, staged: File? = null) = withContext(Dispatchers.IO) {
        val backup = BackupReader.read(text)
        val decoder = Base64.getDecoder()
        val photos = backup.photos.mapValues { decoder.decode(it.value) }
        val folder = File(context.filesDir, "photos").apply { mkdirs() }
        staged?.listFiles().orEmpty().forEach { photo ->
            val into = File(folder, photo.name)
            if (!photo.renameTo(into)) photo.copyTo(into, overwrite = true)
        }
        // Names come from the file, so only the last part of each is ever used as a path.
        photos.forEach { (name, bytes) -> File(folder, File(name).name).writeBytes(bytes) }
        db.withTransaction {
            val before = dao.billsNow().associateBy { it.id }
            clearWallet()
            dao.putLedgers(backup.ledgers)
            dao.putAccounts(backup.accounts)
            dao.putCategories(backup.categories)
            dao.putTags(backup.tags)
            dao.putBills(backup.bills.map { bill -> bill.copy(photo = bill.photo?.let { File(folder, File(it).name).path }) })
            dao.putBillTags(backup.billTags)
            dao.putBudgets(backup.budgets)
            dao.putRecurring(backup.recurring)
            dao.putPlans(backup.plans)
            dao.putDeposits(backup.deposits)
            dao.putChecklists(backup.checklists)
            dao.putChecklistItems(backup.checklistItems)
            dao.putReminders(backup.reminders)
            dao.putRates(backup.rates)
            dao.putAdjustments(backup.adjustments)
            dao.putTemplates(backup.templates)
            dao.putShops(backup.shops)
            splits.putParts(backup.billParts)
            splits.putShares(backup.billShares)
            holdings.putHoldings(backup.holdings)
            holdings.putLots(backup.lots)
            holdings.putValuations(backup.valuations)
            holdings.putPrices(backup.prices)
            subscriptions.putSubscriptions(backup.subscriptions)
            tax.putTaxKinds(backup.taxKinds)
            views.putViews(backup.views)
            // The drafts are this phone's and stay, without what the wallet put here doesn't have. One
            // whose bill isn't in it waits again.
            walletNow().let { wallet -> dao.putDrafts(wallet.drafts.map { wallet.reopened(it, before) }) }
            store.restore(backup.settings)
            db.pendingChanges().deleteAll()
        }
        Reminders.scheduleAll(context, backup.reminders)
    }

    /**
     * After changes from the server landed ([SyncHooks.landed]): drafts whose bills went wait again,
     * as after a restore, and the reminders changed have their alarms set again, or taken off.
     */
    suspend fun landed(goneBills: Map<Long, Bill>, reminders: Set<Long>) = withContext(Dispatchers.IO) {
        if (goneBills.isNotEmpty()) {
            db.withTransaction { walletNow().let { wallet -> dao.putDrafts(wallet.drafts.map { wallet.reopened(it, goneBills) }) } }
        }
        if (reminders.isNotEmpty()) {
            val now = dao.remindersNow().associateBy { it.id }
            reminders.forEach { id -> now[id]?.let { Reminders.schedule(context, it) } ?: Reminders.cancel(context, id) }
        }
    }

    /** Forgets every change waiting to be sent: this phone isn't syncing, or starts again. */
    suspend fun forgetChanges() = withContext(Dispatchers.IO) {
        db.pendingChanges().deleteAll()
        store.sent(store.waiting.value)
    }

    /** The newest change waiting to be sent, as it changes: see [PendingChange]. */
    val pendingChanges: Flow<Long?> = db.pendingChanges().lastSeqFlow()

    /** The database as the sync reads and writes it. */
    val syncDatabase: SyncDatabase = RoomSyncDatabase(db)

    /** Every table of the wallet emptied, inside a transaction already open. The drafts are the phone's and stay. */
    private suspend fun clearWallet() {
        dao.clearEverything()
        splits.clearParts(); splits.clearShares()
        holdings.clearHoldings(); holdings.clearLots(); holdings.clearValuations(); holdings.clearPrices()
        subscriptions.clearSubscriptions(); tax.clearTaxKinds(); views.clearViews()
    }

    suspend fun deleteEverything() = withContext(Dispatchers.IO) {
        dao.remindersNow().forEach { Reminders.cancel(context, it.id) }
        db.withTransaction {
            clearWallet()
            dao.clearDrafts()
        }
        notices.update { NoticeSettings() }
        DraftNotes.clearRecorded(context)
        File(context.filesDir, "photos").deleteRecursively()
        seedIfEmpty()
    }

    // The tables of copy version 4 (docs/next.md, "New data"). Each new row takes a new id ([Ids]);
    // the snapshot has them all to read.

    /** Bill [billId]'s parts ([BillPart]) in place of the ones it had; none makes it one category's again. */
    suspend fun saveBillParts(billId: Long, parts: List<BillPart>) = withContext(Dispatchers.IO) {
        db.withTransaction {
            splits.deletePartsExcept(billId, parts.map { it.categoryId })
            splits.putParts(parts.map { it.copy(billId = billId) })
        }
    }

    /** Bill [billId]'s shares ([BillShare]) in place of the ones it had. */
    suspend fun saveBillShares(billId: Long, shares: List<BillShare>) = withContext(Dispatchers.IO) {
        db.withTransaction {
            splits.deleteSharesExcept(billId, shares.map { it.accountId })
            splits.putShares(shares.map { it.copy(billId = billId) })
        }
    }

    suspend fun saveHolding(holding: Holding): Long = withContext(Dispatchers.IO) { holdings.put(holding) }

    /** Its lots and values go with it, and the transfers its lots recorded ([lotBill]). */
    fun deleteHolding(holding: Holding) = launchIo {
        db.withTransaction {
            holdings.lotsNow().filter { it.holdingId == holding.id }.forEach { lot -> lot.billId?.let { deleteBillNow(it) } }
            holdings.deleteLotsOf(holding.id)
            holdings.deleteValuationsOf(holding.id)
            holdings.delete(holding)
        }
    }

    suspend fun saveLot(lot: Lot): Long = withContext(Dispatchers.IO) { holdings.put(lot) }

    /**
     * [lot] with the transfer that moved its money ([Snapshot.lotBill]) in one step: [bill] saved and
     * linked, or with none, the bill it had deleted. Returns the lot's id.
     */
    suspend fun saveLot(lot: Lot, bill: Bill?): Long = withContext(Dispatchers.IO) {
        db.withTransaction {
            val billId = bill?.let { dao.put(it) }
            val had = lot.billId
            if (had != null && had != billId) deleteBillNow(had)
            holdings.put(lot.copy(billId = billId))
        }
    }

    /** [lot] and the transfer it recorded. */
    fun deleteLot(lot: Lot) = launchIo {
        db.withTransaction {
            lot.billId?.let { deleteBillNow(it) }
            holdings.delete(lot)
        }
    }

    /** A holding's value on a day, in place of any it had that day. */
    fun saveValuation(valuation: Valuation) = launchIo { holdings.put(valuation) }

    /** [valuation] in place of [old] (the value being changed, whose day may have moved) and of any on its day. */
    fun replaceValuation(old: Valuation?, valuation: Valuation) = launchIo {
        db.withTransaction {
            if (old != null && old.epochDay != valuation.epochDay) holdings.delete(old)
            holdings.put(valuation)
        }
    }

    fun archiveHolding(holding: Holding, archived: Boolean) = launchIo { holdings.put(holding.copy(archived = archived)) }

    /** Holdings dragged into a new [order]: they take the places 0, 1, 2... */
    fun reorderHoldings(order: List<Holding>) = launchIo { holdings.putHoldings(order.mapIndexed { i, h -> h.copy(sort = i) }) }

    fun deleteValuation(valuation: Valuation) = launchIo { holdings.delete(valuation) }

    /** Prices as the server fetched them, each in place of any for the same symbol and day. */
    suspend fun savePrices(prices: List<Price>) = withContext(Dispatchers.IO) { holdings.putPrices(prices) }

    suspend fun saveSubscription(subscription: Subscription): Long = withContext(Dispatchers.IO) { subscriptions.put(subscription) }

    fun deleteSubscription(subscription: Subscription) = launchIo { subscriptions.delete(subscription) }

    suspend fun saveTaxKind(kind: TaxKind): Long = withContext(Dispatchers.IO) { tax.put(kind) }

    /** The bills and categories that had it lose it, as a deleted tag leaves its bills. */
    fun deleteTaxKind(kind: TaxKind) = launchIo {
        db.withTransaction {
            tax.detachBills(kind.id)
            tax.detachCategories(kind.id)
            tax.delete(kind)
        }
    }

    suspend fun saveView(view: SavedView): Long = withContext(Dispatchers.IO) { views.put(view) }

    fun deleteView(view: SavedView) = launchIo { views.delete(view) }

    /** Re-expresses everything against a new base. [code] must already have a rate. See [Rebased]. */
    suspend fun changeBase(code: String) = withContext(Dispatchers.IO) {
        val previous = store.settings.value.baseCurrency
        val changed = db.withTransaction {
            val rebased = Rebased.of(previous, code, dao.billsNow(), dao.ratesNow(), dao.budgetsNow())
                ?: return@withTransaction false
            dao.putBills(rebased.bills)
            dao.clearRates()
            dao.putRates(rebased.rates)
            dao.putBudgets(rebased.budgets)
            true
        }
        if (changed) store.update { it.copy(baseCurrency = code) }
    }

    /**
     * The daily update (docs/next.md part 2): today's rates from the phone's own server into the copy,
     * but for the currencies kept by hand ([Settings.manualRates]), which stay as typed; and when they
     * came ([Settings.ratesUpdatedAt]), so the other device knows. On its own only once on each day the
     * phone is used and only while rates update by themselves ([RateRules.dueOnPhone]); [force]d by the
     * refresh on Exchange Rate. False when nothing was asked or the server gave nothing.
     */
    suspend fun updateRates(force: Boolean = false, now: Long = System.currentTimeMillis()): Boolean = withContext(Dispatchers.IO) {
        val settings = store.settings.value
        if (!force && !RateRules.dueOnPhone(settings, now, ZoneId.systemDefault())) return@withContext false
        val base = settings.baseCurrency
        val rows = dao.ratesNow()
        val codes = rows.map { it.code }.filter { it != base }
        if (codes.isEmpty()) return@withContext false
        val today = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate()
        val answer = rates.today(today, codes, base) ?: return@withContext false
        db.withTransaction {
            // As they are now, and only while the base is the one asked about.
            if (store.settings.value.baseCurrency != base) return@withTransaction false
            val changed = RateRules.updated(dao.ratesNow(), answer.rates, store.settings.value.manualRates)
            if (changed.isNotEmpty()) dao.putRates(changed)
            store.update { it.copy(ratesUpdatedAt = now) }
            true
        }
    }

    /**
     * [code]'s rate typed by hand: kept as typed, the daily update leaving it alone, unless it is the
     * rate the server gives ([offered]), which keeps it following the server.
     */
    fun typeRate(code: String, rate: Double, offered: Double? = null) = launchIo {
        db.withTransaction {
            val row = dao.ratesNow().firstOrNull { it.code == code }
            dao.put(row?.copy(rate = rate) ?: CurrencyRate(code, rate, dao.ratesNow().size))
        }
        setManual(code, rate != offered)
    }

    /**
     * Keeps [code]'s rate by hand ([on]) or gives it back to the server, whose rate of today it then takes
     * at once when the phone has it. Writes [Settings.ratesManual] only when it changes, so a copy isn't
     * marked version 4 for nothing.
     */
    fun setManual(code: String, on: Boolean) {
        val before = store.settings.value
        if ((code in before.manualRates) != on) store.update { it.copy(ratesManual = RateRules.withManual(it.ratesManual, code, on)) }
        if (on) return
        launchIo {
            val today = LocalDate.now()
            rates.ensureDay(today, listOf(code))
            val rate = rates.serverRateOn(code, today) ?: return@launchIo
            dao.ratesNow().firstOrNull { it.code == code && it.rate != rate }?.let { dao.put(it.copy(rate = rate)) }
        }
    }
}
