package com.xern.xrnwal.work

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Resources
import android.os.Build
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import com.xern.xrnwal.BuildConfig
import com.xern.xrnwal.WalletApp
import com.xern.xrnwal.data.BankNotice
import com.xern.xrnwal.data.NoticeSettings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The banks' notifications, read into bills to confirm. Another app's is dropped by its name, before its
 * text is looked at. See `docs/bank-notices.md`.
 */
class NoticeListener : NotificationListenerService() {
    private val wallet get() = application as WalletApp

    /** After a restart, what came meanwhile may still hang in the shade. What was read before is known again. */
    override fun onListenerConnected() {
        runCatching { activeNotifications }.getOrNull().orEmpty().sortedBy { it.postTime }.forEach(::hear)
    }

    /** HyperOS unbinds a listener at will; asked for at once, it's bound again. */
    override fun onListenerDisconnected() {
        val _ = runCatching { requestRebind(component(this)) }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) = hear(sbn)

    private fun hear(sbn: StatusBarNotification) {
        val store = wallet.repository.notices
        val app = appOf(sbn.packageName, sbn.tag, BuildConfig.DEBUG)
        val n = sbn.notification
        val notice = noticeOf(store.settings.value, app, n.flags, sbn.postTime, n.`when`) { wordsOf(n) } ?: return
        if (isRedacted(notice.text)) {
            store.update { it.copy(hiddenAtMillis = maxOf(it.hiddenAtMillis, notice.atMillis)) }
            return
        }
        store.update { it.copy(readAtMillis = maxOf(it.readAtMillis, notice.atMillis)) }
        wallet.scope.launch {
            try {
                wallet.repository.take(notice)?.recorded?.let { DraftNotes.recorded(wallet, it, byItself = true) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // One that can't be read must not stop the app: the listener would meet it again at each start.
                // Its message may quote the notice, so only its kind is logged.
                Log.w("xrnwal", "A bank notice wasn't read: ${e.javaClass.simpleName}")
            }
        }
    }

    companion object {
        private const val SHELL = "com.android.shell"

        /** How old a notification's own time may be. Some apps leave it at 0, or give one that means something else. */
        private const val OLDEST_STAMP_MILLIS = 7 * 24 * 60 * 60_000L
        private const val CLOCK_MILLIS = 60_000L

        fun component(context: Context) = ComponentName(context, NoticeListener::class.java)

        /**
         * The app a notification is taken as from. In a debug build one posted with
         * `adb shell cmd notification post -t <title> <package> <text>` is the named package's.
         */
        fun appOf(packageName: String, tag: String?, debug: Boolean): String =
            if (debug && packageName == SHELL && tag != null) tag else packageName

        /**
         * A posted notification as the reader takes it, or null for one it has no business with. [words]
         * gives its title and text, and is asked only once the app is known to be switched on.
         */
        fun noticeOf(settings: NoticeSettings, app: String, flags: Int, postedAt: Long, stamp: Long, words: () -> Pair<String, String>): BankNotice? {
            if (!settings.reads(app)) return null
            // What stays up isn't a purchase, and a group's summary only repeats those under it.
            if (flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_FOREGROUND_SERVICE or Notification.FLAG_GROUP_SUMMARY) != 0) return null
            val (title, text) = words()
            if (title.isBlank() && text.isBlank()) return null
            val own = stamp.takeIf { it in postedAt - OLDEST_STAMP_MILLIS..postedAt + CLOCK_MILLIS }
            return BankNotice(app, title, text, own ?: postedAt, own ?: postedAt)
        }

        private fun wordsOf(n: Notification): Pair<String, String> {
            fun text(key: String) = n.extras.getCharSequence(key)?.toString().orEmpty()
            // The text it opens up to, where that says more.
            return text(Notification.EXTRA_TITLE) to listOf(text(Notification.EXTRA_TEXT), text(Notification.EXTRA_BIG_TEXT)).maxBy { it.length }
        }

        /** What Android puts in place of a text it takes for a one-time code, in the phone's language. */
        private val redacted: String? by lazy {
            val system = Resources.getSystem()
            @Suppress("DiscouragedApi") // Android's own string, which has no name in its API
            val id = system.getIdentifier("redacted_notification_message", "string", "android")
            if (id == 0) null else runCatching { system.getString(id).trim() }.getOrNull()
        }

        private fun isRedacted(text: String): Boolean = text.isNotBlank() && text.trim() == redacted

        /** Whether the owner gave xrnwal Notification access. */
        fun allowed(context: Context): Boolean = context.packageName in NotificationManagerCompat.getEnabledListenerPackages(context)

        /** The switch for it: xrnwal's own page from Android 11, the list of apps before that. */
        fun openAccess(context: Context) {
            val own = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component(context).flattenToString())
                .takeIf { Build.VERSION.SDK_INT >= Build.VERSION_CODES.R }
            OemAutostart.start(context, listOfNotNull(own, Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)))
        }
    }
}
