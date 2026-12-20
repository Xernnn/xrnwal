package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Draft
import com.xern.xrnwal.data.DraftState
import com.xern.xrnwal.data.Ledger
import com.xern.xrnwal.data.SavingsPlan
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.domain.NoticeAmount
import com.xern.xrnwal.ui.draftRoute
import com.xern.xrnwal.ui.isLink
import com.xern.xrnwal.ui.linkRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/** The links xrnhub's search opens a bill, an account or a savings plan with. */
class LinkTest {
    private val wallet = Snapshot(
        ledgers = listOf(Ledger(id = 1, name = "General", currency = "AUD")),
        accounts = listOf(Account(id = 2, name = "Everyday")),
        bills = listOf(
            Bill(id = 41, ledgerId = 1, type = BillType.EXPENSE, accountId = 2, amountCents = 1_250, currency = "AUD", atMillis = 1_764_200_000_000),
        ),
        plans = listOf(SavingsPlan(id = 3, name = "Bike", targetCents = 100_000, currency = "AUD", startEpochDay = 20_000)),
    )

    private fun route(link: String) = linkRoute(link, lockShown = false, wallet)

    @Test
    fun eachLinkOpensThePageATapOpens() {
        assertEquals("edit?id=41", route("xrnwal://bill/41"))
        assertEquals("account/2", route("xrnwal://account/2"))
        assertEquals("savings/plan/3", route("xrnwal://plan/3"))
    }

    @Test
    fun aDraftThatWaitsOpensTheAddPage() {
        val draft = Draft(id = 7, apps = "com.commbank.netbank", seen = "", atMillis = 1_764_200_000_000, amountCents = 1_500, currency = "AUD")
        val drafts = wallet.copy(drafts = listOf(draft, draft.copy(id = 8, state = DraftState.RECORDED)))
        assertEquals("edit?draft=7", linkRoute("xrnwal://draft/7", lockShown = false, drafts))
        // Recorded or turned down since the notification was shown.
        assertEquals("main", linkRoute("xrnwal://draft/8", lockShown = false, drafts))
        assertNull(linkRoute("xrnwal://draft/7", lockShown = true, drafts))
        assertEquals("edit?draft=9&cents=1250&code=EUR", draftRoute(9, NoticeAmount(1250, "EUR", "€"), "EUR"))
    }

    @Test
    fun anAmountWorkedOutElsewhereOpensANewBillWithIt() {
        assertEquals("edit?cents=26985&code=AUD", route("xrnwal://new?cents=26985&code=AUD"))
        assertNull(linkRoute("xrnwal://new?cents=26985&code=AUD", lockShown = true, wallet))
        for (link in listOf("xrnwal://new", "xrnwal://new?cents=0&code=AUD", "xrnwal://new?cents=-5&code=AUD", "xrnwal://new?cents=5&code=aud",
            "xrnwal://new?cents=5&code=AUD&note=x", "xrnwal://new?cents=12345678901234&code=AUD", "xrnwal://new?code=AUD&cents=5"))
            assertEquals(link, "main", route(link))
    }

    @Test
    fun nothingOpensWhileTheLockIsUp() {
        for (link in listOf("xrnwal://bill/41", "xrnwal://account/2", "xrnwal://plan/3", "xrnwal://bill/999"))
            assertNull(link, linkRoute(link, lockShown = true, wallet))
    }

    @Test
    fun aLinkWaitsForTheWalletToLoad() {
        assertNull(linkRoute("xrnwal://bill/41", lockShown = false, Snapshot()))
    }

    @Test
    fun whatIsNotHereOrNotUnderstoodOpensTheStartScreen() {
        for (link in listOf("xrnwal://bill/42", "xrnwal://account/41", "xrnwal://plan/2", "xrnwal://bill/", "xrnwal://bill/0", "xrnwal://bill/-41",
            "xrnwal://bill/9999999999999999999", "xrnwal://bill/41/delete", "xrnwal://bill/41?amount=1", "xrnwal://edit/41", "xrnwal://", "xrnwal:bill"))
            assertEquals(link, "main", route(link))
    }

    @Test
    fun onlyItsOwnAddressesAreLinks() {
        assertTrue(isLink("xrnwal://bill/41"))
        assertFalse(isLink("content://files/export.csv"))
        assertFalse(isLink(null))
    }

    @Test
    fun theAppTakesItsLinksFromOtherAppsAndNotFromWebPages() {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/AndroidManifest.xml"))
        fun Element.all(tag: String) = getElementsByTagName(tag).let { l -> (0 until l.length).map { l.item(it) as Element } }
        val filters = doc.documentElement.all("intent-filter").filter { f -> f.all("data").any { it.getAttribute("android:scheme") == "xrnwal" } }
        assertEquals(1, filters.size)
        assertEquals(".MainActivity", (filters[0].parentNode as Element).getAttribute("android:name"))
        assertEquals(listOf("android.intent.action.VIEW"), filters[0].all("action").map { it.getAttribute("android:name") })
        assertEquals(listOf("android.intent.category.DEFAULT"), filters[0].all("category").map { it.getAttribute("android:name") })
    }
}
