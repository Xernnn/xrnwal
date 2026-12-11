package com.xern.xrnwal.domain

import java.math.BigDecimal
import java.text.Normalizer

/** Which way the money went, as seen from the account the notice is about. */
enum class MoneyWay { OUT, IN }

/**
 * An amount as a notice writes it. [code] is null for a mark several currencies share, such as a bare
 * "$", and [mark] then says which: the account decides ([codeFor]).
 */
data class NoticeAmount(val cents: Long, val code: String?, val mark: String = "") {
    /** The currency, for a notice on an account in [account] in a wallet whose base is [base]. */
    fun codeFor(account: String?, base: String): String =
        code ?: listOfNotNull(account, base).firstOrNull { Currencies.symbol(it) == mark } ?: SHARED_MARKS[mark] ?: base

    companion object {
        /** What a shared mark means where neither the account nor the base uses it. */
        val SHARED_MARKS = mapOf("$" to "USD", "¥" to "JPY", "kr" to "SEK")
    }
}

/** What [NoticeReader] makes of a notice. */
sealed interface NoticeReading {
    /** No money moved: a sign-in code, an offer, a balance, a declined card. Nothing of it is kept. */
    data object Nothing : NoticeReading

    /** It names money but not what happened. Shown under Not read. */
    data class Unread(val amounts: List<NoticeAmount>) : NoticeReading

    /** Money moved. [amount] is what the account was charged, [foreign] what the shop asked where that differs. */
    data class Moved(
        val way: MoneyWay,
        val amount: NoticeAmount,
        val foreign: NoticeAmount? = null,
        /** The shop or person, as the notice wrote it. [ShopName.tidy] makes it readable. */
        val shop: String? = null,
        /** The last digits of the card, where it names one. */
        val card: String? = null,
        /** The bank's own category ("on Food"), for a wallet that has one of that name. */
        val category: String? = null,
    ) : NoticeReading
}

/** An app whose notices can be read. [purchasesOnly]: an amount without a word for its direction was paid. */
data class NoticeApp(
    val packageName: String,
    val name: String,
    val purchasesOnly: Boolean = false,
    /** What the owner may have called its account instead. */
    val otherNames: List<String> = emptyList(),
) {
    companion object {
        val known = listOf(
            NoticeApp("com.commbank.netbank", "CommBank", otherNames = listOf("Commonwealth", "NetBank")),
            NoticeApp("org.westpac.bank", "Westpac"),
            NoticeApp("com.google.android.apps.walletnfcrel", "Google Wallet", purchasesOnly = true),
            NoticeApp("com.revolut.revolut", "Revolut"),
            NoticeApp("com.VCB", "Vietcombank", otherNames = listOf("VCB")),
            NoticeApp("com.transferwise.android", "Wise"),
            NoticeApp("com.paypal.android.p2pmobile", "PayPal"),
        )

        fun of(packageName: String, label: String = packageName): NoticeApp =
            known.firstOrNull { it.packageName == packageName } ?: NoticeApp(packageName, label)
    }
}

/**
 * Reads a bank's notification: how much, which way, where. The banks don't publish their wording and
 * change it when they like, so this goes by words and marks rather than by whole sentences, in English
 * and Vietnamese, with or without accents. `docs/bank-notices.md` has the rules, and where each bank's
 * wording was seen.
 *
 * Words are looked for in [Text.low], which has one plain lower-case letter for each character of
 * [Text.line], so a place found in one is the same place in the other.
 */
object NoticeReader {
    private const val MAX_TITLE = 120
    private const val MAX_TEXT = 600

