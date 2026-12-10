// The call and the stats panel: while the panel is open, room.getStats()
// every two seconds; the last minute is kept for the sparkline and for the
// Copy diagnostics button.
package com.purpleume.examples.callstats

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.RoomState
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

const val TAG = "CallStats"

data class CallUi(
    val inCall: Boolean = false,
    val busy: Boolean = false,
    val status: String = "",
    val roomName: String = "",
    val myVideo: Track? = null,
    val remoteVideo: Track? = null,
    val remoteName: String = "",
    val panelOpen: Boolean = false,
    val latest: StatsSample? = null,
    val rttSeries: List<Double> = emptyList(),
    val via: String = "",
    val quality: String = "",
)

class CallViewModel(app: Application) : AndroidViewModel(app) {
    private val _ui = MutableStateFlow(CallUi())
    val ui: StateFlow<CallUi> = _ui.asStateFlow()

    private var room: Room? = null
    private var events: Job? = null
    private var poller: Job? = null
    private val history = StatsHistory()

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
                _ui.update { it.copy(inCall = true, busy = false, status = "", roomName = joined.name) }
                refresh(joined)
            } catch (e: Exception) {
                joined?.disconnect()
                _ui.update { it.copy(busy = false, status = describe(e)) }
            }
        }
    }

    private fun watch(r: Room) {
        events = viewModelScope.launch {
            r.events.collect { event ->
                when (event) {
                    is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                        Log.i(TAG, "video subscribed from ${event.participant.identity}")
                    }
                    // Rates from before a reconnect would mislead.
                    is RoomEvent.Reconnected -> history.clear()
                    is RoomEvent.Disconnected -> return@collect ended("Left the call: ${event.reason.value}")
                    else -> Unit
                }
                refresh(r)
            }
        }
    }

    /** The chart button: opens the panel and starts the two-second ticks, or stops them. */
    fun togglePanel() {
        val r = room ?: return
        if (poller != null) {
            poller?.cancel()
            poller = null
            _ui.update { it.copy(panelOpen = false) }
            return
        }
        _ui.update { it.copy(panelOpen = true) }
        poller = viewModelScope.launch {
            // purpleume:excerpt start
            while (isActive) {
                // getStats() needs a connected room: skip the tick while the SDK
                // reconnects, and keep the last values on screen.
                if (r.state.value == RoomState.CONNECTED) {
                    try {
                        val s = r.getStats()
                        // Already rates: bits per second, loss as a fraction 0-1,
                        // rttMs and packetLoss null until measured.
                        history.add(StatsSample(s.rttMs, s.packetLoss, s.bitrateUp, s.bitrateDown, s.connectionType?.value, s.timestamp))
                        Log.i(TAG, "stats rtt=${formatRtt(s.rttMs)} loss=${formatLoss(s.packetLoss)} up=${formatKbps(s.bitrateUp)} down=${formatKbps(s.bitrateDown)}")
                    } catch (e: PurpleumeException) {
                        Log.w(TAG, "getStats: ${describe(e)}")
                    }
                }
                _ui.update {
                    it.copy(
                        latest = history.latest,
                        rttSeries = history.rttSeries,
                        via = r.connectionInfo.via.name.lowercase(),
                        quality = r.localParticipant.connectionQuality.value,
                    )
                }
                delay(2_000)
            }
            // purpleume:excerpt end
        }
    }

    /** JSON for a support ticket: the room, the node, your quality and the last minute of samples. */
    fun diagnostics(): String {
        val r = room ?: return "{}"
        val info = r.connectionInfo
        return diagnosticsReport(
            r.name, r.sid, info.via.name.lowercase(), info.url, info.edgeId, info.coreId,
            r.localParticipant.connectionQuality.value, history.samples,
        )
    }

    private fun refresh(r: Room) {
        if (room !== r) return
        val other = r.remoteParticipants.values.firstOrNull()
        _ui.update {
            it.copy(
                myVideo = r.localParticipant.getPublication(TrackSource.CAMERA)?.track,
                remoteVideo = other?.getPublication(TrackSource.CAMERA)?.track,
                remoteName = other?.let { p -> p.name ?: p.identity } ?: "",
            )
        }
    }

    fun leave() {
        val r = room ?: return
        viewModelScope.launch { r.disconnect() }
    }

    private fun ended(text: String) {
        // Stop the ticks first: getStats() never runs on a closed room.
        poller?.cancel()
        poller = null
        events?.cancel()
        room = null
        history.clear()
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
