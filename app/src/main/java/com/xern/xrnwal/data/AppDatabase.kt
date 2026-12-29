package com.xern.xrnwal.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Delete
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Transaction
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import kotlinx.coroutines.flow.Flow
import java.time.LocalDate

@Dao
interface AppDao {
    @Query("SELECT * FROM Ledger ORDER BY sort, id") fun ledgers(): Flow<List<Ledger>>
    @Query("SELECT * FROM Account ORDER BY sort, id") fun accounts(): Flow<List<Account>>
    @Query("SELECT * FROM Category ORDER BY sort, id") fun categories(): Flow<List<Category>>
    @Query("SELECT * FROM Tag ORDER BY sort, id") fun tags(): Flow<List<Tag>>
    @Query("SELECT * FROM Bill ORDER BY atMillis DESC, id DESC") fun bills(): Flow<List<Bill>>
    @Query("SELECT * FROM BillTag") fun billTags(): Flow<List<BillTag>>
    @Query("SELECT * FROM Budget") fun budgets(): Flow<List<Budget>>
    @Query("SELECT * FROM Recurring ORDER BY id") fun recurring(): Flow<List<Recurring>>
    @Query("SELECT * FROM SavingsPlan ORDER BY id DESC") fun plans(): Flow<List<SavingsPlan>>
    @Query("SELECT * FROM SavingsDeposit ORDER BY atMillis DESC") fun deposits(): Flow<List<SavingsDeposit>>
    @Query("SELECT * FROM Checklist ORDER BY sort, id") fun checklists(): Flow<List<Checklist>>
    @Query("SELECT * FROM ChecklistItem ORDER BY sort, id") fun checklistItems(): Flow<List<ChecklistItem>>
    @Query("SELECT * FROM Reminder ORDER BY id") fun reminders(): Flow<List<Reminder>>
    @Query("SELECT * FROM CurrencyRate ORDER BY sort, code") fun rates(): Flow<List<CurrencyRate>>
    @Query("SELECT * FROM BalanceAdjustment ORDER BY atMillis DESC, id DESC") fun adjustments(): Flow<List<BalanceAdjustment>>
    @Query("SELECT * FROM BillTemplate ORDER BY sort, id") fun templates(): Flow<List<BillTemplate>>
    @Query("SELECT * FROM Shop ORDER BY name COLLATE NOCASE, id") fun shops(): Flow<List<Shop>>
    @Query("SELECT * FROM Draft ORDER BY atMillis DESC, id DESC") fun drafts(): Flow<List<Draft>>

    @Query("SELECT * FROM Recurring") suspend fun recurringNow(): List<Recurring>
    @Query("SELECT * FROM Reminder") suspend fun remindersNow(): List<Reminder>
    @Query("SELECT * FROM Category") suspend fun categoriesNow(): List<Category>
    @Query("SELECT * FROM Account") suspend fun accountsNow(): List<Account>
    @Query("SELECT * FROM Ledger") suspend fun ledgersNow(): List<Ledger>
    @Query("SELECT * FROM Tag") suspend fun tagsNow(): List<Tag>
    @Query("SELECT * FROM CurrencyRate") suspend fun ratesNow(): List<CurrencyRate>
    @Query("SELECT * FROM Bill") suspend fun billsNow(): List<Bill>
    @Query("SELECT * FROM BillTag") suspend fun billTagsNow(): List<BillTag>
    @Query("SELECT * FROM Bill WHERE id = :id") suspend fun billNow(id: Long): Bill?
    @Query("SELECT tagId FROM BillTag WHERE billId = :billId") suspend fun tagIdsNow(billId: Long): List<Long>
    @Query("SELECT * FROM Budget") suspend fun budgetsNow(): List<Budget>
    @Query("SELECT * FROM SavingsPlan") suspend fun plansNow(): List<SavingsPlan>
    @Query("SELECT * FROM SavingsDeposit") suspend fun depositsNow(): List<SavingsDeposit>
    @Query("SELECT * FROM Checklist") suspend fun checklistsNow(): List<Checklist>
    @Query("SELECT * FROM ChecklistItem") suspend fun checklistItemsNow(): List<ChecklistItem>
    @Query("SELECT * FROM BalanceAdjustment") suspend fun adjustmentsNow(): List<BalanceAdjustment>
    @Query("SELECT * FROM BillTemplate") suspend fun templatesNow(): List<BillTemplate>
    @Query("SELECT * FROM Shop") suspend fun shopsNow(): List<Shop>
    @Query("SELECT * FROM Draft") suspend fun draftsNow(): List<Draft>
    @Query("SELECT COUNT(*) FROM Ledger") suspend fun ledgerCount(): Int

