package com.xern.xrnwal.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.security.MessageDigest
import java.time.LocalDate

/** The server copy this phone last matched, and what may have reached it since. */
data class SyncMeta(
    val version: Long? = null,
    val hash: String? = null,
    /** Uploads sent whose answer never came. Any of them may be what the server now holds. */
    val unanswered: List<String> = emptyList(),
    val syncedAt: Long = 0,
    /**
     * The server's own name for that copy, new with every write. A version number comes back after the
     * server's data is restored from a backup, naming another copy. Empty from a server too old to say.
     */
    val tag: String = "",
    /**
     * This phone's wallet was replaced on purpose (a backup file or an earlier copy restored), so the
     * next sync puts it over the server's copy whole, which the server files under Earlier copies.
     */
    val owed: Boolean = false,
    /**
     * This phone last synced as 1.7.2 and earlier did, whole copies, which recorded no changes: what
     * changed here since that sync is in no pendingChanges row. The next sync finds it by comparing
     * the wallet with the copy this phone last had (ChangeSync.adopt).
     */
    val fromWholeCopies: Boolean = false,
)

data class ServerCopy(
    val version: Long,
    val hash: String,
    val body: String,
    val updated: String,
    val tag: String = "",
)

sealed interface PushResult {
    data class Accepted(val version: Long, val tag: String = "") : PushResult

    /** Someone wrote since the version this upload was based on. Nothing changed on the server. */
    data class Stale(val version: Long, val hash: String, val updated: String, val tag: String = "") : PushResult
}

@Serializable
data class EarlierCopy(val id: String, val version: Long, val updated: String, val by: String = "", val bills: Int = 0, val tag: String = "")

sealed interface SyncOutcome {
    data object UpToDate : SyncOutcome
    data object Uploaded : SyncOutcome
    data object Downloaded : SyncOutcome
}

/** The server's answer to `POST /changes` (docs/feature-spec.md, "Sending changes"). */
sealed interface ChangesAnswer {
    /** 200: the changes kept, as they now stand ([applied]), those dropped for rows deleted meanwhile ([gone]), and every change logged after the base ([others]). */
    data class Merged(
        val version: Long,
        val tag: String,
        val applied: List<JsonObject>,
        val gone: List<JsonObject>,
        val others: List<JsonObject>,
    ) : ChangesAnswer

    /** 410: the server's log doesn't reach back to the version sent. Nothing was kept. */
    data object Behind : ChangesAnswer

    /** 409: no copy there yet, or one that can't be changed row by row. Nothing was kept. */
    data object NoCopy : ChangesAnswer
}

/** What `GET /changes` heard. */
sealed interface Heard {
    data class Changes(val version: Long, val tag: String, val changes: List<JsonObject>) : Heard

    /** 204: nothing came while it waited. */
    data object Nothing : Heard

    /** 410: as [ChangesAnswer.Behind]. */
    data object Behind : Heard
}

class ServerFailure(val status: Int) : Exception(failureText(status)) {
    /** Worth trying again by itself, unlike a wrong password. */
    val temporary: Boolean get() = status == 0 || status >= 500
}

/**
 * A login the server turned down, which no automatic sync sends again: each try is one more wrong
 * password against the address, and ten lock it out. A wrong login (401) waits for the person to
 * sign in again; a locked-out address (429), for the server's window to pass.
 */
data class Refusal(val status: Int, val at: Long) {
    val signInAgain: Boolean get() = status == 401

    fun holds(now: Long): Boolean = signInAgain || now - at < LOCKOUT_MILLIS

    companion object {
        /** The server's FAIL_WINDOW_S. */
        const val LOCKOUT_MILLIS = 15 * 60_000L

        fun of(failure: Exception?, now: Long): Refusal? =
            (failure as? ServerFailure)?.status?.takeIf { it == 401 || it == 429 }?.let { Refusal(it, now) }
    }
}

