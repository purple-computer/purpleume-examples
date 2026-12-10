package com.purpleume.examples.views

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.Participant
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

private const val TAG = "ViewsCall"

/** One tile of the grid: a person and their camera track (null while it is off). */
data class Tile(val identity: String, val name: String, val isLocal: Boolean, val track: Track?, val micMuted: Boolean)

data class CallUiState(
    val status: String = "",
    val connected: Boolean = false,
    val reconnecting: Boolean = false,
    val tiles: List<Tile> = emptyList(),
    val micMuted: Boolean = false,
    val cameraOff: Boolean = false,
    val ended: Boolean = false,
)

/**
 * Owns the room. The Activity is recreated on a rotation; this view model is
 * not, so the call goes on. It ends in [onCleared], when the Activity
 * finishes. The Activity collects [state] and hands the tiles to the adapter.
 */
class CallViewModel(application: Application, private val api: MeetingApi, private val attendee: Attendee) :
    AndroidViewModel(application) {

    private val _state = MutableStateFlow(CallUiState())
    val state: StateFlow<CallUiState> = _state.asStateFlow()
    private var room: Room? = null

    init {
        join()
    }

    // purpleume:excerpt start
    private fun join() = viewModelScope.launch {
        val room = try {
            // The server checks the session and decides the room and the
            // identity. getToken: a fresh token when the SDK reconnects.
            Room.connect(getApplication(), api.token(attendee), ConnectOptions(getToken = { api.token(attendee) }))
        } catch (e: Exception) {
            _state.update { it.copy(status = describe(e), ended = true) }
            return@launch
        }
        this@CallViewModel.room = room
        launch { room.events.collect { onEvent(room, it) } }
        _state.update { it.copy(connected = true) }
        // CAMERA and RECORD_AUDIO were granted before this Activity started.
        // Without a camera you stay in the call with your voice.
        runCatching { room.localParticipant.publishCamera() }.onFailure { e -> _state.update { it.copy(status = describe(e)) } }
        runCatching { room.localParticipant.publishMicrophone() }.onFailure { e -> _state.update { it.copy(status = describe(e)) } }
        refresh(room)
    }
    // purpleume:excerpt end

    private fun onEvent(room: Room, event: RoomEvent) {
        when (event) {
            is RoomEvent.TrackSubscribed -> Log.i(TAG, "trackSubscribed ${event.participant.identity} ${event.publication.source.value}")
            is RoomEvent.Reconnecting -> _state.update { it.copy(reconnecting = true) }
            is RoomEvent.Reconnected -> _state.update { it.copy(reconnecting = false) }
            is RoomEvent.Disconnected -> {
                this.room = null
                _state.update { it.copy(connected = false, ended = true, tiles = emptyList(), status = describeLeft(event.reason)) }
                return
            }
            else -> Unit
        }
        refresh(room)
    }

    /** The tiles from the room's participants: you first, then everyone else as they joined. */
    private fun refresh(room: Room) {
        val me = room.localParticipant
        val tiles = (listOf<Participant>(me) + room.remoteParticipants.values).map { p ->
            val camera = p.getPublication(TrackSource.CAMERA)
            Tile(
                identity = p.identity,
                name = if (p === me) "You" else p.name ?: p.identity,
                isLocal = p === me,
                track = camera?.track?.takeIf { !camera.muted },
                micMuted = p.getPublication(TrackSource.MICROPHONE)?.muted ?: true,
            )
        }
        _state.update {
            it.copy(
                tiles = tiles,
                micMuted = me.getPublication(TrackSource.MICROPHONE)?.mutedByPublisher ?: false,
                cameraOff = me.getPublication(TrackSource.CAMERA)?.mutedByPublisher ?: false,
            )
        }
    }

    /** Mute and Camera off: the track stays published and sends nothing. */
    fun toggle(source: TrackSource) = viewModelScope.launch {
        val room = room ?: return@launch
        val muted = if (source == TrackSource.CAMERA) _state.value.cameraOff else _state.value.micMuted
        try {
            room.localParticipant.setMuted(source, !muted)
        } catch (e: PurpleumeException) {
            // FORBIDDEN while the server mutes this track.
            _state.update { it.copy(status = describe(e)) }
        }
        refresh(room)
    }

    fun switchCamera() = viewModelScope.launch { runCatching { room?.localParticipant?.switchCamera() } }

    override fun onCleared() {
        val old = room ?: return
        room = null
        // viewModelScope is cancelled by now; disconnect() never throws.
        MainScope().launch { old.disconnect() }
    }
}

fun describe(e: Throwable): String = when (e) {
    is PurpleumeException -> "${e.code.value}: ${e.message}"
    else -> e.message ?: e.toString()
}

fun describeLeft(reason: DisconnectReason): String = when (reason) {
    DisconnectReason.CLIENT_INITIATED -> "You left the call."
    DisconnectReason.KICKED -> "You were removed from the call."
    DisconnectReason.ROOM_CLOSED -> "The call was closed."
    else -> "The call ended: ${reason.value}"
}
