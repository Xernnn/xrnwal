package com.xern.xrnwal.data

import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Money

/** The rate a currency has here, or null for one with none: [Snapshot.rate] counts those one to one with the base. */
fun Snapshot.knownRate(code: String): Double? =
    if (code == baseCurrency) 1.0 else rates.firstOrNull { it.code == code }?.rate

/**
 * What [amount], as typed on the add page in [currency], is in the base currency at [rate], the rate
 * the bill will be saved at: "≈ A$97.71" under ₫1.700.000. Null in the base currency, without a rate,
 * or before an amount above nothing is typed. A sum not finished yet is worked out as far as it goes.
 */
fun baseEstimate(amount: String, currency: String, base: String, rate: Double?): Long? {
    if (currency == base || rate == null) return null
    val cents = Calculator.cents(amount) ?: Calculator.cents(amount.dropLastWhile(Calculator::isOperator)) ?: return null
    return if (cents > 0) Money.convert(cents, rate) else null
}