/**
 * [source], remembering a login the server turned down ([Refusal]) as the sync does, so neither the
 * sync nor the rates send it again by themselves until it is entered again: each try would count as
 * one more wrong password.
 */
class RefusalsNoted(
    private val source: RateSource,
    private val store: SyncStore,
    private val clock: () -> Long = System::currentTimeMillis,
) : RateSource {
    override fun day(day: LocalDate, codes: Collection<String>, base: String) = noted { source.day(day, codes, base) }

    override fun series(code: String, from: LocalDate, to: LocalDate, base: String) = noted { source.series(code, from, to, base) }

    private inline fun <T> noted(ask: () -> T): T = try {
        ask()
    } catch (e: ServerFailure) {
        Refusal.of(e, clock())?.let { store.refusal = it }
        throw e
    }
}

/**
 * What a failed request says. [device] when the login was a device login, which has no user name to
 * be wrong. A 403 is the server saying a right device login isn't for xrnwal.
 */
fun failureText(status: Int, device: Boolean = false): String = when {
    status == 401 -> if (device) "Wrong device login." else "Wrong user name or password."
    status == 403 -> "This device login doesn't reach xrnwal."
    status == 429 -> "Too many wrong passwords. Try again in 15 minutes."
    status == 404 -> "Nothing answers at that address. Check it ends in /xrnwal."
    status == 413 -> "Too large for the home server."
    status >= 500 -> "The home server had a problem. Try again later."
    status != 0 -> "The home server answered $status."
    else -> "Can't reach the home server. Check the phone is online."
}

/**
 * A device login of this phone's own, made on the server with xrn-device: xrndev_<8 hex>_<43
 * base64url>, the server's own pattern. It goes in the password box and is kept as the password is,
 * and goes to the server as `Authorization: Bearer`, the user name unused. Anything else is a password.
 */
object DeviceLogin {
    private val PATTERN = Regex("xrndev_[0-9a-f]{8}_[A-Za-z0-9_-]{43}")

    fun of(text: String): String? = text.trim().takeIf { PATTERN.matches(it) }
}

object ServerAddress {
    fun clean(text: String): String = text.trim().trimEnd('/')

    /** A password never goes out in the clear. [emulator] allows the host machine, for testing. */
    fun isValid(address: String, emulator: Boolean = false): Boolean =
        Regex("https://[^/\\s]+\\S*", RegexOption.IGNORE_CASE).matches(address) ||
            (emulator && Regex("http://10\\.0\\.2\\.2(:\\d+)?(/\\S*)?").matches(address))
}

/** The same rule as the server's: a plain file name, so a copy can't name a path on this phone. */
fun isSafePhotoName(name: String): Boolean =
    Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,99}").matches(name) && ".." !in name

fun sha256(text: String): String =
    MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

interface SyncServer {
    /** `GET /state`: the whole copy, version 0 with none. */
    fun current(): ServerCopy

    /**
     * `PUT /state`: [body] over the copy at version [base], or [ANY_VERSION]. When not empty, [tag]
     * must name the copy at [base] too.
     */
    fun push(body: String, base: String, tag: String): PushResult

    /** `POST /changes` with [body], `{"base", "tag", "copyVersion", "changes"}`. */
    fun postChanges(body: String): ChangesAnswer

    /** `GET /changes`: the changes after [version], waiting up to [waitSeconds] for some. */
    fun changesAfter(version: Long, tag: String, waitSeconds: Int): Heard
    fun earlierCopies(): List<EarlierCopy>
    fun earlierCopy(id: String): String
    fun photoNames(): Set<String>
    fun putPhoto(name: String, file: File)

    /** False when the server has no such photo. */
    fun getPhoto(name: String, target: File): Boolean

    companion object {
        const val ANY_VERSION = "*"
    }
}

interface SyncMetaStore {
    fun load(): SyncMeta
    fun save(meta: SyncMeta)
}
