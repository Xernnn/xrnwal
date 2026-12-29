package com.xern.xrnwal.data

import android.content.Context
import android.os.Build
import com.xern.xrnwal.BuildConfig
import com.xern.xrnwal.work.SyncWorker
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File

data class SyncStatus(
    val address: String? = null,
    val user: String = "",
    val auto: Boolean = true,
    val photos: Boolean = true,
    val running: Boolean = false,
    val syncedAt: Long = 0,
    val error: String? = null,
    /** The server turned the saved login down: nothing is sent until the password is entered again. */
    val signInAgain: Boolean = false,
    /** The saved login is a device login, not the password. */
    val device: Boolean = false,
) {
    val connected: Boolean get() = address != null
}

/**
 * Runs the sync for the app ([ChangeSync]): one step at a time, about a second after anything changes,
 * listening for other devices' changes while the app is in front, and reporting to the screen.
 */
class SyncManager(context: Context, private val repo: Repository, private val scope: CoroutineScope) {
    private val app = context.applicationContext
    private val store = SyncStore(app)
    private val lock = Mutex()
    private var login: ServerLogin? = store.login()
    @Volatile private var connecting = false
    private var listening: Job? = null

    private val state = MutableStateFlow(
        SyncStatus(
            store.address(),
            store.user(),
            store.auto,
            store.photos,
            syncedAt = store.load().syncedAt,
            signInAgain = mustSignIn(),
            device = login?.token != null,
        ),
    )
    val status: StateFlow<SyncStatus> = state

    private val hooks = object : SyncHooks {
        override suspend fun landed(goneBills: Map<Long, Bill>, reminders: Set<Long>) = repo.landed(goneBills, reminders)
    }

    val autoSyncing: Boolean get() = store.connected && store.auto

    /** Turned down by the server, or lost with the keystore's key: unless it opens later ([signedIn]), it is asked for. */
    private fun mustSignIn(): Boolean = store.refusal?.signInAgain == true || (store.connected && login == null)

    /** The saved login, asked for again where the keystore didn't give it before. */
    private fun signedIn(): ServerLogin? = login ?: store.login()?.also { found ->
        login = found
        state.update { it.copy(signInAgain = mustSignIn(), device = found.token != null) }
    }

    /** Whether an activity of the app is on screen. */
    private val inFront = MutableStateFlow(false)

    /** Sends what changed about a second after the last change; listens while the app is in front. */
    @OptIn(FlowPreview::class)
    fun start() {
        SyncWorker.apply(app, autoSyncing)
        scope.launch {
            // From the start too, for changes made before the app last closed.
            combine(repo.pendingChanges, repo.store.waiting) { seq, keys -> seq to keys }
                .debounce(CHANGE_DELAY_MILLIS)
                .collect { (seq, keys) ->
                    if (seq == null && keys.isEmpty()) return@collect
                    when (store.fateOfChanges(connecting)) {
                        SyncStore.Fate.SEND -> syncNow()
                        SyncStore.Fate.KEEP -> {}
                        SyncStore.Fate.FORGET -> repo.forgetChanges()
                    }
                }
        }
        scope.launch { inFront.collect { listen(it) } }
    }

    /** Called as the app comes to the front and goes to the background. */
    fun setInFront(front: Boolean) {
        inFront.value = front
    }

    private fun listen(front: Boolean) {
        listening?.cancel()
        listening = if (front) scope.launch(Dispatchers.IO) { listenLoop() } else null
    }

    /**
     * While the app is in front: syncs as it opens, then hears of other devices' changes as they come,
     * waiting [LISTEN_SECONDS] at a time. A failure waits longer each time before asking again, up to
     * a minute; a refused login, or automatic syncing off, stops it until that changes. A long wait
     * cut short shows nothing on screen: the next sync says when the server can't be reached.
     */
    private suspend fun listenLoop() {
        var pause = FIRST_PAUSE_MILLIS
        var first = true
        while (currentCoroutineContext().isActive) {
            val login = signedIn()
            if (login == null || !store.auto || store.holdsBack(System.currentTimeMillis())) {
                delay(FIRST_PAUSE_MILLIS)
                first = true
                continue
            }
            val failure = try {
                if (first) {
                    // syncNow shows its own failure.
                    syncNow()?.let { throw it }
                    first = false
                }
                val from = store.load()
                val engine = engine(login)
                val heard = engine.hear(from, LISTEN_SECONDS)
                if (heard == null) {
                    // No copy matched yet, or a restore owed: a sync does that first.
                    first = true
                    delay(FIRST_PAUSE_MILLIS)
                } else {
                    lock.withLock { engine.take(heard, from) }
                    state.update { it.copy(syncedAt = store.load().syncedAt, error = null) }
                }
                null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                e
            }
            if (failure == null) {
                pause = FIRST_PAUSE_MILLIS
            } else {
                val refused = Refusal.of(failure, System.currentTimeMillis()) != null
                if (refused) noteAnswer(failure)
                if (refused || failure !is ServerFailure) state.update { it.copy(error = describe(failure, login)) }
                state.update { it.copy(signInAgain = mustSignIn()) }
                delay(pause)
                pause = (pause * 2).coerceAtMost(MAX_PAUSE_MILLIS)
            }
        }
    }

