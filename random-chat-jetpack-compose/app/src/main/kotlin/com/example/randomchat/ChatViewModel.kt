// The matching and the call live here, not in a composable: the ViewModel
// outlives a rotation, so the search and the room carry on while the
// activity is rebuilt. The screen collects one StateFlow.
package com.example.randomchat

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.MessagesState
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val TAG = "RandomChat"

/** How long to wait for the other person to arrive in the room before looking again. */
private const val PEER_TIMEOUT_MS = 15_000L

enum class Phase { IDLE, SEARCHING, CONNECTING, TALKING, BANNED }

data class ChatLine(val mine: Boolean, val text: String)

data class ChatUiState(
    val phase: Phase = Phase.IDLE,
    val status: String = "Press Start to meet someone.",
    val peerVideo: Track? = null,
    val peerNotice: String? = null,
    val myVideo: Track? = null,
    val myNotice: String? = null,
    val lines: List<ChatLine> = emptyList(),
    val canSend: Boolean = false,
)

class ChatViewModel(app: Application) : AndroidViewModel(app) {
    private val server = ChatServer(BuildConfig.SERVER_URL)
    private val _state = MutableStateFlow(ChatUiState())
    val state: StateFlow<ChatUiState> = _state.asStateFlow()

    private var room: Room? = null
    /** The search, then the call it led to. Next and Stop cancel it. */
    private var attempt: Job? = null
    /** The collectors of the current room's events and messages. */
    private val roomJobs = mutableListOf<Job>()

    private suspend fun <T> io(block: () -> T): T = withContext(Dispatchers.IO) { block() }

    fun start(camera: Boolean, microphone: Boolean) {
        if (!camera || !microphone) {
            _state.update { it.copy(status = "Allow the camera and the microphone to meet someone.") }
            return
        }
        restart("Looking for someone...")
    }

    /** Leaves the room and the match, and looks for the next person. */
    fun next(status: String = "Looking for someone new...") = restart(status)

    private fun restart(status: String) {
        attempt?.cancel()
        attempt = viewModelScope.launch {
            hangUp()
            search(status)
        }
    }

    /**
     * Asks the server once a second until it pairs us, then joins the room it
     * made for the two. The token is all the app gets: the server picked the
     * room and the identity.
     */
    private suspend fun search(status: String) {
        _state.value = ChatUiState(phase = Phase.SEARCHING, status = status)
        while (true) {
            val answer = try {
                io { server.match() }
            } catch (e: ServerException) {
                _state.update { ChatUiState(status = e.message ?: "The server failed.") }
                return
            }
            when (answer) {
                MatchAnswer.Waiting -> delay(1_000)
                MatchAnswer.Slow -> delay(5_000)
                MatchAnswer.Banned -> {
                    _state.value = ChatUiState(phase = Phase.BANNED, status = "You cannot be matched right now.")
                    return
                }
                is MatchAnswer.Matched -> return join(answer.token)
            }
        }
    }

    // purpleume:excerpt start
    private suspend fun join(token: String) {
        _state.update { it.copy(phase = Phase.CONNECTING, status = "Connecting...") }
        // getToken: a fresh token for the same match when the SDK reconnects.
        // messages: the text chat on the topic "chat".
        val options = ConnectOptions(getToken = { io { server.token() } }, messages = true)
        val r = try {
            Room.connect(getApplication(), token, options)
        } catch (e: PurpleumeException) {
            return next("Could not connect (${e.code.value}). Looking for someone new...")
        }
        room = r
        roomJobs += viewModelScope.launch { r.events.collect { onEvent(r, it) } }
        roomJobs += viewModelScope.launch { r.messages.collect { m -> if (m.topic == "chat" && m.from != null) addLine(ChatLine(false, m.payload)) } }
        roomJobs += viewModelScope.launch { r.messagesState.collect { refresh() } }
        try {
            r.localParticipant.publishCamera()
            r.localParticipant.publishMicrophone()
        } catch (e: PurpleumeException) {
            Log.w(TAG, "publish failed: ${e.code.value}")
            _state.update { it.copy(status = "Camera or microphone: ${e.code.value}") }
        }
        refresh()
        // The other person may have closed the app just after the match.
        delay(PEER_TIMEOUT_MS)
        if (room === r && r.remoteParticipants.isEmpty()) next("The other person did not connect. Looking for someone new...")
    }
    // purpleume:excerpt end

