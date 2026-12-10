package com.purpleume.examples.groupcall

import android.app.Application
import android.content.Intent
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

private const val TAG = "GroupCall"

/** One tile: a person's camera, or their screen share. */
data class Tile(
    val key: String,
    val name: String,
    val kind: TileKind,
    val isLocal: Boolean,
    /** null while the camera is off or the track has not arrived yet. */
    val track: Track?,
    val micMuted: Boolean,
)

data class CallUiState(
    val status: String = "Connecting...",
    val connected: Boolean = false,
    val reconnecting: Boolean = false,
    val tiles: List<Tile> = emptyList(),
    val spotlight: String? = null,
    val micMuted: Boolean = false,
    val cameraOff: Boolean = false,
    val sharing: Boolean = false,
)

/**
 * The meeting. The room lives in the view model, so a rotation keeps the
 * call; it ends when the screen goes away for good ([onCleared]). The state
 * is rebuilt from the room after every event and collected by the screen.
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
            // identity. With getToken the SDK fetches a fresh token when it reconnects.
            Room.connect(getApplication(), api.token(attendee), ConnectOptions(getToken = { api.token(attendee) }))
        } catch (e: Exception) {
            _state.update { it.copy(status = describe(e)) }
            return@launch
        }
        this@CallViewModel.room = room
        launch { room.events.collect { onEvent(room, it) } }
        _state.update { it.copy(status = "", connected = true) }
        // The screen asked for CAMERA and RECORD_AUDIO before opening the
        // meeting. Without a camera you stay in the meeting with your voice.
        runCatching { room.localParticipant.publishCamera() }.onFailure { e -> _state.update { it.copy(status = describe(e)) } }
        runCatching { room.localParticipant.publishMicrophone() }.onFailure { e -> _state.update { it.copy(status = describe(e)) } }
        refresh(room)
    }
    // purpleume:excerpt end

    private fun onEvent(room: Room, event: RoomEvent) {
        var newShare: String? = null
        when (event) {
            is RoomEvent.ParticipantJoined -> Log.i(TAG, "joined ${event.participant.identity}")
            is RoomEvent.TrackSubscribed -> {
                Log.i(TAG, "trackSubscribed ${event.participant.identity} ${event.publication.source.value}")
                if (event.publication.source == TrackSource.SCREEN) newShare = tileKey(event.participant.identity, TileKind.SCREEN)
            }
            is RoomEvent.Reconnecting -> _state.update { it.copy(reconnecting = true) }
            is RoomEvent.Reconnected -> _state.update { it.copy(reconnecting = false) }
            is RoomEvent.LimitExceeded -> _state.update { it.copy(status = "A limit of the plan stopped this: ${event.limit}") }
            is RoomEvent.Disconnected -> {
                this.room = null
                _state.update { it.copy(connected = false, reconnecting = false, tiles = emptyList(), status = describeLeft(event.reason)) }
                return
            }
            else -> Unit
        }
        refresh(room, newShare)
    }

    private fun refresh(room: Room, newShare: String? = null) {
        val me = room.localParticipant
        val tiles = (listOf<Participant>(me) + room.remoteParticipants.values).flatMap { p ->
            val name = if (p === me) "You" else p.name ?: p.identity
            val micMuted = p.getPublication(TrackSource.MICROPHONE)?.muted ?: true
            val camera = p.getPublication(TrackSource.CAMERA)
            val screen = p.getPublication(TrackSource.SCREEN)
            listOfNotNull(
                Tile(tileKey(p.identity, TileKind.CAMERA), name, TileKind.CAMERA, p === me, camera?.track?.takeIf { camera.muted.not() }, micMuted),
                screen?.track?.let { Tile(tileKey(p.identity, TileKind.SCREEN), "$name (screen)", TileKind.SCREEN, p === me, it, micMuted) },
            )
        }
        val ordered = orderTiles(tiles, Tile::kind, Tile::isLocal)
        _state.update {
            it.copy(
                tiles = ordered,
                spotlight = nextSpotlight(it.spotlight, ordered.map(Tile::key), newShare),
                micMuted = me.getPublication(TrackSource.MICROPHONE)?.mutedByPublisher ?: false,
                cameraOff = me.getPublication(TrackSource.CAMERA)?.mutedByPublisher ?: false,
                sharing = me.getPublication(TrackSource.SCREEN) != null,
            )
        }
    }

    fun tap(key: String) = _state.update { it.copy(spotlight = toggleSpotlight(it.spotlight, key)) }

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

    /** The whole screen, with the consent the system dialog gave (single-use: ask again for every share). */
    fun shareScreen(consent: Intent) = viewModelScope.launch {
        val room = room ?: return@launch
        try {
            room.localParticipant.publishScreen(consent)
        } catch (e: PurpleumeException) {
            _state.update { it.copy(status = describe(e)) }
        }
        refresh(room)
    }

    fun stopSharing() = viewModelScope.launch {
        val room = room ?: return@launch
        runCatching { room.localParticipant.unpublish(TrackSource.SCREEN) }
        refresh(room)
    }

    /** Leave: the screen went away for good (not a rotation). */
    fun leave() {
        val old = room ?: return
        room = null
        MainScope().launch { old.disconnect() }
    }

    override fun onCleared() = leave()
}

fun describe(e: Throwable): String = when (e) {
    is PurpleumeException -> "${e.code.value}: ${e.message}"
    else -> e.message ?: e.toString()
}

fun describeLeft(reason: DisconnectReason): String = when (reason) {
    DisconnectReason.CLIENT_INITIATED -> "You left the meeting."
    DisconnectReason.KICKED -> "You were removed from the meeting."
    DisconnectReason.ROOM_CLOSED -> "The meeting was closed."
    else -> "The call ended: ${reason.value}"
}
