package com.xern.xrnwal.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Receipt
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.TaxKind

/**
 * The tax label a category gives a new bill (docs/next.md part 4): its own, else its parent's. Only a
 * label that still exists counts.
 */
internal fun Snapshot.labelFor(categoryId: Long?): Long? {
    val category = categoryById[categoryId] ?: return null
    val known = taxKinds.mapTo(HashSet()) { it.id }
    return category.taxId?.takeIf { it in known }
        ?: categoryById[category.parentId]?.taxId?.takeIf { it in known }
}

/** The tax labels in their order: by sort, then id. */
internal fun Snapshot.taxKindsInOrder(): List<TaxKind> = taxKinds.sortedWith(compareBy({ it.sort }, { it.id }))

/** The add page's tax label: a receipt, with the label's name once there is one. Drawn as the page's other chips. */
@Composable
fun TaxChip(name: String?, onClick: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val lit = name != null
    val ink = if (lit) Color.Black else MaterialTheme.colorScheme.onSurface
    Row(
        Modifier
            .springPress(source)
            .clip(RoundedCornerShape(12.dp))
            .background(if (lit) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant)
            .clickable(source, ripple(), onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp)
            .semantics(mergeDescendants = true) { contentDescription = name?.let { "Tax label $it" } ?: "Tax label" },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Receipt, null, Modifier.size(20.dp), tint = ink)
        if (name != null) {
            Text(
                name,
                Modifier.padding(start = 6.dp).widthIn(max = 96.dp),
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

/** Picks one of [kinds], or none. */
@Composable
fun TaxLabelDialog(kinds: List<TaxKind>, selected: Long?, onDismiss: () -> Unit, onPick: (Long?) -> Unit) {
    val options: List<Long?> = listOf<Long?>(null) + kinds.map { it.id }
    val names = kinds.associate { it.id to it.name }
    OptionDialog("Tax label", options, selected, { id -> id?.let { names[it] } ?: "None" }, onDismiss, onPick)
}
