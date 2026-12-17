package com.xern.xrnwal.data

import android.content.Context
import android.content.SharedPreferences
import com.xern.xrnwal.domain.Belonging
import com.xern.xrnwal.domain.DecimalMode
import com.xern.xrnwal.domain.MoneyFormat
import com.xern.xrnwal.domain.PeriodRules
import com.xern.xrnwal.domain.SeparatorStyle
import com.xern.xrnwal.domain.WeekendRule
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import java.time.DayOfWeek
import java.time.YearMonth

/** A ledger choice meaning every ledger at once. */
const val ALL_LEDGERS = 0L

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class Settings(
    val nickname: String = "Me",
    val avatar: String = "🦊",
    val themeMode: Int = THEME_DARK,
    val accent: Int = 0,
    val activeLedger: Long = ALL_LEDGERS,
    val baseCurrency: String = "AUD",
    val budgetEnabled: Boolean = true,
    val showTagsOnCard: Boolean = true,
    val checklistOnHome: Boolean = true,
    val startDay: Int = 1,
    val weekendRule: Int = 0,
    val belonging: Int = 0,
    val carryover: Boolean = true,
    val showBaseSymbol: Boolean = true,
    val separators: Int = SeparatorStyle.DOT_COMMA.ordinal,
    val decimals: Int = DecimalMode.ADAPTIVE.ordinal,
    val firstDayOfWeek: Int = 1,
    val cardStyle: Int = 1,
    val noteSuggestions: Boolean = false,
    val showAccountOnCard: Boolean = true,
    val expenseColor: Long = DEFAULT_EXPENSE,
    val incomeColor: Long = DEFAULT_INCOME,
    val expenseArrowColor: Long = DEFAULT_EXPENSE,
    val incomeArrowColor: Long = DEFAULT_INCOME,
    val arrowsReversed: Boolean = false,
    val includeFuture: Boolean = true,
    val hapticsOn: Boolean = true,
    val welcomeSeen: Boolean = false,
    val hapticStrength: Int = 1,
    val hideAmounts: Boolean = false,
    /** See [LockSecret]. */
    val pinHash: String? = null,
    val patternHash: String? = null,
    /** The salt of a PIN or pattern kept the way earlier builds did. */
    val lockSalt: String = "",
    val biometric: Boolean = false,
    /** The PIN's digits, so the lock screen tries it as the last is typed. Earlier builds' PINs had 4. */
    val pinLength: Int = AppLock.PIN_MIN,
    /** Wrong PINs and patterns in a row, and when the last was. See [AppLock.waitLeft]. */
    val unlockMisses: Int = 0,
    val lastMissAt: Long = 0,
    val ratesUpdatedAt: Long = 0,
    /**
     * Reports' trend chart scrolled sideways, a readable width per point, rather than fitted to the
     * card with every point showing, which it is until this is chosen. 0.5.2 kept the opposite,
     * trendFit, and wrote it down whether or not it had been chosen, so it is read no more.
     */
    val trendScroll: Boolean = false,
    /** The account of the expense or income recorded last, which a new bill starts on. */
    val lastAccountId: Long? = null,
    /**
     * The ledger Home showed ([activeLedger]) when this phone last sent a change to the server, for
     * xrnhub to count what Home counts. Unlike [activeLedger] it is in the server's copy, taken from
     * it with the rest, and set only as a change goes up ([sharingHomeLedger]), so a switch of
     * ledger alone sends nothing. Older apps ignore it, as they ignore any setting they lack.
     */
    val homeLedger: Long = ALL_LEDGERS,
    /**
     * Rollover: the accounting month, as "2026-12", from which each month's rest of the monthly budget
     * carries into the next, or an overspend comes off it ([Stats.carried]). Null while it is off, as it
     * is until switched on. Synced with the other settings, and left out while off, so a wallet
     * without rollover writes the same copy as before it and an update alone sends nothing. Older apps
     * ignore it, as they ignore any setting they lack, and count each month alone.
     */
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val rolloverFrom: String? = null,
    /** The month, 1 to 12, a financial year starts in (docs/next.md part 4): July, as in Australia. */
    val fyStartMonth: Int = 7,
    /** Rates update by themselves each day, from the server (docs/next.md part 2). */
    val ratesAuto: Boolean = true,
    /**
     * The currencies whose rate was typed by hand, as "USD,VND": the daily update leaves them as they
     * are until automatic is chosen again for each. Empty while there are none.
     */
    val ratesManual: String = "",
) {
    /** [ratesManual] as codes. */
    val manualRates: Set<String>
        get() = ratesManual.split(',').map { it.trim() }.filter { it.isNotEmpty() }.toSet()

    /** [rolloverFrom] as a month, or null while rollover is off. One that can't be read counts as off. */
    val rolloverMonth: YearMonth?
        get() = rolloverFrom?.let { runCatching { YearMonth.parse(it) }.getOrNull() }

    val moneyFormat: MoneyFormat
        get() = MoneyFormat(SeparatorStyle.entries[separators], DecimalMode.entries[decimals])

    val periodRules: PeriodRules
        get() = PeriodRules(
            startDay = startDay,
            weekend = WeekendRule.entries[weekendRule],
            belonging = Belonging.entries[belonging],
            firstDayOfWeek = DayOfWeek.of(firstDayOfWeek),
            fyStartMonth = fyStartMonth,
        )

    val locked: Boolean get() = pinHash != null || patternHash != null || biometric

    /**
     * After [bill] is saved: a new expense or income on an account makes that account the next new
     * bill's. An edit, a transfer or a bill on no account leaves the choice as it was.
     */
    fun recorded(bill: Bill, new: Boolean): Settings =
        if (new && bill.type != BillType.TRANSFER && bill.accountId != null) copy(lastAccountId = bill.accountId) else this

    /**
     * What here this app can't work with, or null. Each is looked up as the app opens, so one out of
     * range, from a backup file or server copy edited by hand, closed it on every launch.
     */
    fun problem(): String? = when {
        separators !in SeparatorStyle.entries.indices -> "its Thousands Separator is $separators, which this app doesn't have"
        decimals !in DecimalMode.entries.indices -> "its Decimal places is $decimals, which this app doesn't have"
        weekendRule !in WeekendRule.entries.indices -> "its On weekends is $weekendRule, which this app doesn't have"
        belonging !in Belonging.entries.indices -> "its Belonging month is $belonging, which this app doesn't have"
        firstDayOfWeek !in 1..7 -> "its first day of the week is $firstDayOfWeek, not 1 to 7"
        startDay !in 1..31 -> "its Start of Month is day $startDay"
        fyStartMonth !in 1..12 -> "its financial year starts in month $fyStartMonth"
        !MANUAL_RATES.matches(ratesManual) -> "its hand-typed rates are \"$ratesManual\", which isn't a list of currencies"
        else -> null
    }

    /** The app lock belongs to this phone. It is never sent to the home server or put in a backup file. */
    fun withoutLock(): Settings = withLockOf(Settings())

    fun withLockOf(other: Settings): Settings = copy(
        pinHash = other.pinHash,
        patternHash = other.patternHash,
        lockSalt = other.lockSalt,
        biometric = other.biometric,
        pinLength = other.pinLength,
        unlockMisses = other.unlockMisses,
        lastMissAt = other.lastMissAt,
    )

    /**
     * How this phone is looking at the wallet: the ledger shown, amounts hidden, the trend scrolled,
     * and the account a new bill starts on. They belong to the phone like the lock: synced, every
     * ledger switch or tap on the eye changed the server's copy, so the next sync sent up a whole
     * new one and took a place among its kept copies, and taking the server's copy changed this
     * phone's view.
     */
    fun withViewOf(other: Settings): Settings = copy(
        activeLedger = other.activeLedger,
        hideAmounts = other.hideAmounts,
        trendScroll = other.trendScroll,
        lastAccountId = other.lastAccountId,
    )

    /** Before a change goes up to the server: its copy names the ledger Home shows now. */
    fun sharingHomeLedger(): Settings = copy(homeLedger = activeLedger)

    companion object {
        const val THEME_LIGHT = 0
        const val THEME_DARK = 1
        const val THEME_SYSTEM = 2
        const val DEFAULT_EXPENSE = 0xFFFF3B30
        const val DEFAULT_INCOME = 0xFF00D639

        /** [ratesManual]: nothing, or codes of capitals and digits between commas. */
        val MANUAL_RATES = Regex("([A-Z0-9]+(,[A-Z0-9]+)*)?")
    }
}

