package com.xern.xrnwal

import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.AccountSide
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.Snapshot
import org.junit.Assert.assertEquals
import org.junit.Test

/** A transfer on an account's page: in or out of that account, in its currency, the fee on the paying side. */
class AccountSideTest {
    private val everyday = Account(id = 1, name = "Everyday", currency = "AUD")
    private val saver = Account(id = 2, name = "Saver", currency = "AUD")
    private val dong = Account(id = 3, name = "Dong wallet", currency = "VND")
    private val s = Snapshot(
        accounts = listOf(everyday, saver, dong),
        rates = listOf(CurrencyRate("VND", 0.00006)),
    )

    private fun transfer(from: Long, to: Long, cents: Long, currency: String = "AUD", fee: Long = 0, fixed: Long? = null, rate: Double = 1.0) = Bill(
        id = 1, ledgerId = 1, type = BillType.TRANSFER, accountId = from, toAccountId = to, amountCents = cents,
        currency = currency, rate = rate, feeCents = fee, toAmountCents = fixed, atMillis = 1_765_000_000_000,
    )

    @Test
    fun aTransferIsMoneyOutOfThePayingAccountWithItsFeeAndInToTheOther() {
        val bill = transfer(everyday.id, saver.id, 10_000, fee = 250)
        assertEquals(AccountSide(-10_250, 250), s.sideOf(bill, everyday))
        assertEquals(AccountSide(10_000, 0), s.sideOf(bill, saver))
    }

    @Test
    fun eachSideIsInItsOwnAccountsCurrency() {
        // $100 into the dong wallet, which got ₫1.700.000 as fixed when it was saved, and a $1 fee.
        val bill = transfer(everyday.id, dong.id, 10_000, fee = 100, fixed = 170_000_000)
        assertEquals(AccountSide(-10_100, 100), s.sideOf(bill, everyday))
        assertEquals(AccountSide(170_000_000, 0), s.sideOf(bill, dong))
    }

    @Test
    fun aTransferTypedInDongOutOfTheDongWalletCountsItsFeeInDong() {
        // ₫500.000 and a ₫10.000 fee to Everyday, which got $30 at the rate the bill was saved at.
        val bill = transfer(dong.id, everyday.id, 50_000_000, currency = "VND", fee = 1_000_000, fixed = 3_000, rate = 0.00006)
        assertEquals(AccountSide(-51_000_000, 1_000_000), s.sideOf(bill, dong))
        assertEquals(AccountSide(3_000, 0), s.sideOf(bill, everyday))
    }

    @Test
    fun theSidesAddUpToWhatTheBalancesMove() {
        val bill = transfer(everyday.id, saver.id, 10_000, fee = 250)
        val after = s.copy(bills = listOf(bill))
        assertEquals(after.balance(everyday), s.sideOf(bill, everyday).cents)
        assertEquals(after.balance(saver), s.sideOf(bill, saver).cents)
    }
}
