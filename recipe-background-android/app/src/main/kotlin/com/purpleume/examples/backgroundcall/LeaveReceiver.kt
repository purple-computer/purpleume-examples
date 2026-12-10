package com.purpleume.examples.backgroundcall

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** The notification's Leave action: ends the call without opening the app. */
class LeaveReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        CallHolder.leave(context)
    }
}