    fun read(app: NoticeApp, title: String, text: String): NoticeReading {
        val heading = clean(title, MAX_TITLE)
        val body = clean(text, MAX_TEXT)
        val name = nameIn(heading, app)
        // A title that is a shop or a person is kept apart, so its words aren't taken for the notice's own.
        val whole = Text(if (name != null || isAppName(heading, app)) body else "$heading\n$body")
        val amounts = amountsIn(whole.line)
        if (amounts.isEmpty()) return NoticeReading.Nothing
        if (SECRET.containsMatchIn(whole.low) || (name != null && SECRET.containsMatchIn(fold(name)))) return NoticeReading.Nothing

        val parts = whole.parts()
        val told = parts.firstNotNullOfOrNull { part -> moveIn(whole, part, amounts, app) }
            ?: acrossParts(whole, parts, amounts)
            ?: return if (NO_MONEY_MOVED.containsMatchIn(whole.low) && !CHANGED.containsMatchIn(whole.low)) NoticeReading.Nothing
            else NoticeReading.Unread(amounts.map { it.amount })

        val shop = told.shop ?: transferName(whole, told.way)
        val masked = whole.low.blank(shop)
        val upTo = masked.take(told.part.last + 1)
        if (DECLINED.containsMatchIn(masked) || NOT_DONE.containsMatchIn(upTo)) return NoticeReading.Nothing
        if (name != null && DECLINED.containsMatchIn(fold(name))) return NoticeReading.Nothing
        if (told.wordAt >= 0 && OFFER.find(masked)?.let { it.range.first < told.wordAt } == true) return NoticeReading.Nothing
        if (CHANGED.containsMatchIn(masked)) return NoticeReading.Unread(amounts.map { it.amount })

        // "at Corner Pizza USDT Balance:" under the title "Corner Pizza": the title knows where the name ends.
        val written = shop?.let { whole.line.substring(it.first, it.last + 1) }
        val who = if (name != null && (written == null || fold(written).startsWith(fold(name)))) name else written
        val charged = chargedFor(whole, told.found, amounts)
        return NoticeReading.Moved(
            way = told.way,
            amount = charged ?: told.found.amount,
            foreign = told.found.amount.takeIf { charged != null },
            shop = who?.trim()?.take(ShopName.MAX_LENGTH)?.ifBlank { null },
            card = CARD.find(whole.low)?.groupValues?.get(1) ?: name?.let { CARD.find(fold(it))?.groupValues?.get(1) },
            category = ON_CATEGORY.find(whole.line)?.groupValues?.get(1)?.trim(),
        )
    }

    /** Every amount a notice names, for the chips under Not read. */
    fun amounts(text: String): List<NoticeAmount> = amountsIn(clean(text, MAX_TITLE + MAX_TEXT)).map { it.amount }

    /** [text] with every digit as 0 and [shop] as SHOP, so wording can be passed on without the purchase. */
    fun wording(text: String, shop: String): String {
        val hidden = if (shop.isBlank()) text else text.replace(shop.trim(), "SHOP", ignoreCase = true)
        return hidden.replace(Regex("\\d"), "0")
    }

    /** One line or more of at most [max] characters: no control characters, every kind of space a plain one. */
    fun clean(text: String, max: Int): String = Normalizer.normalize(text, Normalizer.Form.NFC)
        .map { c ->
            when {
                c == '\n' || c == '\r' || c == ' ' || c == ' ' -> '\n'
                c.isWhitespace() || Character.isSpaceChar(c) -> ' '
                c == '’' || c == '‘' -> '\''
                c == '−' || c == '‐' || c == '‑' -> '-'
                else -> c
            }
        }
        // Control characters, and the invisible ones that turn text around or join emoji.
        .filterNot { it != '\n' && (it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt()) }
        .joinToString("")
        .replace(Regex(" +"), " ").replace(Regex(" ?\n[ \n]*"), "\n").trim()
        .let { if (it.length <= max) it else it.take(max) }

    /** [text] in plain lower-case letters, one for each character: "Số dư" as "so du". */
    fun fold(text: String): String = String(
        CharArray(text.length) { i ->
            val c = text[i]
            when {
                c == 'đ' || c == 'Đ' -> 'd'
                c.code < 0x80 -> c.lowercaseChar()
                c.isLetter() -> Normalizer.normalize(c.toString(), Normalizer.Form.NFD)[0].lowercaseChar()
                else -> c
            }
        },
    )

    private class Text(val line: String) {
        val low: String = fold(line)

        /** Where each sentence, line or balance starts and ends. */
        fun parts(): List<IntRange> {
            val cuts = sortedSetOf(0, line.length)
            line.forEachIndexed { i, c -> if (c == '\n' || (c in ".!?…" && endsSentence(line, i))) cuts += i + 1 }
            BREAK.findAll(low).forEach { cuts += it.range.first }
            return cuts.zipWithNext { from, to -> from until to }.filter { !line.substring(it.first, it.last + 1).isBlank() }
        }
    }

    /**
     * Whether the mark at [i] ends its sentence. A stop after a single letter or "St" doesn't ("J. Smith",
     * "St. Ali"), nor one that goes on in small letters ("Harbour S.A. has been").
     */
    private fun endsSentence(line: String, i: Int): Boolean {
        if (i + 1 < line.length && !line[i + 1].isWhitespace()) return false
        if (line[i] != '.') return true
        val next = line.getOrNull(i + 2) ?: return true
        if (line[i + 1] == '\n') return true
        val word = line.take(i).takeLastWhile { it.isLetter() }
        return !next.isLowerCase() && !(next.isUpperCase() && (word.length == 1 || word.lowercase() in SHORT_FORMS))
    }

