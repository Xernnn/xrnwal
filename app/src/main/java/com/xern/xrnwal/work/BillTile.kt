package com.xern.xrnwal.work

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.xern.xrnwal.MainActivity

/**
 * The New bill tile in the control centre. It opens the add page as a widget's + does, so a lock set on
 * the app is asked for first, and so is the phone's own when it is locked.
 */
class BillTile : TileService() {
    override fun onStartListening() {
        qsTile?.apply { state = Tile.STATE_INACTIVE; updateTile() }
    }

    override fun onClick() = if (isLocked) unlockAndRun(::open) else open()

    @SuppressLint("StartActivityAndCollapseDeprecated") // the only way there is before Android 14
    private fun open() {
        val intent = Intent(this, MainActivity::class.java)
            .setAction(MainActivity.ACTION_ADD_BILL)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(PendingIntent.getActivity(this, TILE_REQUEST, intent, PendingIntent.FLAG_IMMUTABLE))
        } else {
            @Suppress("DEPRECATION") startActivityAndCollapse(intent)
        }
    }

    private companion object {
        /** Apart from the widgets' requests, whose intent is the same but for its flags. */
        const val TILE_REQUEST = 7
    }
}
