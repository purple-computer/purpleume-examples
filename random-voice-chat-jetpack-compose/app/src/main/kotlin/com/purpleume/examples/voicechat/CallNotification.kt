package com.purpleume.examples.voicechat

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.purpleume.rtc.RoomForegroundService

/**
 * The call keeps going with the screen off: the SDK's RoomForegroundService
 * runs while the app is in a call, with this notification. Call [start] while
 * the app is on screen (Android 14 refuses it from the background), after
 * the microphone was granted, so that the service may use it.
 */
object CallNotification {
    private const val CHANNEL = "call"

    fun start(context: Context, text: String) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Call in progress", NotificationManager.IMPORTANCE_LOW))
        }
        val open = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(context)
        val notification = builder
            .setSmallIcon(android.R.drawable.stat_sys_speakerphone)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        RoomForegroundService.start(context, notification)
    }

    fun stop(context: Context) = RoomForegroundService.stop(context)
}
