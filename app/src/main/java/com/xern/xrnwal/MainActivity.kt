package com.xern.xrnwal

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Parcelable
import android.os.SystemClock
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.IntentCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import com.xern.xrnwal.ui.WalletRoot
import com.xern.xrnwal.ui.isLink
import com.xern.xrnwal.work.TemplateShortcuts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

class MainActivity : FragmentActivity() {
    /** True until the lock screen is passed. Ignored when no lock is set. */
    var locked by mutableStateOf(true)
        private set

    /** Bumped each time another app shares a file here, so the import screen can open. */
    var inboxRevision by mutableIntStateOf(0)
        private set

    /** Bumped each time a widget's add button is pressed, so the new bill page can open. */
    var addBillRevision by mutableIntStateOf(0)
        private set

    /** The template a launcher shortcut opened the new bill page with, or 0. */
    var addBillTemplate = 0L
        private set

    /** The xrnwal: address the app was opened with, until [linkFollowed]: it waits out the lock screen. */
    var link by mutableStateOf<String?>(null)
        private set

    private var stoppedAt = 0L

    /**
     * Told when the app is come back to after more than a minute away, as the lock asks again: it opens
     * as anew, Home on the default ledger (docs/default-ledger.md). Set by the pages while they are up.
     */
    var onOpenedAnew: (() -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        hideFromRecentsWhileLocked()
        // A recreated activity gets its old intent again, which must not repeat the action.
        if (savedInstanceState == null) receive(intent)
        setContent { WalletRoot(this) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        receive(intent)
    }

    override fun onStart() {
        super.onStart()
        com.xern.xrnwal.domain.Dates.use24Hour = android.text.format.DateFormat.is24HourFormat(this)
        // Today's exchange rates, once on each day the app is used (Repository.updateRates), after the
        // sync that opening starts has had a moment to bring the other device's; and the days the
        // holdings are valued at (Rates.ensureHoldings).
        (application as WalletApp).let { app ->
            app.scope.launch {
                kotlinx.coroutines.delay(RATES_AFTER_MILLIS)
                app.repository.updateRates()
                app.repository.rates.ensureHoldings(app.repository.snapshot.value, java.time.LocalDate.now())
            }
        }
        if (awayLongEnough(stoppedAt, SystemClock.elapsedRealtime())) {
            locked = true
            onOpenedAnew?.invoke()
        }
    }

    override fun onStop() {
        super.onStop()
        stoppedAt = SystemClock.elapsedRealtime()
    }

    fun unlock() {
        locked = false
    }

    fun linkFollowed() {
        link = null
    }

    /**
     * Recents sits outside the lock screen, so with a lock set it must not keep a picture of these pages.
     * Android 13 can leave out just that picture. Older versions can only block all screenshots.
     */
    private fun hideFromRecentsWhileLocked() {
        val settings = (application as WalletApp).repository.store.settings
        lifecycleScope.launch {
            settings.map { it.locked }.distinctUntilChanged().collect { lockSet ->
                when {
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> setRecentsScreenshotEnabled(!lockSet)
                    lockSet -> window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                    else -> window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                }
            }
        }
    }

    /** Keeps a shared file byte for byte, so nothing is lost before the user reviews the import. */
    private fun receive(intent: Intent?) {
        // Opened any other way, a link still waiting behind the lock is dropped. Recents can hand over the
        // intent the app was first started with, which was followed then.
        val fromRecents = intent != null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        link = intent?.takeIf { it.action == Intent.ACTION_VIEW && !fromRecents }?.dataString?.takeIf(::isLink)
        if (intent?.action == ACTION_ADD_BILL) {
            addBillTemplate = intent.getLongExtra(TemplateShortcuts.EXTRA_TEMPLATE, 0L)
            if (addBillTemplate != 0L) TemplateShortcuts.used(this, addBillTemplate)
            addBillRevision++
        }
        if (intent?.action != Intent.ACTION_SEND) return
        val uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Parcelable::class.java) as? Uri ?: return
        lifecycleScope.launch {
            val saved = withContext(Dispatchers.IO) {
                runCatching {
                    val folder = File(filesDir, "inbox").apply { mkdirs() }
                    contentResolver.openInputStream(uri)?.use { input ->
                        File(folder, "received.csv").outputStream().use { input.copyTo(it) }
                    } != null
                }.getOrDefault(false)
            }
            if (saved) {
                inboxRevision++
            } else {
                Toast.makeText(this@MainActivity, "Could not read the shared file", Toast.LENGTH_LONG).show()
            }
        }
    }

    companion object {
        const val ACTION_ADD_BILL = "com.xern.xrnwal.ADD_BILL"
        private const val RATES_AFTER_MILLIS = 5_000L
    }
}

private const val RELOCK_AFTER_MILLIS = 60_000L

/**
 * Whether the app, stopped at [stoppedAt] (elapsed realtime, 0 before it ever was), is opened anew at
 * [now]: come back to after more than a minute away. The lock asks again then, and Home goes back to
 * the default ledger (docs/default-ledger.md).
 */
fun awayLongEnough(stoppedAt: Long, now: Long): Boolean = stoppedAt != 0L && now - stoppedAt > RELOCK_AFTER_MILLIS
