package com.purpleume.examples.backgroundcall

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.RoomForegroundService
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackKind
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

const val TAG = "pue-sample"
private const val CHANNEL = "call"
private const val NOTIFICATION_ID = 1001

/** A video the call screen shows when it is open. */
data class Video(val name: String, val track: Track, val isLocal: Boolean)

/**
 * The call, outside any activity: the room lives here, in a scope of its own, so that leaving
 * the screen (Home, another app, a rotation, the activity being destroyed) does not end it.
 * RoomForegroundService keeps the process and the microphone and camera going meanwhile.
 */
object CallHolder {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val _phase = MutableStateFlow<Phase>(Phase.Idle)
    val phase: StateFlow<Phase> = _phase.asStateFlow()

    private val _videos = MutableStateFlow<List<Video>>(emptyList())
    val videos: StateFlow<List<Video>> = _videos.asStateFlow()

    private var room: Room? = null
    private var job: Job? = null

    /** Call from the visible activity (a tap on Join): Android 14+ starts the service only then. */
    fun join(context: Context, name: String, roomName: String, passcode: String) {
        if (job != null) return
        val app = context.applicationContext
        _phase.value = Phase.Joining
        job = scope.launch {
            try {
                val tokens = TokenClient(BuildConfig.TOKEN_SERVER, passcode, roomName.trim().lowercase(), name.trim())
                val r = Room.connect(app, tokens.fetch(), ConnectOptions(getToken = { tokens.fetch() }))
                room = r
                Log.i(TAG, "connected to ${r.name} as ${r.localParticipant.identity}")
                publish(r)
                update(app, r)
                // purpleume:excerpt start
                // Start the service while the activity is still in front. It runs with the types
                // whose permission is granted (microphone, camera) plus mediaPlayback.
                RoomForegroundService.start(app, notification(app, phase.value as Phase.InCall), NOTIFICATION_ID)
                val types = serviceTypes(Build.VERSION.SDK_INT, granted(app, Manifest.permission.RECORD_AUDIO), granted(app, Manifest.permission.CAMERA))
                Log.i(TAG, "foreground service started with ${types.joinToString("|")}")
                launch { heartbeat(r) }
                r.events.collect { event ->
                    when (event) {
                        is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                            Log.i(TAG, "video subscribed from ${event.participant.identity}")
                            _videos.update { it + Video(event.participant.name ?: event.participant.identity, event.track, isLocal = false) }
                        }
                        is RoomEvent.TrackUnsubscribed -> _videos.update { list -> list.filter { it.track !== event.track } }
                        // The call ended without the user: stop the service with it.
                        is RoomEvent.Disconnected -> return@collect end(app, event.error?.reason ?: event.reason.value)
                        else -> Unit
                    }
                    update(app, r)
                }
                // purpleume:excerpt end
            } catch (e: TokenException) {
                end(app, e.message)
            } catch (e: PurpleumeException) {
                end(app, e.code.value)
            }
        }
    }

    /** From the Leave button or the notification's Leave action. */
    fun leave(context: Context) {
        val app = context.applicationContext
        val r = room
        scope.launch {
            r?.disconnect()
            end(app, null)
        }
    }

    private suspend fun publish(r: Room) {
        // A missing permission or camera ends in PurpleumeException; the call goes on without it.
        try {
            r.localParticipant.publishCamera().track?.let { t -> _videos.update { it + Video("You", t, isLocal = true) } }
        } catch (e: PurpleumeException) {
            Log.w(TAG, "camera: ${e.code.value}")
        }
        try {
            r.localParticipant.publishMicrophone()
        } catch (e: PurpleumeException) {
            Log.w(TAG, "microphone: ${e.code.value}")
        }
    }

    /** The phase and the notification text from the room. */
    private fun update(context: Context, r: Room) {
        val next = Phase.InCall(r.name, r.remoteParticipants.size)
        if (next == _phase.value) return
        _phase.value = next
        if (RoomForegroundService.isRunning) {
            // Updating the notification needs no new start of the service (which the
            // background would refuse): post it again under the same id.
            context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(context, next))
        }
    }

    /** A line in Logcat every 15 seconds while in the call, so you can see it go on in the background. */
    private suspend fun heartbeat(r: Room) {
        while (true) {
            delay(15_000)
            Log.i(TAG, "in call: ${r.remoteParticipants.size} others, state ${r.state.value.value}, service running ${RoomForegroundService.isRunning}")
        }
    }

    private fun end(context: Context, reason: String?) {
        RoomForegroundService.stop(context)
        Log.i(TAG, "call ended (${reason ?: "left"}), foreground service stopped")
        job?.cancel()
        job = null
        room = null
        _videos.value = emptyList()
        _phase.value = Phase.Ended(reason)
    }

    private fun granted(context: Context, permission: String) =
        context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun notification(context: Context, phase: Phase.InCall): Notification {
        val nm = context.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(NotificationChannel(CHANNEL, "Ongoing call", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(
            context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val leave = PendingIntent.getBroadcast(
            context, 1, Intent(context, LeaveReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(context)
        return builder
            .setSmallIcon(android.R.drawable.ic_menu_call)
            .setContentTitle("Call in progress")
            .setContentText(notificationText(phase))
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_CALL)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Leave", leave).build())
            .build()
    }
}
