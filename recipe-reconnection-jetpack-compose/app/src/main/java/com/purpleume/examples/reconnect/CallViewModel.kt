// The call with reconnection: a short token, getToken for a fresh one, the
// ReconnectPolicy written out, and room.state and the events turned into what
// the screen shows.
package com.purpleume.examples.reconnect

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.ReconnectPolicy
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.RoomState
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

const val TAG = "Reconnection"

data class CallUi(
    val inCall: Boolean = false,
    val busy: Boolean = false,
    val status: String = "",
    val roomName: String = "",
    val state: RoomState = RoomState.DISCONNECTED,
    val banner: String = "",
    val myVideo: Track? = null,
    val remoteVideo: Track? = null,
    val end: EndScreen? = null,
)

class CallViewModel(app: Application) : AndroidViewModel(app) {
    private val _ui = MutableStateFlow(CallUi())
    val ui: StateFlow<CallUi> = _ui.asStateFlow()

    private var room: Room? = null
    private val jobs = mutableListOf<Job>()
    private var last: Triple<String, String, String>? = null

    fun join(passcode: String, roomName: String, name: String) {
        if (_ui.value.busy || room != null) return
        last = Triple(passcode, roomName, name)
        _ui.update { it.copy(busy = true, status = "Connecting...", end = null) }
        // The server's token is valid for two minutes: enough to join. After
        // that, a reconnection needs a fresh one, which getToken fetches.
        val tokens = TokenClient(BuildConfig.TOKEN_SERVER, passcode, roomName.trim().lowercase(), name.trim())
        viewModelScope.launch {
            val joined = try {
                // purpleume:excerpt start
                Room.connect(
                    getApplication(),
                    tokens.fetch(),
                    ConnectOptions(
                        // Called when the SDK needs a new token to get back in.
                        getToken = { tokens.fetch() },
                        // The defaults, written out to show where to tune them.
                        reconnect = ReconnectPolicy(maxAttempts = 10, initialDelayMs = 300, maxDelayMs = 5_000),
                    ),
                ).also { r ->
                    room = r
                    jobs += viewModelScope.launch { r.state.collect { s -> _ui.update { it.copy(state = s) } } }
                    jobs += viewModelScope.launch {
                        r.events.collect { event ->
                            when (event) {
                                is RoomEvent.Reconnecting -> banner(reconnectingText(event.attempt, event.delayMs))
                                is RoomEvent.Reconnected -> banner(reconnectedText(event.resumed))
                                is RoomEvent.Disconnected -> return@collect ended(endScreenFor(event.reason, event.error?.reason))
                                else -> Unit
                            }
                            refresh(r)
                        }
                    }
                }
                // purpleume:excerpt end
            } catch (e: Exception) {
                _ui.update { it.copy(busy = false, status = describe(e)) }
                return@launch
            }
            _ui.update { it.copy(inCall = true, busy = false, status = "", roomName = joined.name) }
            // Publishing apart from joining: a drop while publishing shows a line
            // instead of ending a call the SDK can still bring back.
            try {
                joined.localParticipant.publishCamera()
                joined.localParticipant.publishMicrophone()
            } catch (e: PurpleumeException) {
                _ui.update { it.copy(status = "Could not publish: ${describe(e)}") }
            }
            refresh(joined)
        }
    }

    private fun banner(text: String) {
        Log.i(TAG, text)
        _ui.update { it.copy(banner = text) }
    }

    /** Video by track: after a new session the sids change and VideoTile makes new renderers. */
    private fun refresh(r: Room) {
        if (room !== r) return
        val other = r.remoteParticipants.values.firstOrNull()
        val remote = other?.getPublication(TrackSource.CAMERA)?.track
        if (remote != null && remote.kind == TrackKind.VIDEO && remote != _ui.value.remoteVideo) {
            Log.i(TAG, "video subscribed from ${other.identity} (${remote.sid})")
        }
        _ui.update { it.copy(myVideo = r.localParticipant.getPublication(TrackSource.CAMERA)?.track, remoteVideo = remote) }
    }

    fun leave() {
        val r = room ?: return
        viewModelScope.launch { r.disconnect() }
    }

    /** A room object is single-use once disconnected: Rejoin connects again. */
    fun rejoin() {
        val (passcode, roomName, name) = last ?: return
        join(passcode, roomName, name)
    }

    private fun ended(end: EndScreen) {
        Log.i(TAG, "ended: ${end.title}")
        jobs.forEach { it.cancel() }
        jobs.clear()
        room = null
        _ui.value = CallUi(end = end)
    }

    override fun onCleared() {
        room?.let { r -> MainScope().launch { r.disconnect() } }
    }
}

fun describe(e: Throwable): String = when (e) {
    is PurpleumeException -> listOfNotNull(e.code.value, e.reason).joinToString(" / ") + ": ${e.message}"
    else -> e.message ?: e.toString()
}
