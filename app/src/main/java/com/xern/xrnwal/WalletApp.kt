package com.xern.xrnwal

import android.app.Activity
import android.app.Application
import android.os.Bundle
import com.xern.xrnwal.data.AppDatabase
import com.xern.xrnwal.data.NoticeStore
import com.xern.xrnwal.data.Repository
import com.xern.xrnwal.data.SettingsStore
import com.xern.xrnwal.data.SyncManager
import com.xern.xrnwal.data.answersSome
import com.xern.xrnwal.work.DraftNotes
import com.xern.xrnwal.work.RecurringWorker
import com.xern.xrnwal.work.Reminders
import com.xern.xrnwal.work.TemplateShortcuts
import com.xern.xrnwal.work.WalletWidgets
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch

private const val WIDGET_REFRESH_DELAY_MILLIS = 1_000L

class WalletApp : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val repository: Repository by lazy {
        Repository(this, AppDatabase.build(this), SettingsStore(this), NoticeStore(this), scope)
    }

    val sync: SyncManager by lazy { SyncManager(this, repository, scope) }

    @OptIn(FlowPreview::class)
    override fun onCreate() {
        super.onCreate()
        // Widgets draw times too, sometimes before any page has opened.
        com.xern.xrnwal.domain.Dates.use24Hour = android.text.format.DateFormat.is24HourFormat(this)
        scope.launch {
            repository.seedIfEmpty()
            repository.runRecurring()
            // Alarms go when the app is force-stopped, as some phones do to apps swiped away.
            Reminders.scheduleAll(this@WalletApp, repository.dao.remindersNow())
        }
        // The bills drafted from banks' notices: what has had its time goes, and one typed by hand, synced or
        // recorded by a rule meanwhile closes its draft.
        scope.launch {
            repository.expireDrafts()
            repository.snapshot.filter { it.waiting.isNotEmpty() }
                .distinctUntilChangedBy { Triple(it.billsInUse, it.recurringInUse, it.waiting) }
                .collectLatest { if (it.answersSome()) repository.closeAnswered() }
        }
        scope.launch { DraftNotes.follow(this@WalletApp) }
        scope.launch { com.xern.xrnwal.work.SubscriptionNotes.follow(this@WalletApp) }
        // As the app starts, before a deleted bill's Undo can be on offer, and between syncs.
        scope.launch { sync.unlessSyncing { repository.sweepPhotos() } }
        RecurringWorker.schedule(this)
        sync.start()
        // The sync listens for other devices' changes while a page of the app is on screen.
        registerActivityLifecycleCallbacks(
            object : ActivityLifecycleCallbacks {
                private var started = 0

                override fun onActivityStarted(activity: Activity) {
                    if (started++ == 0) sync.setInFront(true)
                }

                override fun onActivityStopped(activity: Activity) {
                    if (--started == 0) sync.setInFront(false)
                }

                override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
                override fun onActivityResumed(activity: Activity) = Unit
                override fun onActivityPaused(activity: Activity) = Unit
                override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
                override fun onActivityDestroyed(activity: Activity) = Unit
            },
        )
        scope.launch {
            // Settings count as well as data, so a newly set app lock hides the figures straight away.
            combine(repository.snapshot, repository.store.settings) { _, _ -> }
                .debounce(WIDGET_REFRESH_DELAY_MILLIS)
                .collectLatest { WalletWidgets.update(this@WalletApp) }
        }
        scope.launch {
            // Once the wallet has loaded, so the menu isn't emptied for a moment at each start.
            combine(repository.snapshot.filter { it.ledgers.isNotEmpty() }, repository.store.settings) { snapshot, settings ->
                snapshot to settings.locked
            }
                .distinctUntilChangedBy { (snapshot, locked) -> Triple(snapshot.templates, snapshot.categories, snapshot.accounts) to locked }
                .collectLatest { (snapshot, locked) -> TemplateShortcuts.publish(this@WalletApp, snapshot, locked) }
        }
    }
}
