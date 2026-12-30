package com.xern.xrnwal.domain

/**
 * RFC 4180 reading and writing. A cell a spreadsheet would work out as a formula is written behind a
 * [GUARD], so it stays the text it is; docs/cases/csv-guard.json has the rules, which the laptop page
 * shares.
 */
object Csv {
    /**
     * A no-break space: spreadsheets show it as nothing and don't skip it when they look for a formula,
     * and a reader that trims a cell, as every version of this app does, drops it with no rule of its own.
     */
    private const val GUARD = '\u00A0'
    private const val STARTS_A_FORMULA = "=+-@\t\r"
    private val NEGATIVE = Regex("-[0-9]+([.][0-9]+)?")

    fun parse(input: String): List<List<String>> {
        val text = input.removePrefix("\uFEFF")
        val rows = mutableListOf<List<String>>()
        var row = mutableListOf<String>()
        val cell = StringBuilder()
        var quoted = false
        var index = 0
        while (index < text.length) {
            val c = text[index]
            when {
                quoted && c == '"' && text.getOrNull(index + 1) == '"' -> {
                    cell.append('"')
                    index++
                }
                quoted && c == '"' -> quoted = false
                quoted -> cell.append(c)
                c == '"' -> quoted = true
                c == ',' -> {
                    row += cell.toString()
                    cell.clear()
                }
                c == '\n' || c == '\r' -> {
                    if (c == '\r' && text.getOrNull(index + 1) == '\n') index++
                    row += cell.toString()
                    cell.clear()
                    if (row.any { it.isNotBlank() }) rows += row
                    row = mutableListOf()
                }
                else -> cell.append(c)
            }
            index++
        }
        if (cell.isNotEmpty() || row.isNotEmpty()) {
            row += cell.toString()
            if (row.any { it.isNotBlank() }) rows += row
        }
        return rows
    }

    fun write(rows: List<List<String>>): String = buildString {
        append('\uFEFF')
        rows.forEach { row ->
            append(row.joinToString(",") { escape(guard(it)) })
            append("\r\n")
        }
    }

    /** Whether [cell] starts as a formula does, or with a guard of its own, which must read back as text. */
    private fun needsGuard(cell: String) = cell.isNotEmpty() && (cell[0] == GUARD || cell[0] in STARTS_A_FORMULA)

    private fun guard(cell: String) = if (needsGuard(cell) && !NEGATIVE.matches(cell)) GUARD + cell else cell

    /** The text of a cell [write] wrote: whole behind its guard, else without the spaces around it. */
    fun text(cell: String): String =
        if (cell.startsWith(GUARD) && needsGuard(cell.substring(1))) cell.substring(1) else cell.trim()

    private fun escape(cell: String): String =
        if (cell.any { it == ',' || it == '"' || it == '\n' || it == '\r' }) {
            "\"" + cell.replace("\"", "\"\"") + "\""
        } else {
            cell
        }
}