/**
 * Keeps the settings, and which of the copy's keys changed here and wait to be sent ([SyncSettings]):
 * every [update] that changes what [export] holds marks those keys with when, as the triggers mark the
 * tables' rows ([SyncTables.triggers]). Settings from the server or a backup mark nothing.
 */
class SettingsStore(private val prefs: SharedPreferences, private val clock: () -> Long = System::currentTimeMillis) : SyncSettings {
    constructor(context: Context) : this(context.getSharedPreferences("settings", Context.MODE_PRIVATE))

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val state = MutableStateFlow(load())
    private val waitingKeys = MutableStateFlow(loadWaiting())

    val settings: StateFlow<Settings> = state

    /** The keys of [export] changed here and not sent yet, with when each last changed. */
    val waiting: StateFlow<Map<String, Long>> = waitingKeys

    private fun load(): Settings = prefs.getString(KEY, null)
        ?.let { runCatching { json.decodeFromString<Settings>(it) }.getOrNull() }
        ?: Settings()

    private fun loadWaiting(): Map<String, Long> = prefs.getString(WAITING, null)
        ?.let { text -> runCatching { json.decodeFromString<Map<String, Long>>(text) }.getOrNull() }
        .orEmpty()

    /** What [export] holds of [settings], key by key. */
    private fun shared(settings: Settings): JsonObject = json.encodeToJsonElement(Settings.serializer(), settings.withoutLock().withViewOf(Settings())) as JsonObject

