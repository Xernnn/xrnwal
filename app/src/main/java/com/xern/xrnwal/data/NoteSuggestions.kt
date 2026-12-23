package com.xern.xrnwal.data

import com.xern.xrnwal.domain.NoticeReader
import java.text.Normalizer

/**
 * The notes offered under the bill page's chips with Enable note recommendations on: those of the bills
 * in [categoryId] of the ledgers in use, newest first, each once, [count] of them. Typing narrows them to
 * the ones holding what is [typed], in any case and with or without accents, but never the very note
 * typed. The laptop page's is web/lib/editor.js's noteSuggestions.
 */
fun Snapshot.noteSuggestions(categoryId: Long?, typed: String = "", count: Int = 3): List<String> {
    val notes = billsInUse.asSequence().filter { it.categoryId == categoryId && it.note.isNotEmpty() }.map { it.note }.distinct()
    val own = composed(typed).trim()
    if (own.isEmpty()) return notes.take(count).toList()
    val words = NoticeReader.fold(own)
    return notes.map { it to composed(it) }
        .filter { (_, plain) -> words in NoticeReader.fold(plain) && plain.trim() != own }
        .map { it.first }.take(count).toList()
}

/** [text] with each letter and its accents as one character, as [NoticeReader.fold] takes them. */
private fun composed(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFC)