    // Amounts

    private class Found(val range: IntRange, val amount: NoticeAmount, val sign: MoneyWay?)

    private fun amountsIn(line: String): List<Found> = AMOUNT.findAll(line).mapNotNull { match ->
        // Groups: code and mark before, their number, a code after that, then a number with what follows it.
        val (codeBefore, markBefore, ledBy, codeAfter, followed, after) = match.destructured
        val mark = markBefore.ifEmpty { after.takeUnless { it in CODES }.orEmpty() }
        val code = listOf(codeBefore, codeAfter, after).firstOrNull { it in CODES }?.let { if (it == "VNĐ") "VND" else it } ?: SYMBOLS[mark]
        if (code == null && mark !in NoticeAmount.SHARED_MARKS) return@mapNotNull null
        val cents = centsOf(ledBy.ifEmpty { followed }, code)
        if (cents == null || cents == 0L) return@mapNotNull null
        Found(match.range, NoticeAmount(cents, code, if (code == null) mark else ""), signBefore(line, match.range.first))
    }.toList()

    /** A + or - that belongs to the amount at [at]: "-50,000VND", "TK 0123 - 50,000 VND", not "$5-$10" or "Coles - $15". */
    private fun signBefore(line: String, at: Int): MoneyWay? {
        val touching = line.getOrNull(at - 1)
        val (mark, before) = when {
            touching == '+' || touching == '-' -> touching to line.getOrNull(at - 2)
            touching == ' ' && line.getOrNull(at - 2).let { it == '+' || it == '-' } ->
                line[at - 2] to ' '.takeIf { line.take(at - 2).trimEnd().lastOrNull()?.isDigit() == true }
            else -> return null
        }
        if (before != null && !before.isWhitespace() && before != '(') return null
        if (before == null && at >= 2) return null
        return if (mark == '+') MoneyWay.IN else MoneyWay.OUT
    }

    /**
     * "12.50", "1,234.56", "1.234,56", "1 234,56", "50.000", in cents. Read by its own marks, since the
     * notice follows the bank's habits and not this app's Thousands Separator: the last mark with one or
     * two digits after it is the decimal, any other is a thousands one. A dinar has three decimals.
     */
    private fun centsOf(number: String, code: String?): Long? {
        val tight = number.filterNot { it == ' ' || it == '\'' }
        val mark = tight.indexOfLast { it == '.' || it == ',' }
        val decimals = if (mark < 0) 0 else tight.length - mark - 1
        if (decimals > 3) return null
        val plain = if (decimals in 1..2 || (decimals == 3 && tight[mark] == '.' && code in THOUSANDTHS)) {
            tight.take(mark).filter(Char::isDigit) + "." + tight.substring(mark + 1)
        } else {
            tight.filter(Char::isDigit)
        }
        return plain.toBigDecimalOrNull()?.takeIf { it < BigDecimal("1e13") }?.let(Money::centsOrNull)
    }

    // What happened

    /** [wordAt] is where the word for the direction stands, or -1 where a sign or the app itself says it. */
    private class Told(val found: Found, val way: MoneyWay, val wordAt: Int, val part: IntRange, val shop: IntRange?)

    private fun moveIn(whole: Text, part: IntRange, amounts: List<Found>, app: NoticeApp): Told? {
        if (SUMMARY.containsMatchIn(whole.low.slice(part))) return null
        val here = amounts.filter { it.range.first in part }
        val signed = here.firstOrNull { it.sign != null }
        if (signed != null) {
            val way = signed.sign!!
            return Told(signed, way, -1, part, shopIn(whole, part, way, amounts))
        }
        val first = here.firstOrNull() ?: return null
        val upToAmount = part.first until first.range.first
        val (way, at) = wayIn(whole, part, first, amounts)
            ?: if (app.purchasesOnly && !BALANCE.containsMatchIn(whole.low.slice(upToAmount))) MoneyWay.OUT to -1 else return null
        // "Your balance is $120", with the word for a direction, if any, only after it.
        BALANCE.find(whole.low.slice(upToAmount))?.let { if (at < 0 || at > part.first + it.range.first) return null }
        return Told(first, way, at, part, shopIn(whole, part, way, amounts))
    }

