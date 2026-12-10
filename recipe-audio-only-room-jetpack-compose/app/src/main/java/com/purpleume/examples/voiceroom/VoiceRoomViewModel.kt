// The voice room: joins with an audio-only token, publishes the microphone and
// turns the room into one StateFlow for Compose. The token server signs every
// token with maxResolution "audio" and the microphone as the only source.
package com.purpleume.examples.voiceroom

import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.AudioRoute
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.PurpleumeErrorCode
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.RoomForegroundService
import com.purpleume.rtc.RoomState
import com.purpleume.rtc.TrackKind
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

const val TAG = "VoiceRoom"

data class VoiceUi(
    val inRoom: Boolean = false,
    val busy: Boolean = false,
    val status: String = "",
    val roomName: String = "",
    val line: String = "",
    val members: List<Member> = emptyList(),
    val micMutedByMe: Boolean = false,
    val route: AudioRoute = AudioRoute.SPEAKER,
    val routes: List<AudioRoute> = emptyList(),
)

class VoiceRoomViewModel(app: Application) : AndroidViewModel(app) {
    private val _ui = MutableStateFlow(VoiceUi())
    val ui: StateFlow<VoiceUi> = _ui.asStateFlow()

    private var room: Room? = null
    private val watchers = mutableListOf<Job>()

    fun join(passcode: String, roomName: String, name: String) {
        if (_ui.value.busy || room != null) return
        _ui.update { it.copy(busy = true, status = "Connecting...") }
        val tokens = TokenClient(BuildConfig.TOKEN_SERVER, passcode, roomName.trim().lowercase(), name.trim())
        viewModelScope.launch {
            // purpleume:excerpt start
            var joined: Room? = null
            try {
                // The token says maxResolution "audio" and sources ["microphone"]:
                // a camera would be refused with FORBIDDEN before anything is captured.
                joined = Room.connect(getApplication(), tokens.fetch(), ConnectOptions(getToken = { tokens.fetch() }))
                joined.localParticipant.publishMicrophone()
                // Keeps the microphone open with the screen off or another app in
                // front. Started while the activity is visible (Android 14+).
                RoomForegroundService.start(getApplication(), callNotification(joined.name))
                room = joined
                watch(joined)
                _ui.update { it.copy(inRoom = true, busy = false, status = "", roomName = joined.name) }
            } catch (e: Exception) {
                joined?.disconnect()
                _ui.update { it.copy(busy = false, status = describe(e)) }
            }
            // purpleume:excerpt end
        }
    }

    private fun watch(r: Room) {
        watchers += viewModelScope.launch {
            r.events.collect { event ->
                when (event) {
                    is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.AUDIO) {
                        // Received audio plays by itself; nothing to attach.
                        Log.i(TAG, "audio subscribed from ${event.participant.identity}")
                    }
                    is RoomEvent.ParticipantJoined -> _ui.update { it.copy(status = "${nameOf(event.participant.name, event.participant.identity)} joined") }
                    is RoomEvent.ParticipantLeft -> _ui.update { it.copy(status = "${nameOf(event.participant.name, event.participant.identity)} left") }
                    is RoomEvent.Disconnected -> return@collect ended(endedText(event.reason.value, event.error?.reason))
                    else -> Unit
                }
                refresh(r)
            }
        }
        watchers += viewModelScope.launch { r.state.collect { refresh(r) } }
        r.audio?.let { audio ->
            watchers += viewModelScope.launch { audio.route.collect { refresh(r) } }
            watchers += viewModelScope.launch { audio.availableRoutes.collect { refresh(r) } }
        }
    }

    /** Rebuilds the screen's state from the room. */
    private fun refresh(r: Room) {
        if (room !== r) return
        val myMic = r.localParticipant.getPublication(TrackSource.MICROPHONE)
        val members = sortMembers(
            listOf(Member(r.localParticipant.identity, "You", stateOf(myMic?.muted), isYou = true)) +
                r.remoteParticipants.values.map { p ->
                    Member(p.identity, nameOf(p.name, p.identity), stateOf(p.getPublication(TrackSource.MICROPHONE)?.muted))
                },
        )
        _ui.update {
            it.copy(
                members = members,
                line = roomLine(members.size, r.state.value == RoomState.RECONNECTING),
                micMutedByMe = myMic?.mutedByPublisher ?: false,
                route = r.audio?.route?.value ?: AudioRoute.SPEAKER,
                routes = orderedRoutes(r.audio?.availableRoutes?.value ?: emptySet()),
            )
        }
    }

    fun toggleMic() {
        val r = room ?: return
        val mic = r.localParticipant.getPublication(TrackSource.MICROPHONE) ?: return
        viewModelScope.launch {
            try {
                r.localParticipant.setMuted(mic, !mic.mutedByPublisher)
            } catch (e: PurpleumeException) {
                // While the server mutes you, only the server can unmute you.
                _ui.update { it.copy(status = if (e.code == PurpleumeErrorCode.FORBIDDEN) "The server muted your microphone." else describe(e)) }
            }
            refresh(r)
        }
    }

    /** Bluetooth and a wired headset are picked by themselves when connected; this overrides. */
    fun chooseRoute(route: AudioRoute) {
        room?.audio?.setRoute(route)
    }

    fun leave() {
        val r = room ?: return
        viewModelScope.launch { r.disconnect() }
    }

    private fun ended(text: String) {
        watchers.forEach { it.cancel() }
        watchers.clear()
        room = null
        RoomForegroundService.stop(getApplication())
        _ui.value = VoiceUi(status = text)
    }

    override fun onCleared() {
        // The activity is finishing: leave the room. viewModelScope is already cancelled.
        room?.let { r -> MainScope().launch { r.disconnect() } }
        RoomForegroundService.stop(getApplication())
    }

    private fun callNotification(roomName: String): Notification {
        val app = getApplication<Application>()
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel("call", "Ongoing call", NotificationManager.IMPORTANCE_LOW)
            app.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
        val open = PendingIntent.getActivity(
            app, 0,
            Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(app, "call")
            .setSmallIcon(android.R.drawable.stat_sys_speakerphone)
            .setContentTitle("In the voice room")
            .setContentText(roomName)
            .setContentIntent(open)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .build()
    }
}

fun nameOf(name: String?, identity: String): String = name?.takeIf { it.isNotBlank() } ?: identity

fun describe(e: Throwable): String = when (e) {
    is PurpleumeException -> listOfNotNull(e.code.value, e.reason).joinToString(" / ") + ": ${e.message}"
    else -> e.message ?: e.toString()
}
