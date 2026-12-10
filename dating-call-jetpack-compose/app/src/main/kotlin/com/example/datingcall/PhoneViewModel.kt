// The phone's state: who you are, your matches, the latest call as the
// server has it, and the room of an answered call. It lives in a ViewModel,
// so a rotation keeps the call connected. The screen asks the server once a
// second while it is visible (poll), which is how a call rings here.
package com.example.datingcall

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.DisconnectReason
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

private const val TAG = "DatingCall"

data class PhoneUiState(
    val me: User? = null,
    val matches: List<User> = emptyList(),
    val call: CallView? = null,
    val note: String = "",
    /** In the call's room: the videos and the buttons. */
    val inRoom: Boolean = false,
    val callStatus: String = "Connecting...",
    val peerVideo: Track? = null,
    val peerNotice: String? = null,
    val myVideo: Track? = null,
    val myNotice: String? = null,
    val micMuted: Boolean = false,
    val cameraMuted: Boolean = false,
)

class PhoneViewModel(app: Application) : AndroidViewModel(app) {
    private val server = DatingServer(BuildConfig.SERVER_URL)
    private val _state = MutableStateFlow(PhoneUiState())
    val state: StateFlow<PhoneUiState> = _state.asStateFlow()

    private var room: Room? = null
    private var roomCallId: String? = null
    private var events: Job? = null

    private suspend fun <T> io(block: () -> T): T = withContext(Dispatchers.IO) { block() }

    /** Runs a request; a refusal or a failure becomes the note on top. */
    private fun act(onError: (String) -> String = { it }, block: suspend () -> CallView?) {
        viewModelScope.launch {
            try {
                show(block())
            } catch (e: ServerException) {
                _state.update { it.copy(note = onError(e.message ?: "")) }
            }
        }
    }

    fun signIn(userId: String) = viewModelScope.launch {
        try {
            val (me, matches) = io { server.signIn(userId) }
            _state.update { it.copy(me = me, matches = matches, note = "") }
        } catch (e: ServerException) {
            _state.update { it.copy(note = e.message ?: "") }
        }
    }

    /** Your latest call. The screen calls this once a second while it is visible. */
    suspend fun poll() {
        if (_state.value.me == null) return
        try {
            show(io { server.poll() })
        } catch (e: ServerException) {
            _state.update { it.copy(note = e.message ?: "") }
        }
    }

    fun ring(peer: User) = act({ callError(it, peer.name) }) { io { server.call(peer.id) }.also { _state.update { s -> s.copy(note = "") } } }

    fun accept(call: CallView) = act { io { server.accept(call.id) } }

    /** Cancel, decline or hang up. */
    fun end(call: CallView) = act { io { server.end(call.id) } }

    fun report(call: CallView) = act { io { server.report(call.id) }; io { server.poll() } }

    /** Shows the call as the server has it now, and joins or leaves its room to match. */
    private fun show(call: CallView?) {
        val before = _state.value.call
        _state.update {
            it.copy(call = call, note = if (justEnded(before, call)) endedMessage(call!!) ?: "" else it.note)
        }
        if (call?.state == "active" && roomCallId != call.id) join(call)
        if (call?.state != "active" && roomCallId != null) leaveRoom()
    }

    // purpleume:excerpt start
    private fun join(call: CallView) {
        roomCallId = call.id
        _state.update { it.copy(inRoom = true, callStatus = "Connecting...") }
        viewModelScope.launch {
            // The server gives a token only to the two people in this call,
            // only once it was answered, for the call's room and your identity.
            val getToken: suspend () -> String = { io { server.token(call.id) } }
            try {
                val r = Room.connect(getApplication(), getToken(), ConnectOptions(getToken = getToken))
                if (roomCallId != call.id) return@launch r.disconnect()
                room = r
                events = launch { r.events.collect { onEvent(r, it) } }
                _state.update { it.copy(callStatus = "In a call with ${call.peer.name}") }
                r.localParticipant.publishCamera()
                r.localParticipant.publishMicrophone()
            } catch (e: ServerException) {
                _state.update { it.copy(callStatus = e.message ?: "") }
            } catch (e: PurpleumeException) {
                _state.update { it.copy(callStatus = "${e.code.value}: ${e.message}") }
            }
            refresh()
        }
    }
    // purpleume:excerpt end

    private fun onEvent(r: Room, event: RoomEvent) {
        if (r !== room) return
        val peer = _state.value.call?.peer?.name ?: "The other person"
        when (event) {
            is RoomEvent.TrackSubscribed ->
                Log.i(TAG, "subscribed to ${event.track.kind.value} of ${event.participant.identity}")
            // The server's answer to the next poll says why the call ended.
            is RoomEvent.ParticipantLeft -> _state.update {
                it.copy(callStatus = if (event.reason == "kicked" || event.reason == "banned") "$peer was removed from the call." else "$peer left the call.")
            }
            is RoomEvent.Disconnected ->
                if (event.reason == DisconnectReason.KICKED) _state.update { it.copy(callStatus = "You were removed from the call.") }
            else -> Unit // new events may appear in later SDK versions
        }
        refresh()
    }

    private fun refresh() {
        val r = room ?: return
        val peerCam = r.remoteParticipants.values.firstOrNull()?.getPublication(TrackSource.CAMERA)
        val myCam = r.localParticipant.getPublication(TrackSource.CAMERA)
        val myMic = r.localParticipant.getPublication(TrackSource.MICROPHONE)
        _state.update {
            it.copy(
                peerVideo = peerCam?.track?.takeIf { !peerCam.muted },
                peerNotice = moderationNotice(peerCam?.moderation),
                myVideo = myCam?.track?.takeIf { !myCam.muted },
                myNotice = moderationNotice(myCam?.moderation),
                micMuted = myMic?.muted ?: true,
                cameraMuted = myCam?.muted ?: true,
            )
        }
    }

    fun toggle(source: TrackSource) {
        val r = room ?: return
        val pub = r.localParticipant.getPublication(source) ?: return
        viewModelScope.launch {
            try {
                r.localParticipant.setMuted(source, !pub.muted)
            } catch (e: PurpleumeException) {
                // FORBIDDEN: the server muted this track; only the server can lift it.
                val text = if (e.code == PurpleumeErrorCode.FORBIDDEN) "The server muted your ${source.value}." else e.code.value
                _state.update { it.copy(callStatus = text) }
            }
            refresh()
        }
    }

    private fun leaveRoom() {
        val r = room
        room = null
        roomCallId = null
        events?.cancel()
        _state.update { it.copy(inRoom = false, peerVideo = null, myVideo = null, peerNotice = null, myNotice = null) }
        if (r != null) viewModelScope.launch { r.disconnect() }
    }

    @OptIn(DelicateCoroutinesApi::class)
    override fun onCleared() {
        // viewModelScope is already cancelled here; disconnect() is quick and never throws.
        room?.let { r -> GlobalScope.launch { r.disconnect() } }
        room = null
    }
}