    /** The word in one sentence and the amount in another: "Payment received" and then "$30 from Jane". */
    private fun acrossParts(whole: Text, parts: List<IntRange>, amounts: List<Found>): Told? {
        val (part, first) = parts.firstNotNullOfOrNull { part ->
            val low = whole.low.slice(part)
            if (SUMMARY.containsMatchIn(low) || BALANCE.containsMatchIn(low)) return@firstNotNullOfOrNull null
            amounts.firstOrNull { it.range.first in part }?.let { part to it }
        } ?: return null
        val (way, at) = parts.filter { it != part }.firstNotNullOfOrNull { other ->
            val low = whole.low.slice(other)
            if (SUMMARY.containsMatchIn(low) || BALANCE.containsMatchIn(low)) null else wayIn(whole, other, null, amounts)
        } ?: return null
        val shop = shopIn(whole, part, way, amounts) ?: parts.firstNotNullOfOrNull { if (it == part) null else shopIn(whole, it, way, amounts) }
        return Told(first, way, at, part, shop)
    }

    /** The direction [part] tells of, and where its word is. Words inside a shop's name don't count. */
    private fun wayIn(whole: Text, part: IntRange, amount: Found?, amounts: List<Found>): Pair<MoneyWay, Int>? {
        val low = whole.low.blank(shopIn(whole, part, MoneyWay.OUT, amounts)).slice(part)
        fun first(pattern: Regex): Int? = pattern.find(low)?.let { part.first + it.range.first }
        first(REFUND)?.let { return MoneyWay.IN to it }
        // "$15 spend at" is a purchase; "Spend $50" is an offer.
        val spend = amount?.let { found ->
            val after = found.range.last + 1
            if (after in part && SPEND.find(whole.low.substring(after, part.last + 1)) != null) after else null
        }
        for ((ins, outs) in listOf(STRONG_IN to STRONG_OUT, WEAK_IN to WEAK_OUT)) {
            val into = first(ins)
            val out = listOfNotNull(first(outs), spend).minOrNull()
            if (into != null && (out == null || into < out)) return MoneyWay.IN to into
            if (out != null) return MoneyWay.OUT to out
        }
        if (amount == null) return null
        val after = amount.range.last + 1
        if (after !in part) return null
        val rest = whole.low.substring(after, part.last + 1)
        // Google Wallet's "A$12.50 with Visa •••• 1234", and a bare "€12.50 at Tesco".
        return if (WITH_CARD.containsMatchIn(rest) || rest.startsWith(" at ")) MoneyWay.OUT to after else null
    }

    /**
     * What the account was charged, where the notice names the shop's currency first: Revolut's
     * "Paid €4.20 (A$7.10) at", Wise's "45 GEL spent at Glovo. That used 15.53 EUR."
     */
    private fun chargedFor(whole: Text, found: Found, amounts: List<Found>): NoticeAmount? {
        val next = amounts.firstOrNull { it.range.first > found.range.last } ?: return null
        val between = whole.low.substring(found.range.last + 1, next.range.first)
        val told = between.trim() == "(" || between.trimEnd().endsWith("that used")
        return next.amount.takeIf { told && (it.code != found.amount.code || it.mark != found.amount.mark) }
    }

    // Who it was

    private fun shopIn(whole: Text, part: IntRange, way: MoneyWay, amounts: List<Found>): IntRange? {
        val low = whole.low.slice(part)
        if (way == MoneyWay.IN) {
            // "Jane has sent you $20": the name comes first.
            SENT_YOU.find(low)?.groups?.get(1)?.range?.let { range ->
                val from = part.first + range.first
                val trimmed = trim(whole.line, from, part.first + range.last + 1)
                if (trimmed != null && fold(whole.line.substring(trimmed.first, trimmed.last + 1)) !in NOBODY) return trimmed
            }
        }
        // A transfer that came back is told by who it was sent to.
        val words = if (way == MoneyWay.OUT) OUT_OF else if (REFUND.containsMatchIn(low)) INTO + TO else INTO
        for (word in words) {
            for (match in word.findAll(low)) {
                val from = part.first + match.range.last + 1
                if (from > part.last || NOT_A_NAME.matchesAt(whole.low, from)) continue
                val start = whole.line[from]
                val named = start.isUpperCase() || start.isDigit() || whole.line.substring(from, part.last + 1).substringBefore(' ').trimEnd('.').contains('.')
                if (word === TO || word === BY) { if (!named) continue }
                val amount = amounts.firstOrNull { it.range.first >= from }?.range?.first ?: Int.MAX_VALUE
                val ends = NAME_ENDS.find(whole.low, from)?.range?.first ?: Int.MAX_VALUE
                val picture = (from..part.last).firstOrNull { isPicture(whole.line[it]) } ?: Int.MAX_VALUE
                trim(whole.line, from, minOf(part.last + 1, amount, ends).coerceAtMost(picture))?.let { return it }
            }
        }
        return null
    }

