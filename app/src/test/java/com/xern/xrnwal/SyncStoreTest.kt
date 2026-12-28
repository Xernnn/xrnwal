package com.xern.xrnwal

import com.xern.xrnwal.data.DayAnswer
import com.xern.xrnwal.data.DeviceLogin
import com.xern.xrnwal.data.RateSource
import com.xern.xrnwal.data.Refusal
import com.xern.xrnwal.data.RefusalsNoted
import com.xern.xrnwal.data.SeriesAnswer
import com.xern.xrnwal.data.ServerAddress
import com.xern.xrnwal.data.ServerFailure
import com.xern.xrnwal.data.ServerLogin
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.SyncMeta
import com.xern.xrnwal.data.SyncStore
import com.xern.xrnwal.data.failureText
import com.xern.xrnwal.data.isSafePhotoName
import com.xern.xrnwal.data.sha256
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/** The login, the address and what the phone keeps of the sync, apart from the changes ([ChangeSyncTest]). */
class SyncStoreTest {
    @Test fun onlyHttpsAddressesAreTaken() {
        assertTrue(ServerAddress.isValid("https://home.example.net/xrnwal"))
        assertFalse(ServerAddress.isValid("http://home.example.net/xrnwal"))
        assertFalse(ServerAddress.isValid("home.example.net"))
        assertFalse(ServerAddress.isValid("https://"))
        assertFalse(ServerAddress.isValid("http://10.0.2.2:5237"))
        assertTrue(ServerAddress.isValid("http://10.0.2.2:5237", emulator = true))
        assertFalse(ServerAddress.isValid("http://10.0.2.2.example.net", emulator = true))
        assertEquals("https://a.net/xrnwal", ServerAddress.clean(" https://a.net/xrnwal// "))
    }

    @Test fun aRefusedPasswordIsNotSentAgainByItselfUntilTheOwnerSignsIn() {
        val prefs = MemoryPrefs()
        val minute = 60_000L
        assertFalse(SyncStore(prefs).holdsBack(now = 0))
        // Ten bills saved after the password changed were ten wrong logins, and the address was locked out.
        SyncStore(prefs).refusal = Refusal.of(ServerFailure(401), now = 1_000)
        val restarted = SyncStore(prefs)
        assertTrue(restarted.refusal!!.signInAgain)
        assertTrue(restarted.holdsBack(now = 1_000 + 5 * minute))
        assertTrue(restarted.holdsBack(now = 1_000 + 30 * 24 * 60 * minute))
        // Entering the password again is the only way out; disconnecting forgets it too.
        restarted.refusal = null
        assertFalse(SyncStore(prefs).holdsBack(now = 1_000 + 5 * minute))
        SyncStore(prefs).refusal = Refusal.of(ServerFailure(401), now = 1_000)
        SyncStore(prefs).forget()
        assertFalse(SyncStore(prefs).holdsBack(now = 1_000))
    }

    /** Disconnecting cleared every sync setting, so connecting again sent photos that had been switched off. */
    @Test fun disconnectingLeavesTheSyncSwitchesAsTheyWere() {
        val prefs = MemoryPrefs()
        SyncStore(prefs).auto = false
        SyncStore(prefs).photos = false
        SyncStore(prefs).save(SyncMeta(version = 4, hash = "h"))
        SyncStore(prefs).forget()
        assertFalse(SyncStore(prefs).auto)
        assertFalse(SyncStore(prefs).photos)
        assertNull(SyncStore(prefs).load().version)
    }

    /** The keystore failing once at a start threw away every change waiting to be sent, as if disconnected. */
    @Test fun changesWaitingAreKeptWhileTheKeystoreCantGiveTheLogin() {
        val prefs = MemoryPrefs()
        val store = SyncStore(prefs)
        assertEquals("nothing will ever go up", SyncStore.Fate.FORGET, store.fateOfChanges(connecting = false))
        assertEquals("not while the first sync runs", SyncStore.Fate.KEEP, store.fateOfChanges(connecting = true))
        // No keystore answers here, as on a phone whose keystore fails.
        prefs.edit().putString("address", "https://a.net/xrnwal").putString("user", "alex").putString("password", "c2VhbGVk").commit()
        assertNull(store.login())
        assertTrue(store.connected)
        assertEquals("alex", store.user())
        assertEquals(SyncStore.Fate.SEND, store.fateOfChanges(connecting = false))
        store.auto = false
        assertEquals(SyncStore.Fate.KEEP, store.fateOfChanges(connecting = false))
        store.forget()
        assertEquals(SyncStore.Fate.FORGET, store.fateOfChanges(connecting = false))
    }

