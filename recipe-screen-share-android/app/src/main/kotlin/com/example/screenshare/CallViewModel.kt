package com.example.screenshare

import android.app.Application
import android.content.Intent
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
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch

private const val TAG = "RecipeScreenShare"

/** The join form. Kept here, so it is still filled in after the call. */
class JoinForm {
    var passcode by mutableStateOf("")
    var room by mutableStateOf("screen-demo")
    var name by mutableStateOf("Android")
}

/** The call: the microphone, and the screen while the person shares it. */
class CallViewModel(app: Application) : AndroidViewModel(app) {
    val form = JoinForm()
    var inCall by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var share by mutableStateOf(Share.IDLE)
        private set
    var remoteVideo by mutableStateOf<Track?>(null)
        private set
    var notice by mutableStateOf<String?>(null)

    private var room: Room? = null
    private var events: Job? = null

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
                inCall = true
                Log.i(TAG, "connected to ${r.name} as ${r.localParticipant.identity}")
                events = launch { r.events.collect(::onEvent) }
                r.localParticipant.publishMicrophone()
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

    /** The consent dialog is about to open. */
    fun asking() {
        share = next(share, ShareEvent.Ask)
    }

    // purpleume:excerpt start
    /**
     * The answer of the consent dialog. [data] is single-use (Android 14 and
     * later): ask again for every share. publishScreen starts the SDK's
     * ScreenCaptureService (foregroundServiceType="mediaProjection") and
     * captures with MediaProjection; it must run while the activity is in front.
     */
    fun onConsent(granted: Boolean, data: Intent?) {
        share = next(share, ShareEvent.Consent(granted && data != null))
        val r = room
        if (share != Share.STARTING || r == null || data == null) return
        viewModelScope.launch {
            try {
                r.localParticipant.publishScreen(data)
                share = next(share, ShareEvent.Published)
                Log.i(TAG, "screen published")
            } catch (e: PurpleumeException) {
                Log.w(TAG, "screen: ${e.code}: ${e.message}")
                share = next(share, ShareEvent.Ended)
                notice = shareProblem(e.code)
            }
        }
    }

    /** Stop sharing. Unpublishing stops the capture and the foreground service. */
    fun stopSharing() {
        val r = room ?: return
        viewModelScope.launch { r.localParticipant.unpublish(TrackSource.SCREEN) }
    }
    // purpleume:excerpt end

    private fun onEvent(event: RoomEvent) {
        when (event) {
            // Also when the person stops from the system's cast chip or notification.
            is RoomEvent.TrackUnpublished -> if (event.participant.isLocal && event.publication.source == TrackSource.SCREEN) {
                Log.i(TAG, "screen unpublished")
                share = next(share, ShareEvent.Ended)
            }
            is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                Log.i(TAG, "remote video subscribed from ${event.participant.identity} (${event.publication.source.value})")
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
        events?.cancel()
        room = null
        remoteVideo = null
        share = Share.IDLE
        inCall = false
    }

    override fun onCleared() {
        val r = room ?: return
        MainScope().launch { r.disconnect() }
    }
}
