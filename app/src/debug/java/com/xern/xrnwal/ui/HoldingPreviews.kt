package com.xern.xrnwal.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import com.xern.xrnwal.data.Holding
import com.xern.xrnwal.data.HoldingKind
import com.xern.xrnwal.data.Lot
import com.xern.xrnwal.data.Price
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Valuation
import java.time.LocalDate
import kotlin.math.round
import kotlin.math.sin

// Holdings (ui/Holdings.kt) and Net Assets by kind (ui/WorthChart.kt) on a made-up wallet: a fund and
// a coin bought over the year, a super balance, a flat and a car valued now and then.

private val day0: LocalDate = LocalDate.now()
private fun ago(days: Long) = day0.minusDays(days).toEpochDay()

private val previewHoldings = listOf(
    Holding(id = 11, name = "Index fund", kind = HoldingKind.SHARES, symbol = "VAS.AX", sort = 0),
    Holding(id = 12, name = "Bitcoin", kind = HoldingKind.CRYPTO, symbol = "BTC", sort = 1),
    Holding(id = 13, name = "Super", kind = HoldingKind.SUPER, sort = 2),
    Holding(id = 14, name = "Flat", kind = HoldingKind.PROPERTY, note = "Half share", sort = 3),
    Holding(id = 15, name = "Car", kind = HoldingKind.VEHICLE, sort = 4),
    Holding(id = 16, name = "Watch", kind = HoldingKind.OTHER, includeInTotal = false, sort = 5),
)

private val previewLots = listOf(
    Lot(id = 101, holdingId = 11, epochDay = ago(330), units = "20", cents = 190_000),
    Lot(id = 102, holdingId = 11, epochDay = ago(120), units = "10.5", cents = 105_000),
    Lot(id = 103, holdingId = 11, epochDay = ago(30), units = "-5", cents = -52_000),
    Lot(id = 104, holdingId = 12, epochDay = ago(200), units = "0.015", cents = 150_000),
)

private val previewValues = listOf(
    Valuation(13, ago(360), 8_500_000), Valuation(13, ago(240), 8_710_000), Valuation(13, ago(60), 9_130_000),
    Valuation(14, ago(300), 42_000_000), Valuation(14, ago(90), 43_500_000),
    Valuation(15, ago(350), 1_800_000), Valuation(15, ago(10), 1_550_000),
    Valuation(16, ago(200), 120_000),
)

/** A price a day for a year, drifting up with a wobble, the same every time. */
private fun pricesOf(symbol: String, start: Double, end: Double, wobble: Double): List<Price> = (0..365).map { i ->
    val t = i / 365.0
    val price = round((start + (end - start) * t + wobble * sin(i / 9.0)) * 100) / 100
    Price(symbol, ago(365L - i), price, "AUD")
}

private val previewSnapshot = sampleSnapshot.copy(
    holdings = previewHoldings,
    lots = previewLots,
    valuations = previewValues,
    prices = pricesOf("VAS.AX", 95.0, 118.13, 1.4) + pricesOf("BTC", 98_000.0, 124_640.0, 4_000.0),
)

@Preview(name = "Accounts with holdings", widthDp = 393, heightDp = 1900)
@Composable
fun AccountsHoldingsPreview() = Frame(snapshot = previewSnapshot) { AccountsScreen() }

@Preview(name = "Accounts with holdings light", widthDp = 393, heightDp = 1900)
@Composable
fun AccountsHoldingsLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = previewSnapshot) { AccountsScreen() }

@Preview(name = "Holdings", widthDp = 393, heightDp = 1200)
@Composable
fun HoldingsPreview() = Frame(snapshot = previewSnapshot) { HoldingsScreen() }

@Preview(name = "Priced holding", widthDp = 393, heightDp = 1200)
@Composable
fun PricedHoldingPreview() = Frame(snapshot = previewSnapshot) { HoldingDetailScreen(11) }

@Preview(name = "Priced holding light", widthDp = 393, heightDp = 1200)
@Composable
fun PricedHoldingLightPreview() = Frame(settings = sampleSettings.copy(themeMode = Settings.THEME_LIGHT), snapshot = previewSnapshot) { HoldingDetailScreen(11) }

@Preview(name = "Valued holding", widthDp = 393, heightDp = 1000)
@Composable
fun ValuedHoldingPreview() = Frame(snapshot = previewSnapshot) { HoldingDetailScreen(15) }

@Preview(name = "New holding", widthDp = 393, heightDp = 900)
@Composable
fun NewHoldingPreview() = Frame(snapshot = previewSnapshot) { HoldingEditScreen(0) }

@Preview(name = "Sell", widthDp = 393, heightDp = 800)
@Composable
fun SellPreview() = Frame(snapshot = previewSnapshot) { LotEditScreen(11, 0, true) }

@Preview(name = "Edit lot", widthDp = 393, heightDp = 800)
@Composable
fun EditLotPreview() = Frame(snapshot = previewSnapshot) { LotEditScreen(11, 102, false) }
