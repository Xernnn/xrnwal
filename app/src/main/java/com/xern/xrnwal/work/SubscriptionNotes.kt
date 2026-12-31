package com.xern.xrnwal.work

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.xern.xrnwal.MainActivity
import com.xern.xrnwal.R
import com.xern.xrnwal.WalletApp
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.SubscriptionFinder
import com.xern.xrnwal.domain.Dates
import com.xern.xrnwal.ui.Fmt
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import java.time.LocalDate
import java.time.LocalTime

/**
 * Notices about subscriptions (docs/next.md part 5): a tracked one charged more than the time before,
 * and a yearly one due within the week, as [SubscriptionFinder.raisedNotice] and
 * [SubscriptionFinder.dueNotice] say. Each is posted once: the keys sent are kept on this phone, pruned
 * to those still current. Switched on and off on this phone only, not in the synced settings.
 */
object SubscriptionNotes {
    private const val CHANNEL = "subscriptions"
    private const val TAG = "subscription"
    private const val PREFS = "subscriptions"
    private const val ON = "notices"
    private const val SENT = "sent"

    /** One notice: its key, which says what it is about, and its title. */
    data class Note(val key: String, val title: String)

    /** The notices [s] gives as of [today]. With the app locked they say no more than "Subscriptions". */
    fun notes(s: Snapshot, settings: Settings, today: LocalDate): List<Note> {
        val listing = SubscriptionFinder.list(SubscriptionFinder.find(s.billsInUse, today), s.subscriptions)
        val f = Fmt(settings)
        return listing.list.flatMap { shown ->
            val found = shown.found
            listOfNotNull(
                SubscriptionFinder.raisedNotice(shown, today)?.let { Note(it, "${found.name} went up to ${f.money(found.lastCents, found.currency)}") },
                SubscriptionFinder.dueNotice(shown, today)?.let { Note(it, "${found.name} is due on ${Dates.short(found.nextDue)}") },
            )
        }.map { if (settings.locked) it.copy(title = "Subscriptions") else it }
    }

    /** What to post of [current], those not [sent] yet, and what to keep as sent: the current ones only. */
    fun plan(current: List<Note>, sent: Set<String>): Pair<List<Note>, Set<String>> =
        current.filter { it.key !in sent } to current.mapTo(HashSet()) { it.key }

    /** Whether a notice posted [at] this time makes no sound: a yearly one comes within its week as the day turns, at night. */
    fun quiet(at: LocalTime): Boolean = at.hour !in 8..21

    private fun prefs(context: Context): SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** On unless switched off on this phone. */
    fun enabled(prefs: SharedPreferences): Boolean = prefs.getBoolean(ON, true)
    fun enabled(context: Context): Boolean = enabled(prefs(context))
    fun setEnabled(context: Context, on: Boolean) = prefs(context).edit().putBoolean(ON, on).apply()

    /**
     * Posts what is new in [s] as of [today] and forgets what no longer is. Called as the wallet changes
     * and from [RecurringWorker], which runs as the days pass.
     */
    @Synchronized
    fun check(context: Context, s: Snapshot, settings: Settings, today: LocalDate = LocalDate.now()) {
        val prefs = prefs(context)
        if (!enabled(prefs)) return
        val (post, keep) = plan(notes(s, settings, today), prefs.getStringSet(SENT, emptySet()).orEmpty().toSet())
        post.forEach { show(context, it) }
        prefs.edit().putStringSet(SENT, keep).apply()
    }

    /** Checks as the bills, the decisions or the lock change. */
    suspend fun follow(app: WalletApp) {
        val repo = app.repository
        combine(repo.snapshot.filter { it.ledgers.isNotEmpty() }, repo.store.settings) { s, settings -> Triple(s.billsInUse, s.subscriptions, settings.locked) to (s to settings) }
            .distinctUntilChanged { a, b -> a.first == b.first }
            .collect { (_, pair) -> check(app, pair.first, pair.second) }
    }

    /** From the worker: the wallet as it stands, once loaded. */
    suspend fun checkNow(app: WalletApp) {
        val repo = app.repository
        val s = withTimeoutOrNull(10_000) { repo.snapshot.first { it.ledgers.isNotEmpty() } } ?: return
        check(app, s, repo.store.settings.value)
    }

    private fun show(context: Context, note: Note) {
        val channel = NotificationChannel(CHANNEL, "Subscriptions", NotificationManager.IMPORTANCE_DEFAULT)
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        val open = PendingIntent.getActivity(
            context, 0,
            Intent(Intent.ACTION_VIEW, Uri.parse("xrnwal://subscriptions"), context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(note.title)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setSilent(quiet(LocalTime.now()))
            .setPublicVersion(NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_notification).setContentTitle("Subscriptions").build())
        post(context, note.key.hashCode(), builder)
    }

    @SuppressLint("MissingPermission") // Without it nothing shows.
    private fun post(context: Context, id: Int, builder: NotificationCompat.Builder) {
        val _ = runCatching { NotificationManagerCompat.from(context).notify(TAG, id, builder.build()) }
    }
}
