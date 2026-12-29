package com.xern.xrnwal.work

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.xern.xrnwal.MainActivity
import com.xern.xrnwal.R
import com.xern.xrnwal.WalletApp
import com.xern.xrnwal.data.Allocations
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Draft
import com.xern.xrnwal.data.NoticeSettings
import com.xern.xrnwal.data.Recorded
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.billOf
import com.xern.xrnwal.data.choices
import com.xern.xrnwal.data.hasRate
import com.xern.xrnwal.data.totals
import com.xern.xrnwal.ui.Fmt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

/** A button that records the draft, under [categoryId] or, for a transfer, none. */
data class DraftButton(val label: String, val categoryId: Long?)

/** What the notification says of the bills that wait. */
data class DraftNote(
    val title: String,
    val text: String = "",
    /** One for each draft, where there are several. */
    val lines: List<String> = emptyList(),
    /** The draft it is about, which Edit opens. 0 where there are several, or the app is locked. */
    val draftId: Long = 0,
    val buttons: List<DraftButton> = emptyList(),
    /** The newest draft in it, for knowing what was cleared and what is new. */
    val upTo: Long,
) {
    companion object {
        /**
         * The note for what came since the last one was cleared, or null for none. With a lock set it
         * counts them and says no more, as the widgets do.
         */
        fun of(s: Snapshot, settings: Settings, notices: NoticeSettings): DraftNote? {
            if (notices.notify == NoticeSettings.NOTIFY_OFF) return null
            val fresh = s.waiting.filter { it.id > notices.clearedId }
            val upTo = fresh.maxOfOrNull { it.id } ?: return null
            val count = "${fresh.size} to confirm"
            if (settings.locked) return DraftNote(count, upTo = upTo)
            val f = Fmt(settings)
            val one = fresh.singleOrNull()
                ?: return DraftNote("$count  ${s.totalOf(fresh, f)}".trim(), lines = fresh.map { s.line(it, f) }, upTo = upTo)
            val buttons = when {
                !s.hasRate(one) -> emptyList()
                one.type == BillType.TRANSFER -> listOf(DraftButton("Transfer", null))
                else -> (one.categoryId?.let(::listOf) ?: s.choices(one).take(2)).map { DraftButton(s.categoryLabel(it), it) }
            }
            return DraftNote(s.line(one, f), s.detail(one), draftId = one.id, buttons = buttons, upTo = upTo)
        }

        /** "$84  +$20": what was spent and what came in, without those whose currency has no rate. */
        fun Snapshot.totalOf(drafts: List<Draft>, f: Fmt): String {
            val totals = drafts.filter(::hasRate).map { billOf(it, ledgerId = 0) }.totals(Allocations.NONE)
            return listOfNotNull(
                f.money(totals.expense).takeIf { totals.expense != 0L },
                f.signed(totals.income).takeIf { totals.income != 0L },
            ).joinToString("  ")
        }

        /** "Sandwich Co  $15". Money in has its plus. */
        fun Snapshot.line(draft: Draft, f: Fmt): String {
            val name = draft.note.ifEmpty { accountById[draft.accountId]?.name?.trim().orEmpty() }
            val amount = if (draft.type == BillType.INCOME) f.signed(draft.amountCents, draft.currency) else f.money(draft.amountCents, draft.currency)
            return "$name  $amount".trim()
        }

        /** "Food  CommBank", as a bill's row has them. */
        fun Snapshot.detail(draft: Draft): String {
            val account = accountById[draft.accountId]?.name?.trim()
            if (draft.type == BillType.TRANSFER) {
                val other = accountById[draft.otherAccountId]?.name?.trim()
                return (if (draft.out) listOfNotNull(account, other) else listOfNotNull(other, account)).joinToString(" → ")
            }
            return listOfNotNull(draft.categoryId?.let(::categoryLabel), account.takeIf { draft.note.isNotEmpty() }).joinToString("  ")
        }
    }
}

/** The one notification of bills to confirm, and one for each bill recorded from a notice. */
object DraftNotes {
    private const val SILENT = "confirm"
    private const val SOUND = "confirm-sound"
    private const val WAITING = "waiting"
    private const val RECORDED = "recorded"
    private const val NAMED = "named"

