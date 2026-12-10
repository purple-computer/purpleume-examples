package com.purpleume.examples.voicechat

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val TAG = "RandomVoice"

enum class Phase { IDLE, SEARCHING, TALKING }

/** One side of the call as the screen shows it. */
data class Voice(val name: String, val colour: String?, val muted: Boolean, val hearing: Boolean = true)

data class VoiceUiState(
    val phase: Phase = Phase.IDLE,
    val me: Voice? = null,
    /** null while the stranger is still connecting. */
    val stranger: Voice? = null,
    val mutedByMe: Boolean = false,
    val note: String = "",
)

/**
 * Searching, the call, Mute, Next, Report and Stop. The room lives here, not
 * in a composable; RoomForegroundService keeps the call going with the screen
 * off while the phase is TALKING.
 */
class VoiceViewModel(application: Application, private val api: VoiceApi) : AndroidViewModel(application) {
    private val _state = MutableStateFlow(VoiceUiState())
    val state: StateFlow<VoiceUiState> = _state.asStateFlow()

    private var room: Room? = null
    private var match: MatchResult? = null
    private var search: Job? = null
    private var events: Job? = null
    private var waitForReturn: Job? = null

    /** Talk, after the microphone permission was granted. */
    fun talk() = searchAgain()

    private fun searchAgain() {
        search?.cancel()
        _state.update { it.copy(phase = Phase.SEARCHING, me = null, stranger = null) }
        search = viewModelScope.launch {
            while (_state.value.phase == Phase.SEARCHING) {
                ask()
                delay(SEARCH_EVERY_MS)
            }
        }
    }

    // purpleume:excerpt start
    /**
     * Asks to be paired. Once the server pairs you, the answer carries a token
     * for a new room made for voice only: `maxResolution: 'audio'` and the
     * microphone as the only source.
     */
    private suspend fun ask() {
        try {
            val m = api.match()
            if (m.status == "banned") return stop("You cannot be matched right now.")
            if (!m.matched) return
            // getToken: the SDK asks for a fresh token when it reconnects.
            val room = Room.connect(getApplication(), m.token!!, ConnectOptions(getToken = { api.token() }))
            this.room = room
            match = m
            events = viewModelScope.launch { room.events.collect { onEvent(room, it) } }
            room.localParticipant.publishMicrophone()
            CallNotification.start(getApplication(), "On a call as ${m.nickname}")
            Log.i(TAG, "joined ${room.name} as ${m.nickname}")
            _state.update { it.copy(phase = Phase.TALKING, note = "") }
            refresh(room)
        } catch (e: ApiException) {
            _state.update { it.copy(note = e.message ?: "") }
        } catch (e: PurpleumeException) {
            _state.update { it.copy(note = "${e.code.value}: ${e.message}") }
            next()
        }
    }
    // purpleume:excerpt end

    private fun onEvent(room: Room, event: RoomEvent) {
        if (this.room !== room) return
        when (event) {
            is RoomEvent.ParticipantJoined -> {
                // The stranger came back after a dropped connection.
                waitForReturn?.cancel()
                _state.update { it.copy(note = "") }
            }
            is RoomEvent.ParticipantLeft ->
                if (afterLeft(event.reason) == AfterLeft.WAIT_FOR_RETURN) {
                    _state.update { it.copy(note = "Their connection dropped. Waiting for them...") }
                    waitForReturn?.cancel()
                    waitForReturn = viewModelScope.launch { delay(RETURN_WINDOW_MS); next() }
                } else {
                    _state.update { it.copy(note = "The stranger left.") }
                    next()
                }
            is RoomEvent.TrackSubscribed -> Log.i(TAG, "trackSubscribed ${event.participant.name} ${event.publication.source.value}")
            is RoomEvent.Reconnecting -> _state.update { it.copy(note = "Your connection dropped. Reconnecting...") }
            is RoomEvent.Reconnected -> _state.update { it.copy(note = "") }
            // Removed from the room, for example after being reported.
            is RoomEvent.Disconnected -> if (event.reason != DisconnectReason.CLIENT_INITIATED) {
                stop("The call ended: ${event.reason.value}.")
            }
            else -> Unit
        }
        refresh(room)
    }

    /** You and the stranger: nicknames, colours, and who is muted. */
    private fun refresh(room: Room) {
        val m = match ?: return
        val stranger = room.remoteParticipants.values.firstOrNull()
        val theirMic = stranger?.getPublication(TrackSource.MICROPHONE)
        val myMic = room.localParticipant.getPublication(TrackSource.MICROPHONE)
        _state.update {
            it.copy(
                me = Voice("${m.nickname} (you)", m.colour, myMic?.muted ?: false),
                // A muted microphone is not a dropped call: the screen says so.
                stranger = stranger?.let { s -> Voice(s.name ?: "Stranger", colourOfMetadata(s.metadata), theirMic?.muted ?: false, theirMic?.track != null) },
                mutedByMe = myMic?.mutedByPublisher ?: false,
            )
        }
    }

    fun toggleMute() = viewModelScope.launch {
        val room = room ?: return@launch
        runCatching { room.localParticipant.setMuted(TrackSource.MICROPHONE, !_state.value.mutedByMe) }
        refresh(room)
    }

    private suspend fun hangUp() {
        waitForReturn?.cancel()
        CallNotification.stop(getApplication())
        events?.cancel()
        val old = room
        room = null
        match = null
        withContext(NonCancellable) {
            old?.disconnect()
            runCatching { api.leave() }
        }
    }

    /** Next: leave this stranger and look for someone new. */
    fun next() = viewModelScope.launch {
        hangUp()
        searchAgain()
    }

    /** Leaves first, then reports: the server still knows who the stranger was. */
    fun report() = viewModelScope.launch {
        search?.cancel()
        val old = room
        room = null
        events?.cancel()
        withContext(NonCancellable) { old?.disconnect() }
        try {
            api.report()
            _state.update { it.copy(note = "Reported. They are out of the call.") }
        } catch (e: ApiException) {
            _state.update { it.copy(note = e.message ?: "") }
        }
        hangUp()
        searchAgain()
    }

    fun stop(note: String = "") {
        search?.cancel()
        _state.update { it.copy(phase = Phase.IDLE, me = null, stranger = null, note = note) }
        CallNotification.stop(getApplication())
        viewModelScope.launch { hangUp() }
    }

    fun microphoneDenied() = _state.update { it.copy(note = "Allow the microphone to talk.") }

    override fun onCleared() {
        val old = room
        room = null
        CallNotification.stop(getApplication())
        MainScope().launch {
            old?.disconnect()
            runCatching { api.leave() }
        }
    }
}
