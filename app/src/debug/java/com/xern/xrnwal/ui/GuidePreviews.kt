package com.xern.xrnwal.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.xern.xrnwal.data.Settings
import com.xern.xrnwal.data.Snapshot

// The Guide drawn without a phone: android preview render "?:app" --fqn=com.xern.xrnwal.ui.GuidePreviewsKt.<Name>.

private val light = Settings(themeMode = Settings.THEME_LIGHT)

@Preview(name = "Guide", widthDp = 393, heightDp = 3000)
@Composable
fun GuidePreview() = Frame(snapshot = Snapshot()) { GuideScreen() }

@Preview(name = "Guide light", widthDp = 393, heightDp = 873)
@Composable
fun GuideLightPreview() = Frame(settings = light, snapshot = Snapshot()) { GuideScreen() }

@Preview(name = "Guide chapter", widthDp = 393, heightDp = 2600)
@Composable
fun GuideChapterPreview() = Frame(snapshot = Snapshot()) { GuideChapterScreen("first-bill") }

@Preview(name = "Guide chapter light", widthDp = 393, heightDp = 2600)
@Composable
fun GuideChapterLightPreview() = Frame(settings = light, snapshot = Snapshot()) { GuideChapterScreen("splitting") }

/** Twelve pictures from the [from]th on, each under its name, in two columns. */
@Composable
private fun Pictures(from: Int, settings: Settings = Settings()) = Frame(settings = settings, snapshot = Snapshot()) {
    val world = rememberGuideWorld()
    Row(Modifier.padding(10.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        guidePictures.keys.drop(from).take(12).chunked(6).forEach { names ->
            Column(Modifier.weight(1f)) {
                names.forEach { name ->
                    Text(name, Modifier.padding(top = 10.dp, bottom = 2.dp))
                    GuidePictureView(name, world)
                }
            }
        }
    }
}

@Preview(name = "Pictures 1", widthDp = 720, heightDp = 3000)
@Composable
fun Pictures1Preview() = Pictures(0)

@Preview(name = "Pictures 2", widthDp = 720, heightDp = 3000)
@Composable
fun Pictures2Preview() = Pictures(12, light)

@Preview(name = "Pictures 3", widthDp = 720, heightDp = 3000)
@Composable
fun Pictures3Preview() = Pictures(24)

@Preview(name = "Pictures 4", widthDp = 720, heightDp = 3000)
@Composable
fun Pictures4Preview() = Pictures(36)