    private fun engine(login: ServerLogin) = ChangeSync(
        HomeServer(login, Build.MODEL.take(MAX_DEVICE_NAME)),
        repo.syncDatabase,
        repo.store,
        store,
        File(app.filesDir, "photos"),
        { store.photos },
        hooks,
    )

    /**
     * Runs [work] against the server. Returns what went wrong, or null. It runs in the app's scope,
     * not the caller's: a screen can close at any moment, and work like a restore must not stop
     * halfway because of it. A caller that goes away only stops waiting.
     */
    private suspend fun attempt(login: ServerLogin, work: suspend (ChangeSync) -> Unit): Exception? =
        scope.async(Dispatchers.IO) {
            lock.withLock {
                // The saved login, turned down: sending it again would only count one more wrong password.
                val saved = login === this@SyncManager.login
                if (saved && store.refusal?.signInAgain == true) return@withLock ServerFailure(401)
                state.update { it.copy(running = true, error = null) }
                var failure: Exception? = null
                try {
                    work(engine(login))
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // Beyond the server failing, a copy or change this phone can't use. Nothing was put in.
                    failure = e
                } finally {
                    if (saved) noteAnswer(failure)
                    state.update {
                        it.copy(
                            running = false,
                            syncedAt = store.load().syncedAt,
                            error = failure?.let { describe(it, login) },
                            signInAgain = mustSignIn(),
                        )
                    }
                }
                failure
            }
        }.await()

    /** Remembers a refused login, and forgets it once the server lets this phone in. */
    private fun noteAnswer(failure: Exception?) {
        val refusal = Refusal.of(failure, System.currentTimeMillis())
        if (refusal != null) store.refusal = refusal else if (failure == null) store.refusal = null
    }

    private fun describe(failure: Exception, login: ServerLogin): String = when (failure) {
        is ServerFailure -> failureText(failure.status, device = login.token != null)
        is UnusableBackup -> "The server's copy can't be used here: ${failure.message}. Nothing on this phone changed."
        else -> "The server's copy could not be used. Nothing on this phone changed."
    }

    /**
     * Sends what waits here and takes what came. Returns what went wrong, or null; a failure worth
     * trying again by itself, as with a phone that's offline, is tried again later. Unless the person
     * [asked] for it, it leaves a server alone that turned this phone's login down.
     */
    suspend fun syncNow(asked: Boolean = false): Exception? {
        val login = signedIn() ?: return null
        if (!asked && store.holdsBack(System.currentTimeMillis())) return null
        val failure = attempt(login) { it.sync() }
        if ((failure as? ServerFailure)?.temporary == true && autoSyncing) SyncWorker.retrySoon(app)
        return failure
    }

    /** Tries the login before keeping it. Returns what went wrong, or null. [password] may be a device login. */
    suspend fun connect(address: String, user: String, password: String): String? {
        val login = ServerLogin(ServerAddress.clean(address), user.trim(), DeviceLogin.of(password) ?: password)
        if (!ServerAddress.isValid(login.address, emulator = BuildConfig.DEBUG)) {
            return "Enter the https:// address of your home server."
        }
        if (login.incomplete) return "Enter the user name and password."
        // Whatever an earlier connection left behind says nothing about this server.
        withContext(Dispatchers.IO) { store.save(SyncMeta()) }
        connecting = true
        try {
            attempt(login) { it.sync() }?.let { return describe(it, login) }
            withContext(Dispatchers.IO) {
                store.saveLogin(login)
                store.refusal = null
            }
        } finally {
            connecting = false
        }
        this.login = login
        state.update { it.copy(address = login.address, user = login.user, signInAgain = false, device = login.token != null) }
        SyncWorker.apply(app, autoSyncing)
        return null
    }

