package com.xern.xrnwal.ui

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

// A dialog or a menu is a window of its own, over everything the page's window draws, the lock screen
// included. So every one in the app is opened through these, which leave it out while the lock shows.
// What was typed or chosen is kept by the page that opened it, and is there again once unlocked.

/** Whether the lock screen covers the pages ([WalletRoot]). */
val LocalLockShown = compositionLocalOf { false }

@Composable
fun AppDialog(onDismiss: () -> Unit, properties: DialogProperties = DialogProperties(), content: @Composable () -> Unit) {
    if (!LocalLockShown.current) Dialog(onDismiss, properties, content)
}

@Composable
fun AppAlert(
    onDismiss: () -> Unit,
    title: @Composable () -> Unit,
    text: (@Composable () -> Unit)?,
    confirmButton: @Composable () -> Unit,
    dismissButton: @Composable () -> Unit,
) {
    if (LocalLockShown.current) return
    AlertDialog(
        onDismissRequest = onDismiss,
        title = title,
        text = text,
        containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
        confirmButton = confirmButton,
        dismissButton = dismissButton,
    )
}

@Composable
fun AppMenu(open: Boolean, onDismiss: () -> Unit, offset: DpOffset = DpOffset(0.dp, 0.dp), content: @Composable ColumnScope.() -> Unit) =
    DropdownMenu(open && !LocalLockShown.current, onDismiss, offset = offset, content = content)