    private fun onEvent(r: Room, event: RoomEvent) {
        if (r !== room) return
        when (event) {
            is RoomEvent.TrackSubscribed ->
                Log.i(TAG, "subscribed to ${event.track.kind.value} of ${event.participant.identity}")
            // The other person pressed Next, closed the app, or was removed.
            is RoomEvent.ParticipantLeft -> return next(peerLeftMessage(event.reason))
            is RoomEvent.Disconnected -> {
                val why = endedMessage(event.reason, event.error?.reason) ?: return
                if (endsSearching(event.reason, event.error?.reason)) stop(why) else next("$why Looking for someone new...")
                return
            }
            else -> Unit // new events may appear in later SDK versions
        }
        refresh()
    }

    /** The tiles and the chat box, from the room. */
    private fun refresh() {
        val r = room ?: return
        val peer = r.remoteParticipants.values.firstOrNull()
        val peerCam = peer?.getPublication(TrackSource.CAMERA)
        val myCam = r.localParticipant.getPublication(TrackSource.CAMERA)
        _state.update {
            it.copy(
                phase = if (peer != null) Phase.TALKING else Phase.CONNECTING,
                status = if (peer != null) "Connected. Say hello." else it.status,
                peerVideo = peerCam?.track?.takeIf { !peerCam.muted },
                // Your own video is moderated too.
                peerNotice = moderationNotice(peerCam?.moderation),
                myVideo = myCam?.track,
                myNotice = moderationNotice(myCam?.moderation),
                canSend = peer != null && r.messagesState.value == MessagesState.OPEN &&
                    r.localParticipant.permissions.canSendMessages,
            )
        }
    }

    private fun addLine(line: ChatLine) = _state.update { it.copy(lines = (it.lines + line).takeLast(100)) }

    fun send(typed: String) {
        val r = room ?: return
        val text = chatLine(typed) ?: return
        viewModelScope.launch {
            // Right after the channel opens, a send can still fail with
            // NOT_CONNECTED: try a few more times before giving up.
            for (attemptNo in 1..3) {
                try {
                    r.sendMessage(text, topic = "chat")
                    addLine(ChatLine(true, text))
                    return@launch
                } catch (e: PurpleumeException) {
                    if (e.code != PurpleumeErrorCode.NOT_CONNECTED || attemptNo == 3 || room !== r) {
                        _state.update { it.copy(status = "The message was not sent: ${e.code.value}") }
                        return@launch
                    }
                    delay(500L * attemptNo)
                }
            }
        }
    }

    fun report() {
        attempt?.cancel()
        attempt = viewModelScope.launch {
            val ok = try {
                io { server.report() }
            } catch (e: ServerException) {
                false
            }
            hangUp()
            search(if (ok) "Reported. Looking for someone new..." else "The report did not go through. Looking for someone new...")
        }
    }

    fun stop(status: String = "Press Start to meet someone.") {
        attempt?.cancel()
        attempt = viewModelScope.launch {
            hangUp()
            _state.value = ChatUiState(status = status)
        }
    }

    private suspend fun hangUp() {
        val r = room
        room = null
        roomJobs.forEach { it.cancel() }
        roomJobs.clear()
        r?.disconnect()
        try {
            io { server.leave() }
        } catch (e: ServerException) {
            Log.w(TAG, "leave: ${e.message}")
        }
    }

    @OptIn(DelicateCoroutinesApi::class)
    override fun onCleared() {
        // viewModelScope is already cancelled here; leave the room and the queue on their own.
        val r = room
        room = null
        GlobalScope.launch {
            r?.disconnect()
            runCatching { withContext(Dispatchers.IO) { server.leave() } }
        }
    }
}
