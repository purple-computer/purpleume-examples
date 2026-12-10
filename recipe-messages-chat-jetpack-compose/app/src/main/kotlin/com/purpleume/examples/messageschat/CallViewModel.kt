package com.purpleume.examples.messageschat

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.MessagesState
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackKind
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicLong

const val TAG = "pue-sample"

sealed interface Screen {
    data class Join(val error: String? = null) : Screen
    data object Joining : Screen
    data object InCall : Screen
}

/** A video on the strip above the chat. */
data class Video(val name: String, val track: Track, val isLocal: Boolean)

/** Holds the room and the chat. It lives through rotations, so the lines do too. */
class CallViewModel(app: Application) : AndroidViewModel(app) {
    private val _screen = MutableStateFlow<Screen>(Screen.Join())
    val screen: StateFlow<Screen> = _screen.asStateFlow()

    private val _lines = MutableStateFlow<List<ChatLine>>(emptyList())
    val lines: StateFlow<List<ChatLine>> = _lines.asStateFlow()

    private val _messagesState = MutableStateFlow(MessagesState.OFF)
    val messagesState: StateFlow<MessagesState> = _messagesState.asStateFlow()

    private val _allowed = MutableStateFlow(false)
    val allowed: StateFlow<Boolean> = _allowed.asStateFlow()

    private val _videos = MutableStateFlow<List<Video>>(emptyList())
    val videos: StateFlow<List<Video>> = _videos.asStateFlow()

    private val ids = AtomicLong()
    private var room: Room? = null
    private var job: Job? = null

    fun join(name: String, roomName: String, passcode: String) {
        if (job != null) return
        _lines.value = emptyList()
        _screen.value = Screen.Joining
        job = viewModelScope.launch {
            try {
                val tokens = TokenClient(BuildConfig.TOKEN_SERVER, passcode, roomName.trim().lowercase(), name.trim())
                // purpleume:excerpt start
                // messages = true opens the room's message connection next to the call.
                val r = Room.connect(
                    getApplication(), tokens.fetch(),
                    ConnectOptions(messages = true, getToken = { tokens.fetch() }),
                )
                room = r
                _allowed.value = r.localParticipant.permissions.canSendMessages
                launch { r.messagesState.collect { _messagesState.value = it } }
                launch {
                    r.messages.filter { it.topic == CHAT_TOPIC }.collect { m ->
                        // from == null: your server sent it through the REST API.
                        val from = m.participant?.name ?: m.from?.identity ?: "Server"
                        Log.i(TAG, "message received from $from: ${m.payload}")
                        add(ChatLine(ids.incrementAndGet(), from, m.payload, m.sentAt, mine = false, LineStatus.RECEIVED))
                    }
                }
                // purpleume:excerpt end
                Log.i(TAG, "connected to ${r.name} as ${r.localParticipant.identity}")
                publish(r)
                _screen.value = Screen.InCall
                r.events.collect { onEvent(it) }
            } catch (e: TokenException) {
                end(e.message)
            } catch (e: PurpleumeException) {
                end(e.code.value)
            }
        }
    }

    /** Sends a line to everyone else in the room, and shows it as sending, sent or failed. */
    fun send(text: String): Boolean {
        val r = room ?: return false
        if (draftError(text) != null || !canSend(_messagesState.value, _allowed.value)) return false
        val line = ChatLine(ids.incrementAndGet(), "You", text, System.currentTimeMillis(), mine = true, LineStatus.SENDING)
        add(line)
        viewModelScope.launch {
            val status = try {
                val sent = r.sendMessage(text, topic = CHAT_TOPIC)
                Log.i(TAG, "message sent to ${sent.recipients} participants")
                LineStatus.SENT
            } catch (e: PurpleumeException) {
                Log.w(TAG, "message not sent: ${e.code.value}")
                LineStatus.FAILED
            }
            _lines.update { markLine(it, line.id, status) }
        }
        return true
    }

    private fun add(line: ChatLine) = _lines.update { appendLine(it, line) }

    private suspend fun publish(r: Room) {
        // A missing permission or camera ends in PurpleumeException; the call goes on without it.
        try {
            r.localParticipant.publishCamera().track?.let { t -> _videos.update { it + Video("You", t, isLocal = true) } }
        } catch (e: PurpleumeException) {
            Log.w(TAG, "camera: ${e.code.value}")
        }
        try {
            r.localParticipant.publishMicrophone()
        } catch (e: PurpleumeException) {
            Log.w(TAG, "microphone: ${e.code.value}")
        }
    }

    private fun onEvent(event: RoomEvent) {
        when (event) {
            is RoomEvent.TrackSubscribed -> if (event.track.kind == TrackKind.VIDEO) {
                Log.i(TAG, "video subscribed from ${event.participant.identity}")
                _videos.update { it + Video(event.participant.name ?: event.participant.identity, event.track, isLocal = false) }
            }
            is RoomEvent.TrackUnsubscribed -> _videos.update { list -> list.filter { it.track !== event.track } }
            is RoomEvent.Disconnected -> end(event.error?.reason ?: event.reason.value)
            else -> Unit
        }
    }

    fun leave() {
        val r = room
        viewModelScope.launch {
            r?.disconnect()
            end(null)
        }
    }

    private fun end(error: String?) {
        job?.cancel()
        job = null
        room = null
        _videos.value = emptyList()
        _messagesState.value = MessagesState.OFF
        _screen.value = Screen.Join(error)
    }

    override fun onCleared() {
        val r = room ?: return
        // viewModelScope is already cancelled here; disconnect on a scope of its own.
        MainScope().launch { r.disconnect() }
    }
}
