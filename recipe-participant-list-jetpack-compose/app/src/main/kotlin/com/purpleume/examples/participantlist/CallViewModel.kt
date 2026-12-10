package com.purpleume.examples.participantlist

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.Participant
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackKind
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

const val TAG = "pue-sample"

sealed interface Screen {
    data class Join(val error: String? = null) : Screen
    data object Joining : Screen
    data object InCall : Screen
}

/** A video on the strip above the list. */
data class Video(val identity: String, val name: String, val track: Track, val isLocal: Boolean)

/**
 * Holds the room for the call screen. It lives through rotations, so the list and the
 * connection do too.
 */
class CallViewModel(app: Application) : AndroidViewModel(app) {
    private val _screen = MutableStateFlow<Screen>(Screen.Join())
    val screen: StateFlow<Screen> = _screen.asStateFlow()

    private val _members = MutableStateFlow<List<Member>>(emptyList())
    val members: StateFlow<List<Member>> = _members.asStateFlow()

    private val _lines = MutableStateFlow<List<String>>(emptyList())
    val lines: StateFlow<List<String>> = _lines.asStateFlow()

    private val _reconnecting = MutableStateFlow(false)
    val reconnecting: StateFlow<Boolean> = _reconnecting.asStateFlow()

    private val _videos = MutableStateFlow<List<Video>>(emptyList())
    val videos: StateFlow<List<Video>> = _videos.asStateFlow()

    private var room: Room? = null
    private var job: Job? = null

    fun join(name: String, roomName: String, passcode: String) {
        if (job != null) return
        _screen.value = Screen.Joining
        job = viewModelScope.launch {
            try {
                val tokens = TokenClient(BuildConfig.TOKEN_SERVER, passcode, roomName.trim().lowercase(), name.trim())
                val r = Room.connect(getApplication(), tokens.fetch(), ConnectOptions(getToken = { tokens.fetch() }))
                room = r
                Log.i(TAG, "connected to ${r.name} as ${r.localParticipant.identity}")
                publish(r)
                sync(r)
                _screen.value = Screen.InCall
                r.events.collect { onEvent(r, it) }
            } catch (e: TokenException) {
                end(e.message)
            } catch (e: PurpleumeException) {
                end(e.code.value)
            }
        }
    }

    private suspend fun publish(r: Room) {
        // A missing permission or camera ends in PurpleumeException; the call goes on without it.
        try {
            val camera = r.localParticipant.publishCamera()
            camera.track?.let { addVideo(Video(r.localParticipant.identity, "You", it, isLocal = true)) }
        } catch (e: PurpleumeException) {
            addLine("Camera: ${e.code.value}")
        }
        try {
            r.localParticipant.publishMicrophone()
        } catch (e: PurpleumeException) {
            addLine("Microphone: ${e.code.value}")
        }
    }

    // purpleume:excerpt start
    /** The rows from the room's state: you, then the others, in the order the list keeps. */
    private fun sync(r: Room): List<Member> {
        val current = listOf(memberOf(r.localParticipant)) + r.remoteParticipants.values.map(::memberOf)
        val previous = _members.value
        _members.value = orderRoster(previous, current)
        return droppedFrom(previous, current)
    }

    private fun memberOf(p: Participant): Member {
        val mic = p.getPublication(TrackSource.MICROPHONE)
        val cam = p.getPublication(TrackSource.CAMERA)
        return Member(
            identity = p.identity,
            name = if (p.isLocal) "You" else p.name ?: p.identity,
            isLocal = p.isLocal,
            microphone = mediaOf(mic != null, mic?.muted == true),
            camera = mediaOf(cam != null, cam?.muted == true),
            quality = p.connectionQuality,
        )
    }

    private fun onEvent(r: Room, event: RoomEvent) {
        when (event) {
            is RoomEvent.ParticipantLeft -> {
                addLine(leftLine(event.participant.name ?: event.participant.identity, event.reason))
                _videos.update { list -> list.filter { it.identity != event.participant.identity } }
            }
            is RoomEvent.Reconnecting -> _reconnecting.value = true
            is RoomEvent.Reconnected -> {
                _reconnecting.value = false
                sync(r).forEach { addLine(leftLine(it.name, null)) }
                return
            }
            is RoomEvent.Disconnected -> return end(event.error?.reason ?: event.reason.value)
            else -> Unit // joins, tracks, mutes and quality changes: the sync below picks them up
        }
        trackVideo(event)
        sync(r)
    }
    // purpleume:excerpt end

    private fun trackVideo(event: RoomEvent) {
        when (event) {
            is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                Log.i(TAG, "video subscribed from ${event.participant.identity}")
                addVideo(Video(event.participant.identity, event.participant.name ?: event.participant.identity, event.track, isLocal = false))
            }
            is RoomEvent.TrackUnsubscribed -> _videos.update { list -> list.filter { it.track !== event.track } }
            is RoomEvent.ParticipantJoined -> Log.i(TAG, "participant joined ${event.participant.identity}")
            else -> Unit
        }
    }

    private fun addVideo(video: Video) = _videos.update { list -> list.filter { it.track !== video.track } + video }

    private fun addLine(line: String) = _lines.update { (it + line).takeLast(50) }

    fun toggleMute() {
        val r = room ?: return
        viewModelScope.launch {
            val mic = r.localParticipant.getPublication(TrackSource.MICROPHONE) ?: return@launch
            try {
                r.localParticipant.setMuted(TrackSource.MICROPHONE, !mic.muted)
            } catch (e: PurpleumeException) {
                addLine("Mute: ${e.code.value}")
            }
            sync(r)
        }
    }

    fun leave() {
        val r = room
        viewModelScope.launch {
            r?.disconnect()
            end(null)
        }
    }

    private fun end(error: String?) {
        job?.cancel()
        job = null
        room = null
        _members.value = emptyList()
        _videos.value = emptyList()
        _reconnecting.value = false
        _screen.value = Screen.Join(error)
    }

    override fun onCleared() {
        val r = room ?: return
        // viewModelScope is already cancelled here; disconnect on the room's own scope.
        MainScope().launch { r.disconnect() }
    }
}
