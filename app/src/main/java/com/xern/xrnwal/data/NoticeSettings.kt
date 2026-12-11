package com.xern.xrnwal.data

import android.content.Context
import android.content.SharedPreferences
import com.xern.xrnwal.domain.NoticeApp
import com.xern.xrnwal.domain.NoticeReader
import com.xern.xrnwal.domain.ShopName
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** An app whose notices are read while [on], and the account its money moves in. [name] is the phone's for it. */
@Serializable
data class AppChoice(val on: Boolean = true, val accountId: Long? = null, val name: String = "")

/**
 * The Bank notices page. It belongs to this phone, like the app lock, as the banks' apps do: it is in
 * no backup file and no server copy.
 */
@Serializable
data class NoticeSettings(
    /** By package. An app missing here is never read. */
    val apps: Map<String, AppChoice> = emptyMap(),
    /** The account of each card, by its last digits. Null for one a notice named that has none yet. */
    val cards: Map<String, Long?> = emptyMap(),
    val notify: Int = NOTIFY_SILENT,
    /** When a notice of one of [apps] was last read, or 0. */
    val readAtMillis: Long = 0,
    /** When Android last hid the text of one, taking it for a one-time code, or 0. */
    val hiddenAtMillis: Long = 0,
    /** The newest draft the notification rang for, and the newest one seen or cleared: later ones show again. */
    val notifiedId: Long = 0,
    val clearedId: Long = 0,
    /** The newest notice under Not read when that page was last open. Home counts the later ones. */
    val unreadSeenId: Long = 0,
) {
    fun reads(app: String): Boolean = apps[app]?.on == true

    fun appOf(app: String): NoticeApp = NoticeApp.of(app, apps[app]?.name?.ifEmpty { null } ?: app)

    /** Whose money a notice of [app] is about: the card's account where it names one that has one. */
    fun accountFor(app: String, card: String): Long? = cards[card] ?: apps[app]?.accountId

    /** With the account a bill was recorded on for [draft], where its card or app had none, or one that is [gone]. */
    fun learned(draft: Draft, accountId: Long?, gone: (Long) -> Boolean = { false }): NoticeSettings {
        val app = draft.apps.substringBefore(',')
        fun free(account: Long?) = account == null || gone(account)
        return when {
            accountId == null || draft.accountId != null -> this
            draft.card.isNotEmpty() -> if (free(cards[draft.card])) copy(cards = cards + (draft.card to accountId)) else this
            NoticeApp.of(app).purchasesOnly -> this
            else -> apps[app]?.takeIf { free(it.accountId) }?.let { copy(apps = apps + (app to it.copy(accountId = accountId))) } ?: this
        }
    }

    /** With the account of [draft]'s card, once the bank told of the purchase Google Wallet named that card for. */
    fun joined(draft: Draft): NoticeSettings {
        val account = draft.accountId
        val banks = draft.apps.split(',').any { !NoticeApp.of(it).purchasesOnly && apps[it]?.accountId == account }
        return if (account == null || !banks || draft.card.isEmpty() || cards[draft.card] != null) this else copy(cards = cards + (draft.card to account))
    }

    /** Without what [learned] took from [draft], for Undo. */
    fun forgot(draft: Draft, accountId: Long): NoticeSettings {
        val app = draft.apps.substringBefore(',')
        if (draft.card.isNotEmpty()) return if (cards[draft.card] == accountId) copy(cards = cards + (draft.card to null)) else this
        return apps[app]?.takeIf { it.accountId == accountId }?.let { copy(apps = apps + (app to it.copy(accountId = null))) } ?: this
    }

    companion object {
        const val NOTIFY_OFF = 0
        const val NOTIFY_SILENT = 1
        const val NOTIFY_SOUND = 2
    }
}

class NoticeStore(private val prefs: SharedPreferences) {
    constructor(context: Context) : this(context.getSharedPreferences("notices", Context.MODE_PRIVATE))

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val state = MutableStateFlow(load())

    val settings: StateFlow<NoticeSettings> = state

    private fun load(): NoticeSettings = prefs.getString(KEY, null)
        ?.let { runCatching { json.decodeFromString<NoticeSettings>(it) }.getOrNull() }
        ?: NoticeSettings()

    @Synchronized
    fun update(change: (NoticeSettings) -> NoticeSettings) {
        val next = change(state.value)
        if (next == state.value) return
        state.value = next
        prefs.edit().putString(KEY, json.encodeToString(next)).apply()
    }

    private companion object {
        const val KEY = "notices"
    }
}

/**
 * The open account that goes by the name of [app]: "CommBank" or "CommBank Everyday" for CommBank, the
 * shorter name first. None for Google Wallet, whose purchases go by their card.
 */
fun Snapshot.accountNamed(app: NoticeApp): Account? {
    if (app.purchasesOnly) return null
    val names = (app.otherNames + app.name).map(ShopName::key)
    return accounts.filter { account -> !account.archived && names.any { it in ShopName.key(account.name) } }.minByOrNull { it.name.length }
}

/** The account a new card belongs to, where the notice says so: "A$12.50 with CommBank Debit •••• 1234". */
fun Snapshot.accountOfCard(text: String): Account? {
    val card = NoticeReader.fold(text).substringAfter(" with ", "").filter { it.isLetterOrDigit() }
    return accounts.filter { !it.archived && ShopName.key(it.name).let { name -> name.length > 2 && name in card } }.maxByOrNull { it.name.length }
}
