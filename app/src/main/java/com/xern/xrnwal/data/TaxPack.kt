package com.xern.xrnwal.data

import com.xern.xrnwal.domain.Csv
import com.xern.xrnwal.domain.DateRange
import com.xern.xrnwal.domain.Money
import com.xern.xrnwal.domain.PeriodRules
import java.io.File
import java.io.OutputStream
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.math.abs
import kotlin.math.sign

/**
 * The tax pack of a financial year (docs/next.md part 4), by the rule of docs/cases/taxpack.json, which
 * the laptop page (web/lib/tax.js) runs against the same cases: each tax label's bills with what they
 * count for and their total, how many have no receipt photo, and income by category. Saved as a CSV and
 * a zip of the receipts, named the same on every device.
 */
object TaxPack {
    /** A labelled bill, with what it counts for in the base currency and its receipt's name in the zip. */
    data class Line(val bill: Bill, val counted: Long, val receipt: String?)

    data class Label(val kind: TaxKind, val lines: List<Line>) {
        val total: Long get() = lines.sumOf { it.counted }
    }

    /** Income under one top-level category: [categoryId] null for "Uncategorised". */
    data class Income(val categoryId: Long?, val name: String, val cents: Long)

    data class Pack(
        val year: Int,
        val range: DateRange,
        /** "FY 2026–27". */
        val label: String,
        /** The files' name: "xrnwal-tax-2026-27". */
        val name: String,
        val labels: List<Label>,
        /** Labelled bills without a photo. */
        val missing: Int,
        val income: List<Income>,
    ) {
        val count: Int get() = labels.sumOf { it.lines.size }
    }

    /**
     * [cents] at [rate] in the base currency, rounded half away from zero, as docs/cases/allocation.json's
     * ownBase (web/lib/allocation.js toBase). Written here rather than borrowed, so the pack keeps its
     * own rule.
     */
    fun toBase(cents: Long, rate: Double): Long {
        val value = cents * rate
        return (value.sign * Math.round(abs(value)).toDouble()).toLong()
    }

    /**
     * What a labelled bill counts for: an expense, what it cost less what people owe for it (its shares,
     * only when it wasn't paid from a person); an income, its whole amount taken off.
     */
    fun counted(bill: Bill, sharedCents: Long, paidByPerson: Boolean): Long =
        if (bill.type == BillType.INCOME) {
            -toBase(bill.amountCents, bill.rate)
        } else {
            toBase(bill.amountCents - if (paidByPerson) 0 else sharedCents, bill.rate)
        }

    /** "xrnwal-tax-2026-27", or "xrnwal-tax-2026" when the year starts in January. */
    fun fileName(label: String): String = "xrnwal-tax-" + label.removePrefix("FY ").replace('–', '-')

    /**
     * The pack of financial year [year] (the year it starts in). Every ledger's expenses and incomes on
     * their own day. [readable] says whether a photo can be had for the zip: one that can't gets no
     * receipt name, though it still has a photo as far as [Pack.missing] goes.
     */
    fun build(s: Snapshot, year: Int, rules: PeriodRules, readable: (String) -> Boolean = { true }): Pack {
        val range = rules.fyRange(year)
        val kinds = s.taxKinds.sortedWith(compareBy({ it.sort }, { it.id }))
        val known = kinds.mapTo(HashSet()) { it.id }
        val persons = (s.people + s.accounts).filter { it.kind == AccountKind.PERSON }.mapTo(HashSet()) { it.id }
        val shares = HashMap<Long, Long>()
        s.billShares.forEach { shares[it.billId] = (shares[it.billId] ?: 0L) + it.amountCents }
        val inYear = s.bills
            .filter { (it.type == BillType.EXPENSE || it.type == BillType.INCOME) && it.date in range }
            .sortedWith(compareBy({ it.date }, { it.id }))
        val labelled = inYear.filter { it.taxId != null && it.taxId in known }

        val taken = HashSet<String>()
        val labels = kinds.mapNotNull { kind ->
            val bills = labelled.filter { it.taxId == kind.id }
            if (bills.isEmpty()) return@mapNotNull null
            Label(
                kind,
                bills.map { bill ->
                    val counts = counted(bill, shares[bill.id] ?: 0L, bill.accountId != null && bill.accountId in persons)
                    Line(bill, counts, receiptName(s, bill, readable, taken))
                },
            )
        }

        val byCategory = LinkedHashMap<Long?, Income>()
        inYear.filter { it.type == BillType.INCOME }.forEach { bill ->
            val top = s.topCategory(bill.categoryId)
            val at = byCategory[top?.id] ?: Income(top?.id, top?.name ?: "Uncategorised", 0)
            byCategory[top?.id] = at.copy(cents = at.cents + toBase(bill.amountCents, bill.rate))
        }
        val income = byCategory.values.sortedWith(compareByDescending<Income> { it.cents }.thenBy { it.name })

        val label = rules.fyLabel(year)
        return Pack(year, range, label, fileName(label), labels, labelled.count { it.photo.isNullOrEmpty() }, income)
    }

