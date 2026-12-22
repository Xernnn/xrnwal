package com.xern.xrnwal.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * The Guide's text (assets/guide.json, the same file as the laptop page's web/guide.json): chapters of
 * steps from the first bill to the deep end, and every feature on a line of its own. A link is a page's
 * route, "tab:n" for a bottom tab, or "add" for the add page ("add:transfer" on its Transfer tab).
 */
@Serializable
data class Guide(val chapters: List<Chapter>, val features: List<Group>) {
    @Serializable
    data class Chapter(
        val id: String,
        val level: String,
        val icon: String,
        val title: String,
        val steps: List<Step>,
        /** "phone" or "web" for a chapter the other hasn't got. */
        val only: String? = null,
    )

    /** [text] is one for both, or one each under "phone" and "web". */
    @Serializable
    data class Step(
        val title: String,
        val text: JsonElement,
        val pic: String? = null,
        val icon: String? = null,
        val `try`: Link = Link(),
    ) {
        val words: String get() = ((text as? JsonObject)?.getValue("phone") ?: text).jsonPrimitive.contentOrNull.orEmpty()
    }

    @Serializable
    data class Link(val phone: String? = null, val web: String? = null)

    @Serializable
    data class Group(val title: String, val items: List<Feature>)

    @Serializable
    data class Feature(val title: String, val phone: String? = null, val web: String? = null)

    /** What the phone has of it. */
    fun onPhone() = Guide(
        chapters.filter { it.only != "web" },
        features.map { group -> group.copy(items = group.items.filter { it.phone != null }) }.filter { it.items.isNotEmpty() },
    )

    /** The chapters and features where every word of [text] is somewhere: a chapter's title or its steps', or a feature's line or group. */
    fun search(text: String): Guide {
        val words = text.lowercase().split(' ').filter { it.isNotEmpty() }
        if (words.isEmpty()) return this
        fun holds(vararg parts: String): Boolean = parts.joinToString(" ").lowercase().let { all -> words.all { it in all } }
        return Guide(
            chapters.filter { c -> holds(c.title, *c.steps.flatMap { listOf(it.title, it.words) }.toTypedArray()) },
            features.map { group -> group.copy(items = group.items.filter { holds(group.title, it.title) }) }.filter { it.items.isNotEmpty() },
        )
    }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        fun parse(text: String): Guide = json.decodeFromString(text)

        fun read(context: Context): Guide = parse(context.assets.open("guide.json").bufferedReader().use { it.readText() }).onPhone()
    }
}

/** The chapters read to their end. Kept on this phone, not synced. */
class GuideMarks(private val prefs: SharedPreferences) {
    constructor(context: Context) : this(context.getSharedPreferences("guide", Context.MODE_PRIVATE))

    fun done(): Set<String> = prefs.getStringSet(DONE, emptySet()).orEmpty().toSet()

    fun finish(chapter: String): Set<String> = (done() + chapter).also { prefs.edit().putStringSet(DONE, it).apply() }

    private companion object {
        const val DONE = "done"
    }
}