    /** How long Undo stays after a button recorded a bill, and after a bill was recorded by itself. */
    private const val UNDO_MILLIS = 20_000L
    private const val BY_ITSELF_MILLIS = 24 * 60 * 60_000L

    /** Keeps the notification as the wallet is: a draft recorded, joined or matched anywhere changes it. */
    suspend fun follow(app: WalletApp) {
        val repo = app.repository
        combine(repo.snapshot.filter { it.ledgers.isNotEmpty() }, repo.store.settings, repo.notices.settings) { s, settings, notices ->
            Triple(DraftNote.of(s, settings, notices), notices.notify, settings.locked)
        }.distinctUntilChanged().collectLatest { (note, notify, locked) ->
            // One shown before the lock was set names its shop.
            if (locked || notify == NoticeSettings.NOTIFY_OFF) clearRecorded(app, named = true)
            if (note == null) return@collectLatest NotificationManagerCompat.from(app).cancel(WAITING, 0)
            val new = note.upTo > repo.notices.settings.value.notifiedId
            show(app, note, sound = notify == NoticeSettings.NOTIFY_SOUND, alert = new)
            if (new) repo.notices.update { it.copy(notifiedId = note.upTo) }
        }
    }

    private fun show(context: Context, note: DraftNote, sound: Boolean, alert: Boolean) {
        val builder = builder(context, sound)
            .setContentTitle(note.title)
            .setContentText(note.text.ifEmpty { note.lines.joinToString(", ").ifEmpty { null } })
            .setContentIntent(open(context, note.draftId))
            .setDeleteIntent(broadcast(context, DraftReceiver.CLEARED, note.upTo))
            .setSilent(!alert)
            // On a lock screen that hides what is private.
            .setPublicVersion(builder(context, sound).setContentTitle(note.title.takeIf { note.draftId == 0L && note.lines.isEmpty() } ?: "To confirm").build())
        if (note.lines.isNotEmpty()) {
            builder.setStyle(NotificationCompat.InboxStyle().also { style -> note.lines.take(6).forEach(style::addLine) })
        }
        note.buttons.forEach { button ->
            builder.addAction(unlockedAction("${button.label} ✓", broadcast(context, DraftReceiver.RECORD, note.draftId, button.categoryId)))
        }
        if (note.draftId != 0L) builder.addAction(0, "Edit", open(context, note.draftId))
        post(context, WAITING, 0, builder)
    }

    /** Says a bill was recorded, with Undo: a moment after a button, a day after one that recorded itself. */
    suspend fun recorded(app: WalletApp, recorded: Recorded, byItself: Boolean) {
        val settings = app.repository.store.settings.value
        val notices = app.repository.notices.settings.value
        if (notices.notify == NoticeSettings.NOTIFY_OFF) return
        val builder = builder(app, sound = byItself && notices.notify == NoticeSettings.NOTIFY_SOUND)
            .setContentText("Recorded")
            .setTimeoutAfter(if (byItself) BY_ITSELF_MILLIS else UNDO_MILLIS)
            .setAutoCancel(true)
            .setContentIntent(open(app, 0))
            .addExtras(Bundle().apply { putBoolean(NAMED, !settings.locked) })
        if (settings.locked) {
            builder.setContentTitle("1 bill")
        } else {
            // The listener may have started the app for this notice.
            val s = app.repository.snapshot.first { it.ledgers.isNotEmpty() }
            val done = recorded.before.copy(categoryId = recorded.categoryId)
            builder.setContentTitle(with(DraftNote) { s.line(done, Fmt(settings)) })
                .setContentText("Recorded  ${with(DraftNote) { s.detail(done) }}".trim())
                .setPublicVersion(builder(app, sound = false).setContentTitle("Recorded").build())
                .addAction(unlockedAction("Undo", undo(app, recorded)))
        }
        post(app, RECORDED, recorded.before.id.toInt(), builder)
    }

    fun takeBack(context: Context, draftId: Long) = NotificationManagerCompat.from(context).cancel(RECORDED, draftId.toInt())

