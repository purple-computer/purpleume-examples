package com.example.muteunmute

import android.app.Application
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.LocalTrackPublication
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch

private const val TAG = "RecipeMute"

/** The join form. Kept here, so it is still filled in after the call. */
class JoinForm {
    var passcode by mutableStateOf("")
    var room by mutableStateOf("mute-demo")
    var name by mutableStateOf("Android")
}

/** The call: your two buttons, everyone's tiles, and the host's mute. */
class CallViewModel(app: Application) : AndroidViewModel(app) {
    val form = JoinForm()
    var inCall by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var isHost by mutableStateOf(false)
        private set
    var tiles by mutableStateOf(emptyList<Tile>())
        private set
    var microphone by mutableStateOf(buttonState(TrackSource.MICROPHONE, false, false))
        private set
    var camera by mutableStateOf(buttonState(TrackSource.CAMERA, false, false))
        private set
    var notice by mutableStateOf<String?>(null)

    private var room: Room? = null
    private var tokens: TokenClient? = null
    private var events: Job? = null

    fun join(tokenServer: String) {
        if (busy || inCall) return
        busy = true
        notice = null
        val roomName = form.room.trim().lowercase()
        val name = form.name.trim()
        viewModelScope.launch {
            val client = TokenClient(tokenServer, form.passcode)
            try {
                val token = client.fetch(roomName, name)
                val r = Room.connect(getApplication(), token, ConnectOptions(getToken = { client.fetch(roomName, name) }))
                room = r
                tokens = client
                isHost = client.isHost
                inCall = true
                Log.i(TAG, "connected to ${r.name} as ${r.localParticipant.identity} host=$isHost")
                events = launch { r.events.collect(::onEvent) }
                r.localParticipant.publishMicrophone()
                r.localParticipant.publishCamera()
                refresh()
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
    /** Your own button: mute or unmute your microphone or camera. */
    fun toggle(source: TrackSource) {
        val r = room ?: return
        val pub = r.localParticipant.getPublication(source) ?: return
        viewModelScope.launch {
            try {
                // A muted track stays published and sends nothing; the others get TrackMuted.
                r.localParticipant.setMuted(pub, !pub.muted)
            } catch (e: PurpleumeException) {
                // FORBIDDEN while the host holds the mute: only the server can lift it.
                notice = muteProblem(e.code, source)
            }
            refresh()
        }
    }

    /** Host only: mute (or allow) someone else's microphone or camera through the server. */
    fun hostMute(identity: String, source: TrackSource, muted: Boolean) {
        val r = room ?: return
        val client = tokens ?: return
        viewModelScope.launch {
            try {
                client.mute(r.name, identity, source.value, muted)
                // The tile changes when the room reports TrackMuted, not here.
            } catch (e: TokenException) {
                notice = e.message
            }
        }
    }

    // purpleume:excerpt end

    private fun onEvent(event: RoomEvent) {
        when (event) {
            is RoomEvent.TrackMuted -> {
                Log.i(TAG, "muted ${event.participant.identity} ${event.publication.source.value} ${event.muted}")
                val own = event.publication as? LocalTrackPublication
                if (own != null && own.mutedByServer) notice = "The host muted your ${own.source.value}."
                else if (own != null && !own.mutedByServer && notice?.startsWith("The host muted") == true) notice = null
            }
            is RoomEvent.Disconnected -> {
                reset()
                notice = "The call ended (${event.reason.value})."
                return
            }
            else -> Unit
        }
        refresh()
    }

    /** Rebuilds the tiles and the buttons from the room's participants and publications. */
    private fun refresh() {
        val r = room ?: return
        val me = r.localParticipant
        tiles = listOf(tileOf(me, isLocal = true)) + r.remoteParticipants.values.sortedBy { it.name ?: it.identity }.map { tileOf(it, isLocal = false) }
        microphone = me.getPublication(TrackSource.MICROPHONE).let { buttonState(TrackSource.MICROPHONE, it?.mutedByPublisher == true, it?.mutedByServer == true) }
        camera = me.getPublication(TrackSource.CAMERA).let { buttonState(TrackSource.CAMERA, it?.mutedByPublisher == true, it?.mutedByServer == true) }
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
        tokens = null
        tiles = emptyList()
        inCall = false
    }

    override fun onCleared() {
        val r = room ?: return
        MainScope().launch { r.disconnect() }
    }
}