    /** A photo's extension in lower case when it is one to five letters or digits, else jpg. */
    fun extensionOf(photo: String): String {
        val at = photo.lastIndexOf('.')
        val ext = if (at < 0) "" else photo.substring(at + 1).lowercase()
        return if (ext.matches(EXTENSION)) ext else "jpg"
    }

    /**
     * [text] fit for a file name: each of \ / : * ? " < > | and control characters a space, runs of white
     * space (JavaScript's \s, as the page has it) one space, trimmed, cut to 60 UTF-16 units and trimmed again.
     */
    fun fileWords(text: String?): String =
        (text ?: "").replace(UNSAFE, " ").replace(SPACES, " ").trim(' ').take(60).trim(' ')

    /** "2026-07-03 189.00 Train to conference.jpg": a name not yet [taken] (in lower case), which it then takes. */
    private fun receiptName(s: Snapshot, bill: Bill, readable: (String) -> Boolean, taken: MutableSet<String>): String? {
        val photo = bill.photo
        if (photo.isNullOrEmpty() || !readable(photo)) return null
        val words = fileWords(bill.note).ifEmpty { fileWords(s.categoryById[bill.categoryId]?.name) }.ifEmpty { "Bill" }
        val stem = "${bill.date} ${Money.fromCents(bill.amountCents).toPlainString()} $words"
        val ext = extensionOf(photo)
        var name = "$stem.$ext"
        var n = 2
        while (name.lowercase() in taken) name = "$stem (${n++}).$ext"
        taken += name.lowercase()
        return name
    }

    val HEADER = listOf("Kind", "Label", "Date", "Category", "Note", "Amount", "Currency", "Counted", "Receipt")

    /** The pack as a CSV (a byte order mark, CR LF): each label's bills, then its total; then income by category. */
    fun csv(s: Snapshot, pack: Pack): String {
        fun cents2(cents: Long) = Money.fromCents(cents).toPlainString()
        val rows = mutableListOf(HEADER)
        pack.labels.forEach { label ->
            label.lines.forEach { line ->
                val bill = line.bill
                rows += listOf(
                    "Bill", label.kind.name, bill.date.toString(), s.categoryById[bill.categoryId]?.name.orEmpty(), bill.note,
                    cents2(bill.amountCents), bill.currency, cents2(line.counted), line.receipt.orEmpty(),
                )
            }
            rows += listOf("Total", label.kind.name, "", "", "", "", "", cents2(label.total), "")
        }
        pack.income.forEach { rows += listOf("Income", "", "", it.name, "", "", "", cents2(it.cents), "") }
        return Csv.write(rows)
    }

    /**
     * The receipts, stored rather than compressed (photos are compressed already), under their names in
     * the CSV's order. A photo on two bills goes in twice. [file] finds a photo by its stored name.
     */
    fun zip(pack: Pack, out: OutputStream, file: (String) -> File) {
        ZipOutputStream(out).use { zip ->
            zip.setMethod(ZipOutputStream.STORED)
            pack.labels.flatMap { it.lines }.forEach { line ->
                val name = line.receipt ?: return@forEach
                val bytes = runCatching { file(line.bill.photo!!).readBytes() }.getOrNull() ?: return@forEach
                val entry = ZipEntry(name).apply {
                    method = ZipEntry.STORED
                    size = bytes.size.toLong()
                    compressedSize = bytes.size.toLong()
                    crc = CRC32().apply { update(bytes) }.value
                }
                zip.putNextEntry(entry)
                zip.write(bytes)
                zip.closeEntry()
            }
        }
    }

    private val EXTENSION = Regex("[a-z0-9]{1,5}")
    private val UNSAFE = Regex("[\\\\/:*?\"<>|\\u0000-\\u001f\\u007f]")
    private val SPACES = Regex("[\\t\\n\\u000b\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+")
}