    /**
     * Who a Vietnamese transfer was with, from what stands after "Ref": "MBVCB.123.456.TRAN THI B chuyen
     * tien.CT tu 0123 TRAN THI B toi 0456 NGUYEN VAN C". Money going out names them after "toi" and a
     * number. The text before that is what the payer wrote, which for money coming in starts with their name.
     */
    private fun transferName(whole: Text, way: MoneyWay): IntRange? {
        val ref = REF.find(whole.low) ?: return null
        val from = ref.range.last + 1
        if (way == MoneyWay.OUT) {
            PAID_TO.find(whole.low, from)?.groups?.get(1)?.range?.let { return trim(whole.line, it.first, it.last + 1) }
        }
        var at = from
        for (part in whole.line.substring(from).split('.')) {
            // Numbers of the bank's own stand before the words, or make up the whole part.
            val codes = LEADING_CODES.find(fold(part))?.value.orEmpty()
            val piece = part.drop(codes.length)
            val start = at + codes.length
            at += part.length + 1
            val low = fold(piece).trim()
            if (low.count { it.isLetter() } < 2 || low == "mbvcb" || low.startsWith("ct tu")) continue
            val transfer = TRANSFER_WORDS.find(fold(piece))
            val paid = PAID_FOR.find(fold(piece))
            return when {
                paid != null && paid.range.last + 1 < piece.length -> trim(whole.line, start + paid.range.last + 1, start + piece.length)
                // The account's own name, as everything sent from it says.
                way == MoneyWay.OUT && transfer != null -> null
                transfer != null -> trim(whole.line, start, start + transfer.range.first)
                else -> trim(whole.line, start, start + piece.length)
            }
        }
        return null
    }

    /** A title that names the shop or person, without pictures and "Joint · ". Null for "Card payment" and the like. */
    private fun nameIn(title: String, app: NoticeApp): String? {
        val plain = title.filterNot(::isPicture).replace(Regex("\\s+"), " ").trim().substringAfterLast(" · ").trim()
        if (plain.count { it.isLetterOrDigit() } < 2 || plain.none { it.isLetter() } || isAppName(plain, app)) return null
        if (amountsIn(plain).isNotEmpty()) return null
        val words = fold(plain).split(Regex("[^\\p{L}\\d']+")).filter { it.isNotEmpty() }
        return plain.takeUnless { words.all { it in TITLE_WORDS || it.all(Char::isDigit) } }
    }

    private fun isAppName(title: String, app: NoticeApp): Boolean {
        val low = fold(title).filter { it.isLetterOrDigit() }
        return low.isEmpty() || low == fold(app.name).filter { it.isLetterOrDigit() } || low in APP_NAMES
    }

    /** Emoji and other pictures, which a shop's name is cut at. The card dots and currency marks are none. */
    private fun isPicture(c: Char): Boolean = c.isSurrogate() || c == '️' || Character.getType(c) == Character.OTHER_SYMBOL.toInt()

    /** The text from [from] up to [until], without the spaces and stops around it, or null for none. */
    private fun trim(line: String, from: Int, until: Int): IntRange? {
        var a = from
        var b = until.coerceAtMost(line.length)
        while (a < b && (line[a].isWhitespace() || line[a] in "\"':;,-")) a++
        while (b > a && (line[b - 1].isWhitespace() || line[b - 1] in "\"':;,.-!?")) b--
        return if (line.substring(a, b.coerceAtLeast(a)).any { it.isLetterOrDigit() }) a until b else null
    }

    private fun String.slice(range: IntRange): String = substring(range.first, range.last + 1)

    private fun String.blank(range: IntRange?): String =
        if (range == null) this else replaceRange(range.first, range.last + 1, " ".repeat(range.last - range.first + 1))

    // The words. All are looked for in folded text, so Vietnamese ones are written without accents.

    /** Marks of one currency. The shared ones are in [NoticeAmount.SHARED_MARKS]. */
    private val SYMBOLS = mapOf(
        "A$" to "AUD", "AU$" to "AUD", "US$" to "USD", "NZ$" to "NZD", "HK$" to "HKD", "NT$" to "TWD", "S$" to "SGD",
        "C$" to "CAD", "CA$" to "CAD", "R$" to "BRL", "€" to "EUR", "£" to "GBP", "₫" to "VND", "đ" to "VND", "Đ" to "VND",
        "đồng" to "VND", "₹" to "INR", "₩" to "KRW", "฿" to "THB", "₺" to "TRY", "₽" to "RUB", "₴" to "UAH", "₱" to "PHP",
        "₪" to "ILS", "₦" to "NGN", "₭" to "LAK", "៛" to "KHR", "zł" to "PLN", "Kč" to "CZK", "RM" to "MYR", "Rp" to "IDR",
    )