    /** Takes away the bills shown as recorded: those that name their shop, or all. */
    fun clearRecorded(context: Context, named: Boolean = false) {
        val shown = runCatching { context.getSystemService(NotificationManager::class.java).activeNotifications }.getOrNull().orEmpty()
        shown.filter { it.tag == RECORDED && (!named || it.notification.extras.getBoolean(NAMED, true)) }
            .forEach { NotificationManagerCompat.from(context).cancel(RECORDED, it.id) }
    }

    private fun builder(context: Context, sound: Boolean): NotificationCompat.Builder {
        val channel = if (sound) {
            NotificationChannel(SOUND, "Bills to confirm, with sound", NotificationManager.IMPORTANCE_DEFAULT)
        } else {
            NotificationChannel(SILENT, "Bills to confirm", NotificationManager.IMPORTANCE_LOW)
        }
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        return NotificationCompat.Builder(context, channel.id).setSmallIcon(R.drawable.ic_notification)
    }

    /**
     * A button that changes the wallet: on a locked phone Android asks to unlock it first (Android 12 and
     * later), as anyone holding the phone can press what its lock screen shows.
     */
    private fun unlockedAction(label: String, does: PendingIntent) =
        NotificationCompat.Action.Builder(0, label, does).setAuthenticationRequired(true).build()

    @SuppressLint("MissingPermission") // Without it nothing shows, and the Bank notices page says so.
    private fun post(context: Context, tag: String, id: Int, builder: NotificationCompat.Builder) {
        val _ = runCatching { NotificationManagerCompat.from(context).notify(tag, id, builder.build()) }
    }

    /** Opens the add page with a draft in it, or Home. It waits out the lock screen, as any link does. */
    private fun open(context: Context, draftId: Long): PendingIntent = PendingIntent.getActivity(
        context, 0,
        Intent(Intent.ACTION_VIEW, Uri.parse(if (draftId == 0L) "xrnwal://home" else "xrnwal://draft/$draftId"), context, MainActivity::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    /** The address is what tells one button's intent from another's. */
    private fun broadcast(context: Context, action: String, draftId: Long, categoryId: Long? = null, extra: Intent.() -> Unit = {}): PendingIntent =
        PendingIntent.getBroadcast(
            context, 0,
            Intent(action, Uri.parse("xrnwal://draft/$draftId/${categoryId ?: 0}"), context, DraftReceiver::class.java)
                .putExtra(DraftReceiver.DRAFT, draftId).putExtra(DraftReceiver.CATEGORY, categoryId ?: 0).apply(extra),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    private fun undo(context: Context, recorded: Recorded) = broadcast(context, DraftReceiver.UNDO, recorded.before.id) {
        putExtra(DraftReceiver.BEFORE, Json.encodeToString(recorded))
    }
}

/** The notifications' buttons. */
class DraftReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as WalletApp
        val id = intent.getLongExtra(DRAFT, 0)
        val pending = goAsync()
        app.scope.launch {
            try {
                when (intent.action) {
                    RECORD -> app.repository.recordDraft(id, intent.getLongExtra(CATEGORY, 0).takeIf { it != 0L })
                        ?.let { DraftNotes.recorded(app, it, byItself = false) }
                    UNDO -> intent.getStringExtra(BEFORE)?.let { text -> runCatching { Json.decodeFromString<Recorded>(text) }.getOrNull() }?.let {
                        DraftNotes.takeBack(app, id)
                        app.repository.unrecord(it)
                    }
                    CLEARED -> app.repository.notices.update { it.copy(clearedId = maxOf(it.clearedId, id)) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // The bill still waits, and its notification with it. The message may quote the notice.
                Log.w("xrnwal", "A bill to confirm wasn't changed: ${e.javaClass.simpleName}")
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val RECORD = "com.xern.xrnwal.RECORD_DRAFT"
        const val UNDO = "com.xern.xrnwal.UNDO_DRAFT"
        const val CLEARED = "com.xern.xrnwal.CLEARED_DRAFTS"
        const val DRAFT = "draft"
        const val CATEGORY = "category"
        const val BEFORE = "before"
    }
}