    @Test fun aDeviceLoginStandsInForTheUserNameAndPassword() {
        val token = "xrndev_0a1b2c3d_" + "x".repeat(43)
        assertEquals(token, DeviceLogin.of(" $token\n"))
        for (text in listOf("", "secret", "xrndev_0a1b2c3d_short", "xrndev_0A1B2C3D_" + "x".repeat(43), "Bearer $token")) {
            assertNull(text, DeviceLogin.of(text))
        }
        // Signing in needs a user name with a password, not with a device login.
        assertFalse(ServerLogin("https://a.net/xrnwal", "", token).incomplete)
        assertTrue(ServerLogin("https://a.net/xrnwal", "", "secret").incomplete)
        assertTrue(ServerLogin("https://a.net/xrnwal", "alex", "").incomplete)
        assertFalse(ServerLogin("https://a.net/xrnwal", "alex", "secret").incomplete)
        // A refused one says which it was; one for other services only is told apart.
        assertEquals("Wrong device login.", failureText(401, device = true))
        assertEquals("Wrong user name or password.", failureText(401))
        assertEquals("This device login doesn't reach xrnwal.", failureText(403))
    }

    @Test fun aLockedOutAddressIsLeftAloneForTheServersWindowOnly() {
        val prefs = MemoryPrefs()
        val minute = 60_000L
        SyncStore(prefs).refusal = Refusal.of(ServerFailure(429), now = 0)
        assertFalse(SyncStore(prefs).refusal!!.signInAgain)
        assertTrue(SyncStore(prefs).holdsBack(now = 14 * minute))
        assertFalse(SyncStore(prefs).holdsBack(now = 15 * minute))
        // A server that's down or unreachable says nothing about the login.
        for (status in listOf(0, 403, 404, 500, 503)) assertNull(Refusal.of(ServerFailure(status), now = 0))
        assertNull(Refusal.of(null, now = 0))
    }

    @Test fun photoNamesFromACopyCantLeaveTheFolder() {
        assertTrue(isSafePhotoName("0f8e-4c.jpg"))
        assertFalse(isSafePhotoName("../settings.xml"))
        assertFalse(isSafePhotoName(".hidden"))
        assertFalse(isSafePhotoName("a/b.jpg"))
        assertFalse(isSafePhotoName("a..jpg"))
    }

    @Test fun theHashMatchesTheServers() {
        // python3 -c "import hashlib; print(hashlib.sha256('Tiền ăn 🍜'.encode()).hexdigest())"
        assertEquals("b30e6887c8721fec94679a8375ef987e18f3adfa878e28ca8cf3e801321ffaf8", sha256("Tiền ăn 🍜"))
    }

    @Test fun theAppLockNeverLeavesThePhone() {
        val locked = Settings(pinHash = "pin", patternHash = "pattern", lockSalt = "salt", biometric = true, nickname = "Xern")
        val sent = locked.withoutLock()
        assertNull(sent.pinHash)
        assertNull(sent.patternHash)
        assertEquals("", sent.lockSalt)
        assertFalse(sent.biometric)
        assertFalse(sent.locked)
        assertEquals("Xern", sent.nickname)
    }

    @Test fun takingACopyKeepsThisPhonesLock() {
        val here = Settings(pinHash = "pin", patternHash = "pattern", lockSalt = "salt", biometric = true, nickname = "old")
        val taken = Settings(nickname = "new").withLockOf(here)
        assertEquals("new", taken.nickname)
        assertEquals("pin", taken.pinHash)
        assertEquals("pattern", taken.patternHash)
        assertEquals("salt", taken.lockSalt)
        assertTrue(taken.biometric)
    }

    @Test fun aWalletTooLargeForTheServerSaysSo() {
        // Past the server's 8 MB, every upload got 413 and the app said only "answered 413".
        assertEquals("Too large for the home server.", ServerFailure(413).message)
        assertFalse(ServerFailure(413).temporary)
    }

    @Test fun aRateRequestTurnedDownHoldsTheSyncBackToo() {
        // Each try with a wrong password counts on the server, rates' as much as the sync's.
        val store = SyncStore(MemoryPrefs())
        var status = 401
        val server = object : RateSource {
            override fun day(day: LocalDate, codes: Collection<String>, base: String): DayAnswer? = throw ServerFailure(status)
            override fun series(code: String, from: LocalDate, to: LocalDate, base: String): SeriesAnswer = throw ServerFailure(status)
        }
        val rates = RefusalsNoted(server, store) { 1_000L }
        assertEquals(401, assertThrows(ServerFailure::class.java) { rates.day(LocalDate.of(2026, 12, 1), listOf("USD"), "AUD") }.status)
        assertEquals(Refusal(401, 1_000L), store.refusal)
        assertTrue(store.holdsBack(2_000L))
        // A server that can't be reached says nothing about the login.
        store.refusal = null
        status = 0
        assertThrows(ServerFailure::class.java) { rates.series("USD", LocalDate.of(2026, 11, 1), LocalDate.of(2026, 12, 1), "AUD") }
        assertNull(store.refusal)
    }
}
