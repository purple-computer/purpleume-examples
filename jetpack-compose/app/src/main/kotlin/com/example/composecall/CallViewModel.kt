// The call lives here, not in a composable: the ViewModel outlives a
// rotation, so the room stays connected while the activity is rebuilt. The
// screen collects one StateFlow and calls the functions below.
package com.example.composecall

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.PurpleumeErrorCode
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val TAG = "ComposeCall"

enum class Phase { IDLE, JOINING, IN_CALL }

/** One person on screen. [video] is null while they send no camera. */
data class Tile(
    val identity: String,
    val name: String,
    val isLocal: Boolean,
    val video: Track?,
    val videoMuted: Boolean,
    val audioMuted: Boolean,
)

data class CallUiState(
    val phase: Phase = Phase.IDLE,
    val status: String? = null,
    val tiles: List<Tile> = emptyList(),
    val micMuted: Boolean = false,
    val cameraMuted: Boolean = false,
    val reconnecting: Boolean = false,
)

class CallViewModel(app: Application) : AndroidViewModel(app) {
    private val server = TokenServer(BuildConfig.TOKEN_SERVER)
    private val _state = MutableStateFlow(CallUiState())
    val state: StateFlow<CallUiState> = _state.asStateFlow()

    private var room: Room? = null
    private var events: Job? = null
    private var order = emptyList<String>()

    // purpleume:excerpt start
    /** Signs in, gets a token for [roomName], joins, then publishes what the user allowed. */
    fun join(passcode: String, name: String, roomName: String, camera: Boolean, microphone: Boolean) {
        if (_state.value.phase != Phase.IDLE) return
        _state.update { CallUiState(phase = Phase.JOINING) }
        viewModelScope.launch {
            try {
                val token = withContext(Dispatchers.IO) {
                    server.signIn(passcode, name)
                    server.token(roomName)
                }
                // getToken: the SDK asks the server again when it reconnects
                // after the first token expired.
                val options = ConnectOptions(getToken = { withContext(Dispatchers.IO) { server.token(roomName) } })
                val joined = Room.connect(getApplication(), token, options)
                room = joined
                events = launch { joined.events.collect { onEvent(joined, it) } }
                _state.update { it.copy(phase = Phase.IN_CALL) }
                refresh()
                if (camera) publish { joined.localParticipant.publishCamera() }
                if (microphone) publish { joined.localParticipant.publishMicrophone() }
                if (!camera || !microphone) _state.update { it.copy(status = "Joined without the camera or the microphone you did not allow.") }
            } catch (e: TokenServerException) {
                _state.update { CallUiState(status = e.message) }
            } catch (e: PurpleumeException) {
                room?.disconnect()
                room = null
                _state.update { CallUiState(status = failureMessage(e.code, e.message)) }
            }
        }
    }
    // purpleume:excerpt end

    private suspend fun publish(block: suspend () -> Unit) {
        try {
            block()
        } catch (e: PurpleumeException) {
            // The call goes on without this device.
            _state.update { it.copy(status = failureMessage(e.code, e.message)) }
        }
        refresh()
    }

    private fun onEvent(r: Room, event: RoomEvent) {
        if (r !== room) return
        when (event) {
            is RoomEvent.TrackSubscribed ->
                Log.i(TAG, "subscribed to ${event.track.kind.value} of ${event.participant.identity}")
            is RoomEvent.Reconnecting -> _state.update { it.copy(reconnecting = true) }
            is RoomEvent.Reconnected -> _state.update { it.copy(reconnecting = false) }
            is RoomEvent.Disconnected -> {
                events?.cancel()
                room = null
                order = emptyList()
                _state.value = CallUiState(status = endedMessage(event.reason, event.error?.reason))
                return
            }
            else -> Unit // new events may appear in later SDK versions
        }
        refresh()
    }

    /** Rebuilds the tiles and the buttons from the room. Called after every event. */
    private fun refresh() {
        val r = room ?: return
        val me = r.localParticipant
        val myCamera = me.getPublication(TrackSource.CAMERA)
        val myMic = me.getPublication(TrackSource.MICROPHONE)
        order = arrivalOrder(order, r.remoteParticipants.keys)
        val remotes = order.mapNotNull { r.remoteParticipants[it] }.map { p ->
            val cam = p.getPublication(TrackSource.CAMERA)
            Tile(
                identity = p.identity,
                name = p.name ?: p.identity,
                isLocal = false,
                video = cam?.track,
                videoMuted = cam == null || cam.muted,
                audioMuted = p.getPublication(TrackSource.MICROPHONE)?.muted ?: true,
            )
        }
        val local = Tile(me.identity, "You", true, myCamera?.track, myCamera == null || myCamera.muted, myMic == null || myMic.muted)
        _state.update { it.copy(tiles = remotes + local, micMuted = local.audioMuted, cameraMuted = local.videoMuted) }
    }

    fun toggleMicrophone() = setMuted(TrackSource.MICROPHONE, !_state.value.micMuted)

    fun toggleCamera() = setMuted(TrackSource.CAMERA, !_state.value.cameraMuted)

    private fun setMuted(source: TrackSource, muted: Boolean) {
        val r = room ?: return
        if (r.localParticipant.getPublication(source) == null) return
        viewModelScope.launch {
            try {
                // The track stays published and sends nothing while muted.
                r.localParticipant.setMuted(source, muted)
            } catch (e: PurpleumeException) {
                // FORBIDDEN: the server muted this track; only the server can lift it.
                val text = if (e.code == PurpleumeErrorCode.FORBIDDEN) "The server muted your ${source.value}." else failureMessage(e.code, e.message)
                _state.update { it.copy(status = text) }
            }
            refresh()
        }
    }

    fun switchCamera() {
        val r = room ?: return
        viewModelScope.launch {
            try {
                r.localParticipant.switchCamera()
            } catch (e: PurpleumeException) {
                _state.update { it.copy(status = failureMessage(e.code, e.message)) }
            }
        }
    }

    /** Leaves the room. The Disconnected event brings the join screen back. */
    fun leave() {
        val r = room ?: return
        viewModelScope.launch { r.disconnect() }
    }

    @OptIn(DelicateCoroutinesApi::class)
    override fun onCleared() {
        // viewModelScope is already cancelled here; disconnect() is quick and never throws.
        room?.let { r -> GlobalScope.launch { r.disconnect() } }
        room = null
    }
}