    @Synchronized
    fun update(change: (Settings) -> Settings) {
        val before = state.value
        val next = change(before)
        val was = shared(before)
        val now = shared(next)
        val changed = (was.keys + now.keys).filter { was[it] != now[it] }
        val at = clock()
        save(next, if (changed.isEmpty()) waitingKeys.value else waitingKeys.value + changed.associateWith { at })
    }

    /** Keeps [next], and [waiting] as the keys still to send. */
    private fun save(next: Settings, waiting: Map<String, Long>) {
        state.value = next
        waitingKeys.value = waiting
        prefs.edit()
            .putString(KEY, json.encodeToString(next))
            .putString(WAITING, json.encodeToString(waiting).takeIf { waiting.isNotEmpty() })
            .apply()
    }

    /**
     * What a backup file and the server's copy hold: everything but the app lock and the view
     * ([Settings.withViewOf]), which belong to this phone. The ledger Home showed when a change last
     * went up is in it, as [Settings.homeLedger].
     */
    override fun export(): String = json.encodeToString(state.value.withoutLock().withViewOf(Settings()))

    /**
     * Takes settings from a backup file or the server's copy, keeping this phone's own app lock and
     * view. It replaces them whole, so nothing changed here waits to be sent any more.
     */
    @Synchronized
    fun restore(text: String) {
        val restored = json.decodeFromString<Settings>(text)
        val here = state.value
        save(restored.withLockOf(here).withViewOf(here), emptyMap())
    }

    /** See [Settings.sharingHomeLedger]. True when that changed what [export] holds. */
    fun shareHomeLedger(): Boolean {
        val before = state.value.homeLedger
        update { it.sharingHomeLedger() }
        return state.value.homeLedger != before
    }

    override fun waiting(): Map<String, Long> = waitingKeys.value

    override fun values(keys: Collection<String>): Map<String, JsonElement> {
        val now = shared(state.value)
        return keys.associateWith { now[it] ?: JsonNull }
    }

    @Synchronized
    override fun sent(sent: Map<String, Long>) {
        if (sent.isEmpty()) return
        val left = waitingKeys.value.filter { (key, at) -> sent[key].let { it == null || at > it } }
        if (left != waitingKeys.value) save(state.value, left)
    }

    /** [values] put over what [export] holds, JsonNull taking a key out, as Settings; keys [kept] stay as they are here. */
    private fun withValues(values: Map<String, JsonElement>, kept: Set<String>): Settings {
        val now = shared(state.value)
        val merged = now.toMutableMap()
        for ((key, value) in values) {
            if (key in kept) continue
            if (value is JsonNull) merged.remove(key) else merged[key] = value
        }
        val taken = try {
            json.decodeFromJsonElement(Settings.serializer(), JsonObject(merged))
        } catch (_: IllegalArgumentException) {
            throw UnusableBackup("its settings can't be read")
        }
        taken.problem()?.let { throw UnusableBackup(it) }
        val here = state.value
        return taken.withLockOf(here).withViewOf(here)
    }

    override fun check(values: Map<String, JsonElement>) {
        if (values.isNotEmpty()) withValues(values, waitingKeys.value.keys)
    }

    @Synchronized
    override fun take(values: Map<String, JsonElement>) {
        if (values.isEmpty()) return
        save(withValues(values, waitingKeys.value.keys), waitingKeys.value)
    }

    @Synchronized
    override fun replace(text: String, keepWaiting: Boolean) {
        val copy = try {
            json.parseToJsonElement(text) as JsonObject
        } catch (_: Exception) {
            throw UnusableBackup("its settings can't be read")
        }
        val kept = if (keepWaiting) waitingKeys.value else emptyMap()
        // Every key the copy lacks takes its default, as a copy read whole does.
        val defaults = shared(Settings()).mapValues { JsonNull as JsonElement }
        save(withValues(defaults + copy, kept.keys), kept)
    }

    override fun beforeSending() {
        shareHomeLedger()
    }

    @Synchronized
    override fun changedSince(text: String) {
        // Read as a copy is: a key the copy lacks has its default.
        val base = runCatching { json.decodeFromString<Settings>(text) }.getOrNull() ?: return
        val was = shared(base)
        val now = shared(state.value)
        val changed = (was.keys + now.keys).filter { was[it] != now[it] }
        if (changed.isEmpty()) return
        val at = clock()
        save(state.value, waitingKeys.value + changed.associateWith { at })
    }

    private companion object {
        const val KEY = "settings"
        const val WAITING = "syncWaiting"
    }
}