    private val THOUSANDTHS = setOf("BHD", "JOD", "KWD", "OMR")
    private val CODES: Set<String> = Currencies.all.mapTo(linkedSetOf()) { it.code } + "VNĐ"

    private val AMOUNT: Regex = run {
        val codes = CODES.joinToString("|")
        val marks = (SYMBOLS.keys + NoticeAmount.SHARED_MARKS.keys).sortedByDescending { it.length }.joinToString("|") { Regex.escape(it) }
        val number = "(?:\\d{1,3}(?:[ .,']\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d+)?)(?![\\d])(?![.,]\\d)"
        Regex(
            "(?<![\\p{L}\\d])(?:($codes) ?[$€£¥₫]?|($marks)) ?($number)(?: ?($codes)(?!\\p{L}))?" +
                "|(?<![\\d.,])($number) ?(?:($marks|$codes)(?!\\p{L}))",
        )
    }

    private val SHORT_FORMS = setOf("st", "mt", "dr", "mr", "mrs", "ms")

    /** Starts a new part in the middle of a line. "New Balance", the shop, isn't followed by an amount. */
    private val BREAK = Regex(
        "\\b(?:(?:your|[a-z]{3}|available|pocket|current|remaining|account|new) )*balance ?(?:: ?|is |now |of )|" +
            "\\bavailable (?:credit|balance)\\b|\\bcredit available\\b|\\bspent today\\b|\\bso far\\b|\\bso du\\b|\\bsd(?= |:)",
    )

    private val BALANCE = Regex("\\b(?:balance|available|limit|so du|sd|han muc)\\b")
    private val SUMMARY = Regex("\\bso far\\b|\\b(?:this|last|past) (?:week|month|year|\\d+ days)\\b|\\bspent today\\b|\\btuan nay\\b|\\bthang nay\\b")

    /** What makes a notice a secret, not a purchase. Nothing of it is kept, whatever else it says. */
    private val SECRET = Regex(
        "\\botp\\b|\\bone[- ]time\\b|\\bpass ?code\\b|\\bverif(?:y|ication)\\b|\\b(?:security|your|use|login|sign-in) code\\b|" +
            "\\bcode(?: is|:| \\d)|\\d{4,8} is your\\b|\\bapprove\\b|\\bauthori[sz]e\\b|\\bconfirm (?:this|the|your|it)\\b|\\bma xac thuc\\b|\\bxac thuc\\b",
    )
    private val DECLINED = Regex("\\b(?:declined|unsuccessful|not successful|failed|rejected|khong thanh cong|that bai|tu choi)\\b")

    /** Not yet, not at all, or "Spend $50 and get". Only up to the amount's own sentence: "If you couldn't recognise this, call us" may follow. */
    private val NOT_DONE = Regex(
        "\\bis due\\b|\\bdue (?:today|tomorrow|on|soon|in|by|date)\\b|\\boverdue\\b|\\bscheduled\\b|\\bupcoming\\b|" +
            "\\bwill (?:be|leave|come out|go out|renew)\\b|\\brequest(?:ed|s|ing)?\\b|\\breminder\\b|\\babout to\\b|" +
            "\\bspend [a-z]{0,2}[$€£¥₫\\d]|\\bcould(?:n't| not)\\b|\\binsufficient\\b|\\bnot enough\\b|\\bblocked\\b|\\bkhong du\\b",
    )

    /** The bill was one already, and this changes or undoes it: left to be read by a person. */
    private val CHANGED = Regex("\\b(?:reverted|reversed|cancell?ed|payment updated|temporary hold|on hold|pre-?authori[sz]ation)\\b")
    private val OFFER = Regex(
        "\\b(?:offer|earn|win|get|save|up to|discount|voucher|promo\\w*|uu dai|khuyen mai|giam gia|trung thuong)\\b|% (?:off|back)",
    )
    private val NO_MONEY_MOVED = Regex(
        "${OFFER.pattern}|${BALANCE.pattern}|${DECLINED.pattern}|${NOT_DONE.pattern}|${SUMMARY.pattern}|" +
            "\\b(?:statement|budget|goal|bonus|rewards?|points|free|from only|per month|a month|hoan tien toi da)\\b",
    )

