package com.purpleume.examples.moderationtiles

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
import com.purpleume.rtc.TrackModerationState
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

/** One camera tile: the video (null until it is subscribed) and what moderation says about it. */
data class Tile(val key: String, val name: String, val track: Track?, val isLocal: Boolean, val overlay: Overlay)

/** Holds the room, the flags seen per publication, and the tiles built from them. */
class CallViewModel(app: Application) : AndroidViewModel(app) {
    private val _screen = MutableStateFlow<Screen>(Screen.Join())
    val screen: StateFlow<Screen> = _screen.asStateFlow()

    private val _tiles = MutableStateFlow<List<Tile>>(emptyList())
    val tiles: StateFlow<List<Tile>> = _tiles.asStateFlow()

    private val _log = MutableStateFlow<List<String>>(emptyList())
    val log: StateFlow<List<String>> = _log.asStateFlow()

    private val _status = MutableStateFlow("")
    val status: StateFlow<String> = _status.asStateFlow()

    /** The last flag per publication sid. The publication has the state; only the event has the verdict. */
    private var flags = emptyMap<String, Flag>()

    /** Subscribed remote videos per publication sid, from TrackSubscribed. */
    private var remoteVideos = emptyMap<String, Track>()
    private var room: Room? = null
    private var job: Job? = null

    fun join(name: String, roomName: String, passcode: String) {
        if (job != null) return
        _screen.value = Screen.Joining
        _log.value = emptyList()
        flags = emptyMap()
        remoteVideos = emptyMap()
        job = viewModelScope.launch {
            try {
                val tokens = TokenClient(BuildConfig.TOKEN_SERVER, passcode, roomName.trim().lowercase(), name.trim())
                val r = Room.connect(getApplication(), tokens.fetch(), ConnectOptions(getToken = { tokens.fetch() }))
                room = r
                Log.i(TAG, "connected to ${r.name} as ${r.localParticipant.identity}")
                publish(r)
                rebuild(r)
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
            r.localParticipant.publishCamera()
        } catch (e: PurpleumeException) {
            addLog("Camera: ${e.code.value}")
        }
        try {
            r.localParticipant.publishMicrophone()
        } catch (e: PurpleumeException) {
            addLog("Microphone: ${e.code.value}")
        }
    }

    // purpleume:excerpt start
    private fun onEvent(r: Room, event: RoomEvent) {
        when (event) {
            // Flagged, cleared, paused or resumed, for anyone's track, your own included.
            is RoomEvent.Moderation -> {
                val flag = Flag(event.category, event.action)
                flags = applyModeration(flags, event.publication.sid, event.state, flag)
                addLog(moderationLine(nameOf(event.participant), event.state, flag, event.reason))
            }
            // One track is not analysed (with a reason), or is again.
            is RoomEvent.TrackModerationStatus ->
                addLog("${nameOf(event.participant)}: ${event.moderation.value}" + (event.reason?.let { " ($it)" } ?: ""))
            // Moderation down or back for the whole room; a new processedIn is a fail-over.
            is RoomEvent.ModerationStatus ->
                addLog(if (event.available) "Moderation available (${event.processedIn ?: "?"})" else "Moderation unavailable, fail mode ${event.failMode.value}")
            is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                Log.i(TAG, "video subscribed from ${event.participant.identity}")
                remoteVideos = remoteVideos + (event.publication.sid to event.track)
            }
            is RoomEvent.TrackUnsubscribed -> remoteVideos = remoteVideos - event.publication.sid
            is RoomEvent.Disconnected -> return end(event.error?.reason ?: event.reason.value)
            else -> Unit
        }
        rebuild(r)
    }

    /** One tile per camera, you first; the overlay from the publication's state and the last flag. */
    private fun rebuild(r: Room) {
        val failMode = r.moderationStatus.failMode
        val people: List<Participant> = listOf(r.localParticipant) + r.remoteParticipants.values
        _tiles.value = people.mapNotNull { p ->
            val pub = p.getPublication(TrackSource.CAMERA) ?: return@mapNotNull null
            val state = pub.moderation
            val flag = if (state == TrackModerationState.FLAGGED) flags[pub.sid] else null
            Tile(pub.sid, nameOf(p), if (p.isLocal) pub.track else remoteVideos[pub.sid], p.isLocal, overlayFor(state, flag, failMode, nameOf(p)))
        }
        _status.value = statusLine(r.moderationStatus.available, r.localParticipant.videoModerated, r.localParticipant.unmoderatedReason)
    }
    // purpleume:excerpt end

    private fun nameOf(p: Participant) = if (p.isLocal) "You" else p.name ?: p.identity

    private fun addLog(line: String) {
        Log.i(TAG, "moderation log: $line")
        _log.update { (it + line).takeLast(100) }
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
        _tiles.value = emptyList()
        _screen.value = Screen.Join(error)
    }

    override fun onCleared() {
        val r = room ?: return
        // viewModelScope is already cancelled here; disconnect on a scope of its own.
        MainScope().launch { r.disconnect() }
    }
}
