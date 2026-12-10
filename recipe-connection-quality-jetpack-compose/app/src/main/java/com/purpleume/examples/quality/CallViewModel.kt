// The call: joins, publishes the camera and the microphone, and keeps each
// participant's connection quality next to their video.
package com.purpleume.examples.quality

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.ConnectionQuality
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackKind
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

const val TAG = "ConnectionQuality"

data class Tile(val identity: String, val name: String, val isYou: Boolean, val video: Track?, val quality: ConnectionQuality)

data class CallUi(
    val inCall: Boolean = false,
    val busy: Boolean = false,
    val status: String = "",
    val roomName: String = "",
    val tiles: List<Tile> = emptyList(),
    val myQuality: ConnectionQuality = ConnectionQuality.GOOD,
    val reconnectAttempt: Int? = null,
    val suggestCameraOff: Boolean = false,
    val cameraOn: Boolean = false,
    val logSize: Int = 0,
)

class CallViewModel(app: Application) : AndroidViewModel(app) {
    private val _ui = MutableStateFlow(CallUi())
    val ui: StateFlow<CallUi> = _ui.asStateFlow()

    private var room: Room? = null
    private val jobs = mutableListOf<Job>()
    private val watch = PoorWatch()
    private val log = QualityLog()

    fun join(passcode: String, roomName: String, name: String) {
        if (_ui.value.busy || room != null) return
        _ui.update { it.copy(busy = true, status = "Connecting...") }
        val tokens = TokenClient(BuildConfig.TOKEN_SERVER, passcode, roomName.trim().lowercase(), name.trim())
        viewModelScope.launch {
            var joined: Room? = null
            try {
                joined = Room.connect(getApplication(), tokens.fetch(), ConnectOptions(getToken = { tokens.fetch() }))
                joined.localParticipant.publishCamera()
                joined.localParticipant.publishMicrophone()
                room = joined
                watch(joined)
                _ui.update { it.copy(inCall = true, busy = false, status = "", roomName = joined.name, cameraOn = true) }
                refresh(joined)
            } catch (e: Exception) {
                joined?.disconnect()
                _ui.update { it.copy(busy = false, status = describe(e)) }
            }
        }
    }

    private fun watch(r: Room) {
        jobs += viewModelScope.launch {
            r.events.collect { event ->
                when (event) {
                    // purpleume:excerpt start
                    // One handler for everyone: the event says whose quality changed.
                    is RoomEvent.ConnectionQualityChanged -> {
                        val who = event.participant
                        log.add(System.currentTimeMillis(), who.identity, event.quality)
                        Log.i(TAG, "quality ${who.identity} ${event.quality.value}")
                        // Your own weak spell: after 20 s, offer to turn the camera off.
                        if (who.isLocal && watch.update(event.quality, System.currentTimeMillis())) {
                            _ui.update { it.copy(suggestCameraOff = true) }
                        }
                    }
                    // The SDK restores a dropped connection by itself (a Wi-Fi to
                    // cellular switch is an ICE restart); show it on your tile.
                    is RoomEvent.Reconnecting -> _ui.update { it.copy(reconnectAttempt = event.attempt) }
                    is RoomEvent.Reconnected -> _ui.update { it.copy(reconnectAttempt = null) }
                    // purpleume:excerpt end
                    is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                        Log.i(TAG, "video subscribed from ${event.participant.identity}")
                    }
                    is RoomEvent.Disconnected -> return@collect ended("Left the call: ${event.reason.value}")
                    else -> Unit
                }
                refresh(r)
            }
        }
        // Quality events come only on a change: a timer ends the 20 seconds.
        jobs += viewModelScope.launch {
            while (isActive) {
                delay(1000)
                if (watch.check(System.currentTimeMillis())) _ui.update { it.copy(suggestCameraOff = true) }
            }
        }
    }

    /** Rebuilds the tiles from the room. New participants read GOOD until their first measurement. */
    private fun refresh(r: Room) {
        if (room !== r) return
        val me = r.localParticipant
        val tiles = listOf(Tile(me.identity, "You", true, me.getPublication(TrackSource.CAMERA)?.track, me.connectionQuality)) +
            r.remoteParticipants.values.sortedBy { it.identity }.map { p ->
                Tile(p.identity, p.name ?: p.identity, false, p.getPublication(TrackSource.CAMERA)?.track, p.connectionQuality)
            }
        _ui.update { it.copy(tiles = tiles, myQuality = me.connectionQuality, logSize = log.entries.size) }
    }

    fun setCamera(on: Boolean) {
        val r = room ?: return
        _ui.update { it.copy(suggestCameraOff = false) }
        viewModelScope.launch {
            try {
                // Off: the microphone stays on and keeps the call going.
                if (on) r.localParticipant.publishCamera() else r.localParticipant.unpublish(TrackSource.CAMERA)
                _ui.update { it.copy(cameraOn = on) }
            } catch (e: PurpleumeException) {
                _ui.update { it.copy(status = describe(e)) }
            }
            refresh(r)
        }
    }

    fun dismissSuggestion() = _ui.update { it.copy(suggestCameraOff = false) }

    /** The quality changes so far, for a support ticket. */
    fun qualityReport(): String = log.report(room?.name ?: "")

    fun leave() {
        val r = room ?: return
        viewModelScope.launch { r.disconnect() }
    }

    private fun ended(text: String) {
        jobs.forEach { it.cancel() }
        jobs.clear()
        room = null
        _ui.value = CallUi(status = text)
    }

    override fun onCleared() {
        room?.let { r -> MainScope().launch { r.disconnect() } }
    }
}

fun describe(e: Throwable): String = when (e) {
    is PurpleumeException -> listOfNotNull(e.code.value, e.reason).joinToString(" / ") + ": ${e.message}"
    else -> e.message ?: e.toString()
}
