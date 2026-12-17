package com.xern.xrnwal.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import com.xern.xrnwal.data.CurrencyRate
import com.xern.xrnwal.data.RatePoint
import com.xern.xrnwal.data.Settings
import java.time.LocalDate
import kotlin.math.round
import kotlin.math.sin

// Each day's exchange rate (ui/Rates.kt) on a made-up wallet: a currency's page over a year and over 30
// days, one kept by hand, and the same page with no sync login. The rates are made up too.

private val day0: LocalDate = LocalDate.now()

/** A made-up dollar wandering between A$1.46 and A$1.58, the same every time, a point a day for [days]. */
private fun dollar(days: Long): List<RatePoint> = (days - 1 downTo 0L).map { back ->
    val i = (day0.toEpochDay() - back).toDouble()
    RatePoint(day0.minusDays(back), round((1.52 + 0.04 * sin(i / 23) + 0.015 * sin(i / 5)) * 10_000) / 10_000)
}

private val rateSnapshot = sampleSnapshot.copy(rates = listOf(CurrencyRate("USD", 1.5244, 0), CurrencyRate("VND", 0.0000588, 1), CurrencyRate("EUR", 1.64409, 2)))
private val rateSettings = sampleSettings.copy(ratesAuto = true, ratesManual = "VND", ratesUpdatedAt = System.currentTimeMillis())

@Composable
private fun Dollar(points: List<RatePoint>?, span: String, connected: Boolean = true) = CurrencyPage(
    code = "USD", base = "AUD", rate = 1.5244, points = points, failed = false, connected = connected, span = span,
    manual = false, auto = true, onSpan = {}, onRate = {}, onManual = {}, onBase = {}, onRemove = {}, onSignIn = {},
)

@Preview(name = "Currency over a year", widthDp = 393, heightDp = 860)
@Composable
fun CurrencyYearPreview() = Frame(settings = rateSettings, snapshot = rateSnapshot) { Dollar(dollar(365), "year") }

@Preview(name = "Currency over a year, light", widthDp = 393, heightDp = 860)
@Composable
fun CurrencyYearLightPreview() = Frame(settings = rateSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = rateSnapshot) { Dollar(dollar(365), "year") }

@Preview(name = "Currency over 30 days", widthDp = 393, heightDp = 860)
@Composable
fun CurrencyMonthPreview() = Frame(settings = rateSettings, snapshot = rateSnapshot) { Dollar(dollar(30), "month") }

@Preview(name = "Currency kept by hand", widthDp = 393, heightDp = 860)
@Composable
fun CurrencyManualPreview() = Frame(settings = rateSettings, snapshot = rateSnapshot) {
    CurrencyPage(
        code = "VND", base = "AUD", rate = 0.0000588, points = dollar(365).map { it.copy(rate = it.rate / 25_000) }, failed = false,
        connected = true, span = "year", manual = true, auto = true,
        onSpan = {}, onRate = {}, onManual = {}, onBase = {}, onRemove = {}, onSignIn = {},
    )
}

@Preview(name = "Currency without a sync login", widthDp = 393, heightDp = 860)
@Composable
fun CurrencySignedOutPreview() = Frame(settings = rateSettings, snapshot = rateSnapshot) { Dollar(emptyList(), "year", connected = false) }

@Preview(name = "Currencies with Automatic", widthDp = 393, heightDp = 860)
@Composable
fun CurrenciesAutomaticPreview() = Frame(settings = rateSettings, snapshot = rateSnapshot) { CurrenciesScreen() }