    // Saving rows. A new one (id 0, as the editors make them) takes a new id from [Ids], never one
    // Room counts up (docs/next.md, "New data"); one with an id keeps it, so edits, restores and the
    // server's rows land on their own. The id is returned.

    suspend fun put(value: Ledger): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Account): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Category): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Tag): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Bill): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Budget): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Recurring): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: SavingsPlan): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: SavingsDeposit): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Checklist): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: ChecklistItem): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Reminder): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(value: CurrencyRate)
    suspend fun put(value: BalanceAdjustment): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: BillTemplate): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Shop): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }
    suspend fun put(value: Draft): Long = Ids.orNew(value.id).also { insert(value.copy(id = it)) }

    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun putBillTags(values: List<BillTag>)
    suspend fun putBills(values: List<Bill>) = insertBills(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putCategories(values: List<Category>) = insertCategories(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putAccounts(values: List<Account>) = insertAccounts(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putLedgers(values: List<Ledger>) = insertLedgers(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putTags(values: List<Tag>) = insertTags(values.map { it.copy(id = Ids.orNew(it.id)) })
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun putRates(values: List<CurrencyRate>)
    suspend fun putBudgets(values: List<Budget>) = insertBudgets(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putRecurring(values: List<Recurring>) = insertRecurring(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putPlans(values: List<SavingsPlan>) = insertPlans(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putDeposits(values: List<SavingsDeposit>) = insertDeposits(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putChecklists(values: List<Checklist>) = insertChecklists(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putChecklistItems(values: List<ChecklistItem>) = insertChecklistItems(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putReminders(values: List<Reminder>) = insertReminders(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putAdjustments(values: List<BalanceAdjustment>) = insertAdjustments(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putTemplates(values: List<BillTemplate>) = insertTemplates(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putShops(values: List<Shop>) = insertShops(values.map { it.copy(id = Ids.orNew(it.id)) })
    suspend fun putDrafts(values: List<Draft>) = insertDrafts(values.map { it.copy(id = Ids.orNew(it.id)) })

    // What the puts above write through. Called directly, a row of id 0 would take one Room counts up.

    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Ledger): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Account): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Category): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Tag): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Bill): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Budget): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Recurring): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: SavingsPlan): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: SavingsDeposit): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Checklist): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: ChecklistItem): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Reminder): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: BalanceAdjustment): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: BillTemplate): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Shop): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insert(value: Draft): Long
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertBills(values: List<Bill>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertCategories(values: List<Category>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertAccounts(values: List<Account>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertLedgers(values: List<Ledger>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertTags(values: List<Tag>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertBudgets(values: List<Budget>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertRecurring(values: List<Recurring>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertPlans(values: List<SavingsPlan>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertDeposits(values: List<SavingsDeposit>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertChecklists(values: List<Checklist>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertChecklistItems(values: List<ChecklistItem>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertReminders(values: List<Reminder>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertAdjustments(values: List<BalanceAdjustment>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertTemplates(values: List<BillTemplate>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertShops(values: List<Shop>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertDrafts(values: List<Draft>)

    @Delete suspend fun delete(value: Ledger)
    @Delete suspend fun delete(value: Account)
    @Delete suspend fun delete(value: Tag)
    @Delete suspend fun delete(value: Budget)
    /** Sets only the link, so a bill keeps its tags, amount and everything else. */
    @Query("UPDATE Bill SET recurringId = :ruleId WHERE id IN (:billIds)")
    suspend fun linkBills(ruleId: Long, billIds: List<Long>)

    @Delete suspend fun delete(value: Recurring)
    @Delete suspend fun delete(value: SavingsPlan)
    @Delete suspend fun delete(value: Checklist)
    @Delete suspend fun delete(value: ChecklistItem)
    @Delete suspend fun delete(value: Reminder)
    @Delete suspend fun delete(value: CurrencyRate)
    @Delete suspend fun delete(value: BalanceAdjustment)
    @Delete suspend fun delete(value: BillTemplate)
    @Delete suspend fun delete(value: Shop)
    @Delete suspend fun deleteDrafts(values: List<Draft>)

    @Query("DELETE FROM Bill WHERE id = :id") suspend fun deleteBill(id: Long)
    @Query("DELETE FROM Category WHERE id = :id OR parentId = :id") suspend fun deleteCategory(id: Long)
    @Query("DELETE FROM BillTag WHERE billId = :billId") suspend fun deleteBillTags(billId: Long)

    /** A bill's tags but those it keeps, which stay rather than being deleted and made again (SyncTables.triggers). */
    @Query("DELETE FROM BillTag WHERE billId = :billId AND tagId NOT IN (:keep)")
    suspend fun deleteBillTagsExcept(billId: Long, keep: List<Long>)
    @Query("DELETE FROM BillTag WHERE tagId = :tagId") suspend fun deleteTagLinks(tagId: Long)
    @Query("DELETE FROM Bill WHERE ledgerId = :ledgerId") suspend fun deleteBillsOfLedger(ledgerId: Long)
    @Query("DELETE FROM BillTag WHERE billId IN (SELECT id FROM Bill WHERE ledgerId = :ledgerId)")
    suspend fun deleteBillTagsOfLedger(ledgerId: Long)
    @Query("DELETE FROM Recurring WHERE ledgerId = :ledgerId") suspend fun deleteRecurringOfLedger(ledgerId: Long)
    @Query("DELETE FROM Budget WHERE categoryId = :categoryId") suspend fun deleteCategoryBudget(categoryId: Long)
    @Query("DELETE FROM ChecklistItem WHERE checklistId = :id") suspend fun deleteItemsOf(id: Long)
    @Query("DELETE FROM SavingsDeposit WHERE planId = :id") suspend fun deleteDepositsOf(id: Long)
    @Query("DELETE FROM SavingsDeposit WHERE id = :id") suspend fun deleteDeposit(id: Long)
    @Query("DELETE FROM BalanceAdjustment WHERE accountId = :id") suspend fun deleteAdjustmentsOf(id: Long)
    @Query("UPDATE Bill SET accountId = NULL WHERE accountId = :id") suspend fun detachAccount(id: Long)
    @Query("UPDATE Bill SET toAccountId = NULL WHERE toAccountId = :id") suspend fun detachToAccount(id: Long)

    @Query("DELETE FROM Bill") suspend fun clearBills()
    @Query("DELETE FROM BillTag") suspend fun clearBillTags()
    @Query("DELETE FROM Ledger") suspend fun clearLedgers()
    @Query("DELETE FROM Account") suspend fun clearAccounts()
    @Query("DELETE FROM Category") suspend fun clearCategories()
    @Query("DELETE FROM Tag") suspend fun clearTags()
    @Query("DELETE FROM Budget") suspend fun clearBudgets()
    @Query("DELETE FROM Recurring") suspend fun clearRecurring()
    @Query("DELETE FROM SavingsPlan") suspend fun clearPlans()
    @Query("DELETE FROM SavingsDeposit") suspend fun clearDeposits()
    @Query("DELETE FROM Checklist") suspend fun clearChecklists()
    @Query("DELETE FROM ChecklistItem") suspend fun clearChecklistItems()
    @Query("DELETE FROM Reminder") suspend fun clearReminders()
    @Query("DELETE FROM CurrencyRate") suspend fun clearRates()
    @Query("DELETE FROM BalanceAdjustment") suspend fun clearAdjustments()
    @Query("DELETE FROM BillTemplate") suspend fun clearTemplates()
    @Query("DELETE FROM Shop") suspend fun clearShops()
    @Query("DELETE FROM Draft") suspend fun clearDrafts()

    /**
     * An account, with the bills whose fixed amounts were re-expressed for a change of its currency and
     * its corrections, converted, and any new one. See [Snapshot.changeCurrency].
     */
    @Transaction
    suspend fun putAccount(account: Account, bills: List<Bill>, adjustments: List<BalanceAdjustment>) {
        putBills(bills)
        putAdjustments(adjustments)
        put(account)
    }

    /** All of the wallet, to be replaced or begun again. The drafts are the phone's, so a restore keeps them. */
    @Transaction
    suspend fun clearEverything() {
        clearBillTags(); clearBills(); clearLedgers(); clearAccounts(); clearCategories(); clearTags()
        clearBudgets(); clearRecurring(); clearDeposits(); clearPlans(); clearChecklistItems()
        clearChecklists(); clearReminders(); clearRates(); clearAdjustments(); clearTemplates(); clearShops()
    }
}

@Database(
    entities = [
        Ledger::class, Account::class, Category::class, Tag::class, Bill::class, BillTag::class,
        Budget::class, Recurring::class, SavingsPlan::class, SavingsDeposit::class, Checklist::class,
        ChecklistItem::class, Reminder::class, CurrencyRate::class, BalanceAdjustment::class, BillTemplate::class,
        Shop::class, Draft::class,
        BillPart::class, BillShare::class, Holding::class, Lot::class, Valuation::class, Price::class,
        Subscription::class, TaxKind::class, SavedView::class, PendingChange::class,
    ],
    version = 11,
    exportSchema = true,
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun dao(): AppDao
    abstract fun splits(): SplitDao
    abstract fun holdings(): HoldingDao
    abstract fun subscriptions(): SubscriptionDao
    abstract fun tax(): TaxDao
    abstract fun views(): ViewDao
    abstract fun pendingChanges(): PendingChangeDao

    companion object {
        fun build(context: Context): AppDatabase =
            Room.databaseBuilder(context, AppDatabase::class.java, "wallet.db")
                .addMigrations(
                    ADD_RECURRING_OPTIONS, ADD_BALANCE_ADJUSTMENTS, ADD_REMINDER_START, ADD_ENTRY_OFFSETS, ADD_DEPOSIT_ACCOUNTS, ADD_TEMPLATES, ADD_DRAFTS,
                    ADD_VERSION_4_TABLES, ADD_LEDGER_ARCHIVED, ADD_TEMPLATE_NAMES,
                )
                .addCallback(RECORD_CHANGES)
                .build()

        /**
         * Each time the database opens, the triggers that record every change to the synced tables for
         * the sync to send ([SyncTables.triggers]). Kept in the database file, so made only once.
         */
        private val RECORD_CHANGES = object : Callback() {
            override fun onOpen(db: SupportSQLiteDatabase) = SyncTables.triggers().forEach(db::execSQL)
        }

        /** Version 2 gives recurring rules an interval, a budget switch and tags. */
        private val ADD_RECURRING_OPTIONS = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE Recurring ADD COLUMN every INTEGER NOT NULL DEFAULT 1")
                db.execSQL("ALTER TABLE Recurring ADD COLUMN inBudget INTEGER NOT NULL DEFAULT 1")
                db.execSQL("ALTER TABLE Recurring ADD COLUMN tagIds TEXT NOT NULL DEFAULT ''")
            }
        }

        /** Version 3 keeps corrections of account balances. Nothing already there changes. */
        val ADD_BALANCE_ADJUSTMENTS = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `BalanceAdjustment` (`id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, " +
                        "`accountId` INTEGER NOT NULL, `atMillis` INTEGER NOT NULL, `beforeCents` INTEGER NOT NULL, " +
                        "`afterCents` INTEGER NOT NULL)",
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_BalanceAdjustment_accountId` ON `BalanceAdjustment` (`accountId`)")
            }
        }

        /**
         * Version 4 gives reminders the day they count from. The day each was made isn't known, so those
         * already there count from the day of the update, which is what setting their alarms again did.
         */
        val ADD_REMINDER_START = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE Reminder ADD COLUMN startEpochDay INTEGER NOT NULL DEFAULT ${LocalDate.now().toEpochDay()}")
            }
        }

        /**
         * Version 5 keeps the offset from UTC each bill and correction was entered at, so its date stays
         * when the phone changes time zone. Where each was entered isn't known, so those already there take
         * the phone's zone now, which keeps every one on the date it shows today.
         */
        val ADD_ENTRY_OFFSETS = object : Migration(4, 5) {
            override fun migrate(db: SupportSQLiteDatabase) {
                for (table in listOf("Bill", "BalanceAdjustment")) {
                    db.execSQL("ALTER TABLE `$table` ADD COLUMN offsetSeconds INTEGER NOT NULL DEFAULT 0")
                    val rows = db.query("SELECT id, atMillis FROM `$table`").use { cursor ->
                        buildList { while (cursor.moveToNext()) add(cursor.getLong(0) to cursor.getLong(1)) }
                    }
                    rows.groupBy({ localOffset(it.second) }, { it.first }).forEach { (offset, ids) ->
                        ids.chunked(500).forEach { chunk ->
                            db.execSQL("UPDATE `$table` SET offsetSeconds = $offset WHERE id IN (${chunk.joinToString(",")})")
                        }
                    }
                }
            }
        }

        /**
         * Version 6 lets savings deposits come out of an account. Deposits already there came out of
         * none and stay so, and plans have no paying account until one is chosen.
         */
        val ADD_DEPOSIT_ACCOUNTS = object : Migration(5, 6) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE `SavingsPlan` ADD COLUMN `fromAccountId` INTEGER")
                db.execSQL("ALTER TABLE `SavingsDeposit` ADD COLUMN `fromAccountId` INTEGER")
            }
        }

        /** Version 7 keeps templates of everyday bills ([BillTemplate]). Nothing already there changes. */
        val ADD_TEMPLATES = object : Migration(6, 7) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(CREATE_TEMPLATES)
            }
        }

        /** As Room's schema 7 writes the table, which it checks after the upgrade. */
        const val CREATE_TEMPLATES = "CREATE TABLE IF NOT EXISTS `BillTemplate` (`id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, " +
            "`type` INTEGER NOT NULL, `categoryId` INTEGER, `accountId` INTEGER, `toAccountId` INTEGER, " +
            "`amountCents` INTEGER NOT NULL, `currency` TEXT NOT NULL, `feeCents` INTEGER NOT NULL, `note` TEXT NOT NULL, " +
            "`inBudget` INTEGER NOT NULL, `tagIds` TEXT NOT NULL, `sort` INTEGER NOT NULL)"

        /** Version 8 keeps bills drafted from banks' notices ([Draft]) and what they teach ([Shop]). Nothing already there changes. */
        val ADD_DRAFTS = object : Migration(7, 8) {
            override fun migrate(db: SupportSQLiteDatabase) = CREATE_DRAFTS.forEach(db::execSQL)
        }

        /** As [CREATE_TEMPLATES], from schema 8. */
        val CREATE_DRAFTS = listOf(
            "CREATE TABLE IF NOT EXISTS `Shop` (`id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, `key` TEXT NOT NULL, " +
                "`out` INTEGER NOT NULL, `name` TEXT NOT NULL, `type` INTEGER NOT NULL, `otherAccountId` INTEGER, " +
                "`recent` TEXT NOT NULL, `tagIds` TEXT NOT NULL, `inBudget` INTEGER NOT NULL, `unchanged` INTEGER NOT NULL, " +
                "`byItself` INTEGER NOT NULL, `declined` INTEGER NOT NULL)",
            "CREATE UNIQUE INDEX IF NOT EXISTS `index_Shop_key_out` ON `Shop` (`key`, `out`)",
            "CREATE TABLE IF NOT EXISTS `Draft` (`id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, `state` INTEGER NOT NULL, " +
                "`apps` TEXT NOT NULL, `seen` TEXT NOT NULL, `atMillis` INTEGER NOT NULL, `offsetSeconds` INTEGER NOT NULL, " +
                "`out` INTEGER NOT NULL, `type` INTEGER NOT NULL, `amountCents` INTEGER NOT NULL, `currency` TEXT NOT NULL, " +
                "`toldCents` INTEGER NOT NULL, `foreignCents` INTEGER NOT NULL, `foreignCurrency` TEXT NOT NULL, `accountId` INTEGER, " +
                "`otherAccountId` INTEGER, `categoryId` INTEGER, `note` TEXT NOT NULL, `shop` TEXT NOT NULL, `tagIds` TEXT NOT NULL, " +
                "`inBudget` INTEGER NOT NULL, `card` TEXT NOT NULL, `text` TEXT NOT NULL, `billIds` TEXT NOT NULL, `ruleId` INTEGER, " +
                "`ruleDay` INTEGER)",
            "CREATE INDEX IF NOT EXISTS `index_Draft_state` ON `Draft` (`state`)",
        )

        /**
         * Version 9 keeps everything copy version 4 adds (docs/next.md, "New data"): split bills' parts and
         * shares, holdings with their lots, values and prices, decisions about subscriptions, tax labels on
         * bills and categories, saved views, and this phone's changes waiting to be sent. Nothing already
         * there changes: no bill or category has a tax label yet.
         */
        val ADD_VERSION_4_TABLES = object : Migration(8, 9) {
            override fun migrate(db: SupportSQLiteDatabase) = CREATE_VERSION_4_TABLES.forEach(db::execSQL)
        }

        /** As [CREATE_TEMPLATES], from schema 9. */
        val CREATE_VERSION_4_TABLES = listOf(
            "ALTER TABLE `Bill` ADD COLUMN `taxId` INTEGER",
            "ALTER TABLE `Category` ADD COLUMN `taxId` INTEGER",
            "CREATE TABLE IF NOT EXISTS `BillPart` (`billId` INTEGER NOT NULL, `categoryId` INTEGER NOT NULL, " +
                "`amountCents` INTEGER NOT NULL, `note` TEXT NOT NULL, PRIMARY KEY(`billId`, `categoryId`))",
            "CREATE INDEX IF NOT EXISTS `index_BillPart_categoryId` ON `BillPart` (`categoryId`)",
            "CREATE TABLE IF NOT EXISTS `BillShare` (`billId` INTEGER NOT NULL, `accountId` INTEGER NOT NULL, " +
                "`amountCents` INTEGER NOT NULL, PRIMARY KEY(`billId`, `accountId`))",
            "CREATE INDEX IF NOT EXISTS `index_BillShare_accountId` ON `BillShare` (`accountId`)",
            "CREATE TABLE IF NOT EXISTS `Holding` (`id` INTEGER NOT NULL, `name` TEXT NOT NULL, `kind` INTEGER NOT NULL, " +
                "`symbol` TEXT NOT NULL, `currency` TEXT NOT NULL, `includeInTotal` INTEGER NOT NULL, `archived` INTEGER NOT NULL, " +
                "`sort` INTEGER NOT NULL, `note` TEXT NOT NULL, PRIMARY KEY(`id`))",
            "CREATE TABLE IF NOT EXISTS `Lot` (`id` INTEGER NOT NULL, `holdingId` INTEGER NOT NULL, `epochDay` INTEGER NOT NULL, " +
                "`units` TEXT NOT NULL, `cents` INTEGER NOT NULL, `billId` INTEGER, PRIMARY KEY(`id`))",
            "CREATE INDEX IF NOT EXISTS `index_Lot_holdingId` ON `Lot` (`holdingId`)",
            "CREATE TABLE IF NOT EXISTS `Valuation` (`holdingId` INTEGER NOT NULL, `epochDay` INTEGER NOT NULL, " +
                "`valueCents` INTEGER NOT NULL, PRIMARY KEY(`holdingId`, `epochDay`))",
            "CREATE TABLE IF NOT EXISTS `Price` (`symbol` TEXT NOT NULL, `epochDay` INTEGER NOT NULL, `price` REAL NOT NULL, " +
                "`currency` TEXT NOT NULL, PRIMARY KEY(`symbol`, `epochDay`))",
            "CREATE TABLE IF NOT EXISTS `Subscription` (`id` INTEGER NOT NULL, `key` TEXT NOT NULL, `name` TEXT NOT NULL, " +
                "`categoryId` INTEGER, `cadence` TEXT NOT NULL, `status` INTEGER NOT NULL, `recurringId` INTEGER, PRIMARY KEY(`id`))",
            "CREATE INDEX IF NOT EXISTS `index_Subscription_key` ON `Subscription` (`key`)",
            "CREATE TABLE IF NOT EXISTS `TaxKind` (`id` INTEGER NOT NULL, `name` TEXT NOT NULL, `sort` INTEGER NOT NULL, PRIMARY KEY(`id`))",
            "CREATE TABLE IF NOT EXISTS `SavedView` (`id` INTEGER NOT NULL, `name` TEXT NOT NULL, `spec` TEXT NOT NULL, " +
                "`sort` INTEGER NOT NULL, PRIMARY KEY(`id`))",
            "CREATE TABLE IF NOT EXISTS `pendingChanges` (`seq` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, " +
                "`tableName` TEXT NOT NULL, `rowKey` TEXT NOT NULL, `atMillis` INTEGER NOT NULL, `fields` TEXT NOT NULL)",
        )

        /**
         * Version 10 keeps whether a ledger is archived (docs/archived.md, copy version 5): none is yet.
         * The sync's triggers name each column they compare and are made only once, as the database
         * opens, so they go here and are made again with the new column right after
         * ([SyncTables.dropTriggers]); kept, they would never record a ledger archived on this phone.
         */
        val ADD_LEDGER_ARCHIVED = object : Migration(9, 10) {
            override fun migrate(db: SupportSQLiteDatabase) = UPGRADE_TO_10.forEach(db::execSQL)
        }

        /** What [ADD_LEDGER_ARCHIVED] runs: the column as Room's schema 10 has it, then the triggers dropped. */
        val UPGRADE_TO_10 = listOf("ALTER TABLE `Ledger` ADD COLUMN `archived` INTEGER NOT NULL DEFAULT 0") + SyncTables.dropTriggers()

        /**
         * Version 11 gives templates a name and an icon of their own: none has one yet. The triggers go
         * and are made again, as in [ADD_LEDGER_ARCHIVED], or a rename would never be sent.
         */
        val ADD_TEMPLATE_NAMES = object : Migration(10, 11) {
            override fun migrate(db: SupportSQLiteDatabase) = UPGRADE_TO_11.forEach(db::execSQL)
        }

        /** What [ADD_TEMPLATE_NAMES] runs: the columns as Room's schema 11 has them, then the triggers dropped. */
        val UPGRADE_TO_11 = listOf(
            "ALTER TABLE `BillTemplate` ADD COLUMN `name` TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE `BillTemplate` ADD COLUMN `icon` TEXT NOT NULL DEFAULT ''",
        ) + SyncTables.dropTriggers()
    }
}
