package com.example.cameramicpermissions

import android.app.Application
import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackKind
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

private const val TAG = "RecipePermissions"

/** The join form. Kept here, so it is still filled in after the call. */
class JoinForm {
    var passcode by mutableStateOf("")
    var room by mutableStateOf("permissions-demo")
    var name by mutableStateOf("Android")
}

/** The call: joins with a token for what was allowed, and publishes exactly that. */
class CallViewModel(app: Application) : AndroidViewModel(app) {
    val form = JoinForm()
    var inCall by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var localVideo by mutableStateOf<Track?>(null)
        private set
    var remoteVideo by mutableStateOf<Track?>(null)
        private set
    /** A sentence for the person: why there is no video, or why joining failed. */
    var notice by mutableStateOf<String?>(null)

    private var room: Room? = null
    private var events: Job? = null

    fun join(tokenServer: String, passcode: String, roomName: String, name: String, sources: List<String>) {
        if (busy || inCall) return
        busy = true
        notice = null
        viewModelScope.launch {
            val tokens = TokenClient(tokenServer, passcode)
            try {
                val token = tokens.fetch(roomName, name, sources)
                // getToken: the SDK asks again when it reconnects after the token expired.
                val r = Room.connect(getApplication(), token, ConnectOptions(getToken = { tokens.fetch(roomName, name, sources) }))
                room = r
                inCall = true
                Log.i(TAG, "connected to ${r.name} as ${r.localParticipant.identity}, sources=$sources")
                events = launch { r.events.collect(::onEvent) }
                publish(r, sources)
            } catch (e: TokenException) {
                notice = e.message
            } catch (e: PurpleumeException) {
                Log.w(TAG, "connect failed: ${e.code}", e)
                notice = "Could not join: ${e.code.value}"
            } finally {
                busy = false
            }
        }
    }

    private suspend fun publish(r: Room, sources: List<String>) {
        if (MICROPHONE in sources) {
            val started = SystemClock.elapsedRealtime()
            try {
                r.localParticipant.publishMicrophone()
                Log.i(TAG, "microphone published in ${SystemClock.elapsedRealtime() - started} ms")
            } catch (e: PurpleumeException) {
                Log.w(TAG, "microphone: ${e.code} after ${SystemClock.elapsedRealtime() - started} ms: ${e.message}")
                notice = "The microphone could not start (${e.code.value})."
            }
        }
        if (CAMERA in sources) {
            try {
                localVideo = r.localParticipant.publishCamera().track
                Log.i(TAG, "camera published")
            } catch (e: PurpleumeException) {
                // No camera, or another app holds it: say so and stay in the call with the microphone.
                Log.w(TAG, "camera: ${e.code}: ${e.message}")
                notice = cameraProblem(e.code) ?: "The camera could not start (${e.code.value})."
            }
        } else {
            notice = notice ?: "You are in the call with the microphone only."
        }
    }

    private fun onEvent(event: RoomEvent) {
        when (event) {
            is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                Log.i(TAG, "remote video subscribed from ${event.participant.identity}")
                remoteVideo = event.track
            }
            is RoomEvent.TrackUnsubscribed -> if (event.track == remoteVideo) remoteVideo = null
            is RoomEvent.Disconnected -> {
                Log.i(TAG, "disconnected: ${event.reason}")
                reset()
                notice = "The call ended (${event.reason.value})."
            }
            else -> Unit
        }
    }

    fun leave() {
        val r = room ?: return
        viewModelScope.launch { r.disconnect() }
        reset()
        notice = null
    }

    private fun reset() {
        events?.cancel()
        room = null
        localVideo = null
        remoteVideo = null
        inCall = false
    }

    override fun onCleared() {
        val r = room ?: return
        // viewModelScope is already cancelled here.
        kotlinx.coroutines.MainScope().launch { r.disconnect() }
    }
}