    private val REFUND = Regex("\\brefund(?:ed|s)?\\b|\\breimbursed\\b|\\bhoan tien\\b")
    private val STRONG_IN = Regex(
        "\\b(?:sent you|paid you|received(?! by)|credited|topped up|deposited|(?:been|were|got|getting) paid(?! at| to| by)|been sent money|incoming|" +
            "nhan duoc|da nhan|ghi co|nap tien)\\b",
    )
    private val STRONG_OUT = Regex(
        "\\b(?:spent|paid(?! you| into)|sent(?! you| money)|withdrew|withdrawn|purchased?|charged|debited|" +
            "su dung tai|thanh toan|chi tieu|rut tien|ghi no|da chuyen)\\b",
    )
    private val WEAK_IN = Regex("\\b(?:deposit|payment from|transfer from|transferred from|direct credit|credit of|top[- ]?up|salary|paid into|into your account)\\b")
    private val WEAK_OUT = Regex(
        "\\b(?:payment(?! (?:received|from))|transfer(?:red)?(?! (?:from|in)\\b)|transaction(?=.* at )|debit(?! card)|withdrawal|" +
            "giao dich(?=.* tai )|chuyen tien|chuyen khoan)\\b",
    )
    private val SPEND = Regex("^ (?:[a-z]+ )?spend\\b")
    private val WITH_CARD = Regex("^ with .*(?:visa|mastercard|amex|debit|credit|eftpos|card|\\d{4}\\b)")
    private val CARD = Regex("(?:[•·*]{2,}|\\.{2,}|\\bx{2,}|\\bending(?: in| with)?|\\bcard) ?-? ?(\\d{3,4})\\b")
    private val ON_CATEGORY = Regex("(?i)\\bspent [^ ]+ on (\\p{L}[\\p{L}&,' -]{1,39}?)(?= at |[.!\\n]|$)")

    private val AT = Regex("\\bat |\\btai ")
    private val TO = Regex("\\bto ")
    private val FROM = Regex("\\bfrom ")
    private val BY = Regex("\\bby ")
    private val NOW_IN = Regex("\\bnow in ")
    private val OUT_OF = listOf(AT, TO, NOW_IN, FROM)
    private val INTO = listOf(FROM, BY, AT)
    private val SENT_YOU = Regex("^\\W*(.{2,60}?) (?:has |have )?(?:sent|paid) you\\b")
    private val NOBODY = setOf("you", "you've", "someone", "has", "they", "we", "we've")

    /** What follows "at", "to" or "from" without being a name: the account itself, or a time. */
    private val NOT_A_NAME = Regex("(?:your|you|my|the|an?) (?:\\w+ )*(?:account|card|bank|wallet|balance)\\b|your\\b|you\\b|account\\b|a/c\\b|\\d{1,2}(?:[:.]\\d\\d)? ?(?:am|pm)?\\b(?![-'])")
    private val NAME_ENDS = Regex(
        " (?:with|using|via|ending|so tien|luc|ngay) |'s account\\b| (?:to|from|into|in|on) your\\b| on (?=\\d|card|visa|mastercard|" +
            "(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* ?\\d*\\b)| at (?=\\d)| for (?=[a-z]{0,2}[\\d\$€£¥₫])|" +
            " (?:was|were|has|have|failed|declined|couldn't|didn't|received|khong|thanh cong|that bai)\\b| is (?:complete|now|pending|being|due|successful|scheduled|on|not)\\b|, | [-–—|] |[(\\[!?;:\\n]",
    )

    private val REF = Regex("\\bref\\b ?[:.]? ?")
    private val PAID_TO = Regex("\\b(?:toi|den) ?\\d{6,} ?(\\p{L}[\\p{L} ]{2,59})")
    private val LEADING_CODES = Regex("^ ?(?:(?=[a-z]*\\d)[a-z\\d]+(?: |$))+")
    private val TRANSFER_WORDS = Regex("\\b(?:chuyen tien|chuyen khoan|chuyen|transfer|ck|ct|gui)\\b")
    private val PAID_FOR = Regex("\\b(?:thanh toan|tra tien|mua hang|tt)(?: cho| tai)? ")

    private val APP_NAMES = setOf("commbank", "netbank", "westpac", "googlewallet", "googlepay", "wallet", "revolut", "vietcombank", "vcb", "vcbdigibank", "thongbaovcb", "wise", "paypal")

