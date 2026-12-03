package com.xern.xrnwal.work

import android.content.Context
import android.content.Intent
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.xern.xrnwal.MainActivity
import com.xern.xrnwal.R
import com.xern.xrnwal.data.BillTemplate
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.templateLabel
import com.xern.xrnwal.ui.Art

/**
 * The templates in the app icon's long-press menu, each opening the new bill page filled from it. A
 * widget's button can't answer a long press (a home-screen widget takes only taps; holding it picks
 * it up to move), so the icon's menu is where a template is a long press away from the home screen.
 */
object TemplateShortcuts {
    const val EXTRA_TEMPLATE = "com.xern.xrnwal.TEMPLATE"

    /** Most launchers show four; the system allows a few more, which a long menu would only bury. */
    private const val MOST = 4

    /**
     * The templates that get a shortcut: the first of the add page's row, in its order. None while an
     * app lock is set, as the widgets then hide their figures: a menu reading "Rent" would say as much.
     */
    fun chosen(templates: List<BillTemplate>, locked: Boolean, room: Int = MOST): List<BillTemplate> =
        if (locked) emptyList() else templates.sortedWith(compareBy({ it.sort }, { it.id })).take(room.coerceIn(0, MOST))

    private fun id(template: Long) = "template-$template"

    /** Tells the launcher a shortcut was taken, which it uses to rank the app's shortcuts. */
    fun used(context: Context, template: Long) {
        runCatching { ShortcutManagerCompat.reportShortcutUsed(context, id(template)) }
    }

    fun publish(context: Context, snapshot: Snapshot, locked: Boolean) {
        val room = runCatching { ShortcutManagerCompat.getMaxShortcutCountPerActivity(context) }.getOrDefault(MOST)
        val shortcuts = chosen(snapshot.templates, locked, room).map { template ->
            val label = snapshot.templateLabel(template)
            val icon = if (template.type == BillType.TRANSFER) "🪙" else snapshot.categoryById[template.categoryId]?.icon
            ShortcutInfoCompat.Builder(context, id(template.id))
                .setShortLabel(label)
                .setLongLabel(label)
                .setIcon(IconCompat.createWithResource(context, icon?.let(Art::drawable) ?: R.mipmap.ic_launcher))
                .setIntent(
                    Intent(context, MainActivity::class.java)
                        .setAction(MainActivity.ACTION_ADD_BILL)
                        .putExtra(EXTRA_TEMPLATE, template.id),
                )
                .build()
        }
        runCatching { ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts) }
    }
}
