package com.example.deviceswitch

import android.app.Application
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.AudioRoute
import com.purpleume.rtc.AudioRouter
import com.purpleume.rtc.CameraFacing
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackKind
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch

private const val TAG = "RecipeDeviceSwitch"

/** The join form. Kept here, so it is still filled in after the call. */
class JoinForm {
    var passcode by mutableStateOf("")
    var room by mutableStateOf("devices-demo")
    var name by mutableStateOf("Android")
}

/** The call, with the two switches: the camera lens and the audio output. */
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
    var facing by mutableStateOf(CameraFacing.FRONT)
        private set
    /** The room's audio router (null when not in a call): route and availableRoutes are StateFlows. */
    var audio by mutableStateOf<AudioRouter?>(null)
        private set
    var notice by mutableStateOf<String?>(null)

    private var room: Room? = null
    private var jobs = mutableListOf<Job>()

    fun join(tokenServer: String) {
        if (busy || inCall) return
        busy = true
        notice = null
        val roomName = form.room.trim().lowercase()
        val name = form.name.trim()
        viewModelScope.launch {
            val tokens = TokenClient(tokenServer, form.passcode)
            try {
                val token = tokens.fetch(roomName, name)
                val r = Room.connect(getApplication(), token, ConnectOptions(getToken = { tokens.fetch(roomName, name) }))
                room = r
                audio = r.audio
                inCall = true
                Log.i(TAG, "connected to ${r.name} as ${r.localParticipant.identity}")
                jobs += launch { r.events.collect(::onEvent) }
                // The SDK picks a route by itself (Bluetooth, then wired, then the speaker); log every change.
                r.audio?.let { router -> jobs += launch { router.route.collect { logRoute(it) } } }
                r.localParticipant.publishMicrophone()
                localVideo = r.localParticipant.publishCamera().track
                Log.i(TAG, "camera and microphone published")
            } catch (e: TokenException) {
                notice = e.message
            } catch (e: PurpleumeException) {
                Log.w(TAG, "join failed: ${e.code}", e)
                notice = "Could not join: ${e.code.value}"
            } finally {
                busy = false
            }
        }
    }

    // purpleume:excerpt start
    /** Moves the published camera to the other lens. The publication stays the same. */
    fun flipCamera() {
        val r = room ?: return
        viewModelScope.launch {
            try {
                facing = r.localParticipant.switchCamera()
                Log.i(TAG, "camera switched to $facing")
            } catch (e: PurpleumeException) {
                notice = switchProblem(e.code)
            }
        }
    }

    /** Plays the call on [route]; null goes back to the SDK's automatic choice. */
    fun chooseOutput(route: AudioRoute?) {
        audio?.setRoute(route)
    }
    // purpleume:excerpt end

    private fun logRoute(route: AudioRoute) {
        // What Android itself uses for the call, to compare with the SDK's choice.
        val device = if (Build.VERSION.SDK_INT >= 31) {
            val am = getApplication<Application>().getSystemService(Context.AUDIO_SERVICE) as AudioManager
            am.communicationDevice?.let { "type ${it.type} (${it.productName})" } ?: "none"
        } else "n/a below Android 12"
        Log.i(TAG, "audio route $route, communication device $device")
    }

    private fun onEvent(event: RoomEvent) {
        when (event) {
            is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                Log.i(TAG, "remote video subscribed from ${event.participant.identity}")
                remoteVideo = event.track
            }
            is RoomEvent.TrackUnsubscribed -> if (event.track == remoteVideo) remoteVideo = null
            is RoomEvent.Disconnected -> {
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
        jobs.forEach { it.cancel() }
        jobs.clear()
        room = null
        audio = null
        localVideo = null
        remoteVideo = null
        facing = CameraFacing.FRONT
        inCall = false
    }

    override fun onCleared() {
        val r = room ?: return
        MainScope().launch { r.disconnect() }
    }
}
