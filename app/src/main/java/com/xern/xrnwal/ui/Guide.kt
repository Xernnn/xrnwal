package com.xern.xrnwal.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Guide
import com.xern.xrnwal.data.GuideMarks

// The Guide, in Mine: chapters from the first bill to the deep end, each step with a picture and Try it,
// and every feature the app has, one line each. The only pages that explain anything.

/** Opens the page a step or feature is about ([Guide]'s links). Back leads to the Guide again. */
internal fun openGuideLink(link: String, nav: NavHostController, ui: AppUi) {
    when {
        link == "add" -> nav.addBill()
        link == "add:transfer" -> nav.navigate("edit?type=${BillType.TRANSFER}")
        link.startsWith("tab:") -> {
            ui.openTab(link.removePrefix("tab:").toInt())
            nav.navigate(START)
        }
        else -> nav.navigate(link)
    }
}

@Composable
private fun rememberGuide(): Guide {
    val context = LocalContext.current
    return remember { Guide.read(context) }
}

@Composable
fun GuideScreen() {
    val guide = rememberGuide()
    val nav = LocalNav.current
    val ui = LocalAppUi.current
    val context = LocalContext.current
    var search by rememberSaveable { mutableStateOf("") }
    // Read again on coming back from a chapter, which may have finished it.
    val done = remember { GuideMarks(context).done() }
    val found = remember(guide, search) { guide.search(search) }
    Page("Guide") {
        ScrollBody {
            WalletField(search, { search = it }, Modifier.fillMaxWidth(), "Search")
            found.chapters.groupBy { it.level }.forEach { (level, chapters) ->
                Column {
                    SectionTitle(level, Modifier.padding(bottom = 8.dp))
                    Panel {
                        chapters.forEachIndexed { i, chapter ->
                            if (i > 0) Divider()
                            ChapterRow(chapter, chapter.id in done) { nav.navigate("guide/${chapter.id}") }
                        }
                    }
                }
            }
            if (found.features.isNotEmpty()) SectionTitle("Everything it can do")
            found.features.forEach { group ->
                Column {
                    Muted(group.title, Modifier.padding(bottom = 8.dp))
                    Panel {
                        group.items.forEachIndexed { i, feature ->
                            if (i > 0) Divider()
                            ListRow(feature.title) { feature.phone?.let { openGuideLink(it, nav, ui) } }
                        }
                    }
                }
            }
            if (found.chapters.isEmpty() && found.features.isEmpty()) EmptyNote("Nothing found")
        }
    }
}

@Composable
private fun ChapterRow(chapter: Guide.Chapter, done: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(chapter.icon, 30.dp)
        Text(chapter.title, Modifier.weight(1f).padding(horizontal = 14.dp), style = MaterialTheme.typography.bodyLarge)
        if (done) Icon(Icons.Filled.Check, "Read", Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun GuideChapterScreen(id: String) {
    val guide = rememberGuide()
    val at = guide.chapters.indexOfFirst { it.id == id }
    val chapter = guide.chapters.getOrNull(at) ?: return
    val next = guide.chapters.getOrNull(at + 1)
    val nav = LocalNav.current
    val ui = LocalAppUi.current
    val context = LocalContext.current
    val world = rememberGuideWorld()
    Page(chapter.title) {
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(34.dp),
        ) {
            items(chapter.steps) { step ->
                Column {
                    Text(step.title, style = MaterialTheme.typography.titleLarge)
                    Text(step.words, Modifier.padding(top = 6.dp, bottom = 14.dp), style = MaterialTheme.typography.bodyLarge)
                    when {
                        step.pic != null -> GuidePictureView(step.pic, world)
                        step.icon != null -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Glyph(step.icon, 84.dp) }
                    }
                    step.`try`.phone?.let { link ->
                        GhostButton("Try it", Modifier.fillMaxWidth().padding(top = 12.dp)) { openGuideLink(link, nav, ui) }
                    }
                }
            }
            item {
                PrimaryButton(if (next == null) "Done" else "Next: ${next.title}", Modifier.fillMaxWidth().navigationBarsPadding()) {
                    GuideMarks(context).finish(chapter.id)
                    if (next == null) nav.leavePage() else nav.navigate("guide/${next.id}") { popUpTo("guide/{chapter}") { inclusive = true } }
                }
            }
        }
    }
}