    /**
     * Takes the password, or a device login, again after the server turned the saved one down, or a
     * device login in place of the password, keeping everything else: the same server, and the copy
     * this phone matched there. The one it replaces is forgotten. Returns what went wrong, or null.
     */
    suspend fun signInAgain(password: String): String? {
        // The keystore's key gone for good leaves the address and the name, which is all this needs.
        val saved = signedIn() ?: store.address()?.let { ServerLogin(it, store.user(), "") } ?: return null
        if (password.isEmpty()) return "Enter the password."
        val login = saved.copy(password = DeviceLogin.of(password) ?: password)
        attempt(login) { it.sync() }?.let { return describe(it, login) }
        withContext(Dispatchers.IO) {
            store.saveLogin(login)
            store.refusal = null
        }
        this.login = login
        state.update { it.copy(signInAgain = false, device = login.token != null, error = null) }
        return null
    }

    /** Signs in with a device login from now on, in place of the password. Returns what went wrong, or null. */
    suspend fun useDeviceLogin(text: String): String? =
        if (DeviceLogin.of(text) == null) "Not a device login." else signInAgain(text)

    fun disconnect() {
        login = null
        store.forget()
        SyncWorker.apply(app, false)
        state.value = SyncStatus(auto = store.auto, photos = store.photos)
        scope.launch { repo.forgetChanges() }
    }

    fun setAuto(on: Boolean) {
        store.auto = on
        state.update { it.copy(auto = on) }
        SyncWorker.apply(app, autoSyncing)
    }

    fun setPhotos(on: Boolean) {
        store.photos = on
        state.update { it.copy(photos = on) }
    }

    /** Throws [ServerFailure] when the server can't be reached. */
    suspend fun earlierCopies(): List<EarlierCopy> = withContext(Dispatchers.IO) {
        if (store.refusal?.signInAgain == true) throw ServerFailure(401)
        HomeServer(signedIn() ?: throw ServerFailure(0), Build.MODEL.take(MAX_DEVICE_NAME)).earlierCopies()
    }

    /** Brings back a copy the server kept, on this phone and the server: see [ChangeSync.restoreEarlier]. */
    suspend fun restoreEarlier(id: String) {
        val login = signedIn() ?: return
        attempt(login) { it.restoreEarlier(id) }
    }

    /**
     * Runs [change], which restores a backup file over this phone's wallet. While connected, what waits
     * here goes up first, so the server's copy keeps it under Earlier copies, then the restored wallet
     * goes over the server's whole, for every device. No sync runs during it, so none can send the
     * restore up as changes, and like [attempt] it runs in the app's scope, so a screen closing can't
     * stop it halfway. [change] failing leaves the phone and the sync as they were, and throws.
     */
    suspend fun restoreHere(change: suspend () -> Unit) {
        scope.async(Dispatchers.IO) {
            lock.withLock {
                signedIn()?.let { login -> val _ = runCatching { engine(login).sync() } }
                change()
                if (store.connected) store.save(store.load().copy(owed = true))
            }
        }.await()
        syncNow()
    }

    /**
     * Runs [change], which empties this phone's wallet on purpose (Delete all data). It isn't sent: the
     * server's copy stays, and so does every other device's. While connected this phone starts again as
     * a new one does, so the next sync takes the server's copy.
     */
    suspend fun replaceHere(change: suspend () -> Unit) {
        scope.async(Dispatchers.IO) {
            lock.withLock {
                change()
                repo.forgetChanges()
                if (store.connected) store.save(SyncMeta(syncedAt = store.load().syncedAt))
            }
        }.await()
        if (autoSyncing) syncNow()
    }

    /**
     * Runs [work] unless a sync is running, and says whether it ran. For tidying that can wait, like
     * clearing out unused photos: a download picks which photos to fetch before its bills land, so a
     * photo it means to use can look unused in between.
     */
    suspend fun unlessSyncing(work: suspend () -> Unit): Boolean {
        if (!lock.tryLock()) return false
        try {
            work()
        } finally {
            lock.unlock()
        }
        return true
    }

    private companion object {
        /** About a second after the last change, so a bill saved with its tags and parts goes up as one. */
        const val CHANGE_DELAY_MILLIS = 1_000L
        const val MAX_DEVICE_NAME = 40
        const val LISTEN_SECONDS = 25
        const val FIRST_PAUSE_MILLIS = 2_000L
        const val MAX_PAUSE_MILLIS = 60_000L
    }
}