    /** Words that make a title a heading and not a shop, when it has no others. */
    private val TITLE_WORDS = setOf(
        "a", "an", "the", "your", "you", "you've", "you're", "we", "we've", "it's", "its", "on", "in", "out", "of", "to", "from", "is", "was", "has", "have",
        "been", "just", "new", "with", "and", "for", "at", "way", "made", "got", "money", "payment", "payments", "paid", "purchase", "purchases", "card", "debit",
        "credit", "visa", "mastercard", "transaction", "transactions", "transfer", "transferred", "sent", "received", "refund", "refunded", "arrived", "spend",
        "spending", "spent", "deposit", "withdrawal", "account", "activity", "alert", "alerts", "notification", "notifications", "update", "successful",
        "success", "complete", "completed", "confirmed", "accepted", "approved", "mobile", "incoming", "outgoing", "instant", "cash", "cleared", "online", "contactless", "direct", "fast", "that", "pay", "day", "security",
        "hold", "temporary", "reminder", "declined", "reverted", "updated", "joint", "top", "up", "balance", "low", "bank", "banking",
        "thong", "bao", "bien", "dong", "so", "du", "giao", "dich", "the", "tai", "khoan", "chi", "tieu", "chuyen", "tien", "nhan", "moi", "thanh", "toan", "vcb",
    )
}

/** A shop's name, from the way a bank or a card terminal writes it. */
object ShopName {
    const val MAX_LENGTH = 80

    /** What card terminals put before the shop's name. */
    private val PREFIX = Regex("^(?:sq|sp|tst|zlr|ls|lsp|iz|smp|ezi|pp|paypal|py|dnh|fsp) ?\\* ?", RegexOption.IGNORE_CASE)
    private val COUNTRY = Regex(" (?:AU|AUS|AUSTRALIA|NS|NSW|VIC|QLD|VN|VNM|SG|SGP|US|USA|GB|GBR|NZ|NZL|IE|IRL|NL|NLD|JP|JPN)$")
    private val CITY = Regex(
        " (?:SYDNEY|MELBOURNE|BRISBANE|PERTH|ADELAIDE|CANBERRA|HOBART|DARWIN|HA NOI|HANOI|HO CHI MINH|HOCHIMINH|HCM|DA NANG|SINGAPORE|LONDON|DUBLIN|AMSTERDAM|TOKYO)$",
        RegexOption.IGNORE_CASE,
    )
    private val STORE_NUMBER = Regex(" (?:#? ?\\d{3,})$")

    /**
     * "SQ *SANDWICH CO 0412 SYDNEY AU" as "Sandwich Co". The city goes only after a country did, so
     * "Cafe Sydney" keeps its own, and nothing goes that would leave no name.
     */
    fun tidy(written: String): String {
        var name = written.replace(Regex("\\s+"), " ").trim()
        fun drop(pattern: Regex): Boolean {
            val shorter = name.replace(pattern, "").trim()
            if (shorter == name || shorter.none { it.isLetter() }) return false
            name = shorter
            return true
        }
        drop(PREFIX)
        while (drop(COUNTRY)) drop(CITY)
        if (shouted(name)) drop(STORE_NUMBER)
        return (if (shouted(name)) calm(name) else name).take(MAX_LENGTH)
    }

    /** The same shop however it is written: plain letters and digits, so "COLES 0412" and "Coles" are one. */
    fun key(written: String): String = NoticeReader.fold(Normalizer.normalize(tidy(written), Normalizer.Form.NFC)).filter { it.isLetterOrDigit() }

    /** Which of two names for one purchase reads better: the one not in capitals, then the one without digits. */
    fun cleaner(a: String?, b: String?): String? {
        if (a.isNullOrBlank() || b.isNullOrBlank()) return a?.ifBlank { null } ?: b?.ifBlank { null }
        fun mess(name: String) = (if (shouted(name)) 2 else 0) + (if (name.any { it.isDigit() || it == '*' }) 1 else 0)
        return if (mess(b) < mess(a)) b else a
    }

    private fun shouted(name: String): Boolean = name.none { it.isLowerCase() } && name.any { it.isLetter() }

    /** Capitals made into a name, leaving what is written that way anyway: "KFC", "IKEA", "JB Hi-Fi". */
    private fun calm(name: String): String {
        if (name.length <= 4 && ' ' !in name) return name
        return Regex("\\p{L}+(?:'\\p{L}+)?").replace(name) { word ->
            val vowels = NoticeReader.fold(word.value).any { it in "aeiouy" }
            if (!vowels && word.value.length <= 4) word.value else word.value.lowercase().replaceFirstChar(Char::uppercaseChar)
        }
    }
}
