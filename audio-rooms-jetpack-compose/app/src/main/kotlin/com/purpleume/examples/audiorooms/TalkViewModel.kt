package com.purpleume.examples.audiorooms

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.MessagesState
import com.purpleume.rtc.Participant
import com.purpleume.rtc.PurpleumeErrorCode
import com.purpleume.rtc.PurpleumeException
import com.purpleume.rtc.Room
import com.purpleume.rtc.RoomEvent
import com.purpleume.rtc.RoomMessage
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val TAG = "AudioRooms"

/** Which talk, and as whom: the host's session with a topic, or a listener's session. */
data class TalkArgs(val talkId: String, val session: String, val topic: String? = null) {
    val isHost: Boolean get() = topic != null
}

/** Everything the talk screen draws. */
data class TalkUiState(
    val status: String = "Connecting...",
    val connected: Boolean = false,
    val role: Role = Role.LISTENER,
    val stage: List<Person> = emptyList(),
    val audience: List<Person> = emptyList(),
    /** The host's queue of raised hands, oldest first. */
    val hands: List<Hand> = emptyList(),
    /** An invitation of the host to the stage, waiting for "Join the stage". */
    val invite: String? = null,
    val handUp: Boolean = false,
    /** Messages are open: a hand can be raised. */
    val canMessage: Boolean = false,
    val micMuted: Boolean = false,
    val micMutedByServer: Boolean = false,
    val ended: Boolean = false,
)

/**
 * Owns the room for one talk. The connection lives here, not in a composable,
 * so a rotation does not drop it; it ends in [onCleared]. A change of role is
 * a new token: the view model leaves and joins again with it.
 */
class TalkViewModel(
    application: Application,
    private val api: TalksApi,
    private val args: TalkArgs,
) : AndroidViewModel(application) {

    private val _state = MutableStateFlow(TalkUiState())
    val state: StateFlow<TalkUiState> = _state.asStateFlow()

    private var room: Room? = null
    private var roomJobs: List<Job> = emptyList()

    init {
        connect(invite = null)
    }

    // purpleume:excerpt start
    /** Joins with a token for the role the server decides: with an invitation of the host, a speaker. */
    private fun connect(invite: String?) = viewModelScope.launch {
        leaveRoom()
        _state.update { it.copy(status = "Connecting...", connected = false, invite = null, handUp = false) }
        try {
            val first = api.token(args.talkId, args.session, invite, args.topic)
            val room = Room.connect(
                getApplication(), first.token,
                ConnectOptions(
                    // Raised hands and the server's word about the stage are room messages.
                    messages = true,
                    // On a reconnection the SDK asks for a fresh token the same way.
                    getToken = { api.token(args.talkId, args.session, invite, args.topic).token },
                ),
            )
            this@TalkViewModel.room = room
            roomJobs = listOf(
                launch { room.events.collect { onEvent(room, it) } },
                launch { room.messages.collect { onMessage(room, it) } },
                launch { room.messagesState.collect { onMessagesState(room, it) } },
            )
            val role = roleOf(room.localParticipant.metadata)
            // A listener's token allows no publishing. The microphone permission
            // was asked before "Start a talk" and "Join the stage".
            if (role != Role.LISTENER) room.localParticipant.publishMicrophone()
            Log.i(TAG, "joined ${room.name} as $role")
            CallNotification.start(getApplication(), args.topic ?: "Listening to a talk")
            _state.update { it.copy(status = "", connected = true, role = role) }
            refresh(room)
        } catch (e: Exception) {
            Log.w(TAG, "join failed: ${e.message}")
            leaveRoom()
            _state.update { it.copy(status = describe(e), connected = false) }
        }
    }
    // purpleume:excerpt end

    private fun onEvent(room: Room, event: RoomEvent) {
        when (event) {
            is RoomEvent.TrackSubscribed -> Log.i(TAG, "trackSubscribed ${event.participant.identity} ${event.publication.source.value}")
            is RoomEvent.ParticipantJoined, is RoomEvent.ParticipantLeft,
            is RoomEvent.TrackPublished, is RoomEvent.TrackUnpublished, is RoomEvent.TrackMuted -> refresh(room)
            is RoomEvent.Disconnected -> {
                // Our own disconnect when the role changes is not the end.
                if (this.room !== room) return
                this.room = null
                CallNotification.stop(getApplication())
                _state.update {
                    it.copy(
                        connected = false,
                        ended = true,
                        status = when (event.reason) {
                            DisconnectReason.KICKED -> "The host removed you from this talk."
                            DisconnectReason.ROOM_CLOSED -> "The talk has ended."
                            else -> "Left the talk: ${event.reason.value}"
                        },
                    )
                }
            }
            else -> Unit
        }
    }

    private suspend fun onMessage(room: Room, message: RoomMessage) {
        val from = message.from?.identity
        when (message.topic) {
            Topics.HAND -> if (args.isHost) {
                _state.update { it.copy(hands = it.hands.afterHandMessage(from, message.payload, message.sentAt)) }
                refresh(room)
            }
            // The host's messages opened again: send a raised hand once more.
            Topics.HAND_ASK -> if (from == HOST_IDENTITY && _state.value.handUp) sendHand(room, true)
            Topics.STAGE -> when (val stage = parseStage(from, message.payload)) {
                is StageMessage.Invite -> if (_state.value.role == Role.LISTENER) _state.update { it.copy(invite = stage.invite) }
                StageMessage.Audience -> if (_state.value.role == Role.SPEAKER) connect(invite = null)
                null -> Unit
            }
        }
    }

    private suspend fun onMessagesState(room: Room, value: MessagesState) {
        Log.i(TAG, "messages ${value.value}")
        _state.update { it.copy(canMessage = value == MessagesState.OPEN) }
        // Hands are not stored anywhere: when the host's messages open (also
        // after a reconnect), it asks the listeners to raise them again.
        if (value == MessagesState.OPEN && args.isHost) {
            runCatching { room.sendMessage("{}", topic = Topics.HAND_ASK) }
        }
    }

    /** Draws the stage and the audience again from the room's participants. */
    private fun refresh(room: Room) {
        val me = room.localParticipant
        val people = (listOf<Participant>(me) + room.remoteParticipants.values).map { p ->
            Person(
                identity = p.identity,
                name = if (p === me) "You" else p.name ?: p.identity,
                role = roleOf(p.metadata),
                isLocal = p === me,
                micMuted = p.getPublication(TrackSource.MICROPHONE)?.muted ?: true,
            )
        }
        val (stage, audience) = splitStage(people)
        val mic = me.getPublication(TrackSource.MICROPHONE)
        _state.update {
            it.copy(
                stage = stage,
                audience = audience,
                hands = it.hands.onlyAudience(audience.map(Person::identity).toSet()),
                micMuted = mic?.mutedByPublisher ?: false,
                micMutedByServer = mic?.mutedByServer ?: false,
            )
        }
    }

    fun toggleHand() = viewModelScope.launch {
        val room = room ?: return@launch
        val up = !_state.value.handUp
        if (sendHand(room, up)) _state.update { it.copy(handUp = up) }
    }

    private suspend fun sendHand(room: Room, up: Boolean): Boolean =
        try {
            val sent = room.sendMessage(handPayload(up), topic = Topics.HAND, to = listOf(HOST_IDENTITY))
            Log.i(TAG, "hand ${if (up) "raised" else "lowered"}, recipients=${sent.recipients}")
            true
        } catch (e: PurpleumeException) {
            // NOT_FOUND: the host is not in the room right now.
            _state.update { it.copy(status = if (e.code == PurpleumeErrorCode.NOT_FOUND) "The host is not here right now." else describe(e)) }
            false
        }

    /** "Join the stage", after the microphone permission was granted. */
    fun joinStage() {
        val invite = _state.value.invite ?: return
        connect(invite)
    }

    fun toggleMute() = viewModelScope.launch {
        val room = room ?: return@launch
        try {
            room.localParticipant.setMuted(TrackSource.MICROPHONE, !_state.value.micMuted)
            refresh(room)
        } catch (_: PurpleumeException) {
            // FORBIDDEN: the server holds the mute.
            _state.update { it.copy(status = "The host muted your microphone. Only the host can unmute it.") }
        }
    }

    /** The host's buttons: Invite, To audience, Mute, Unmute, Remove, Ban. */
    fun hostAction(action: String, identity: String, muted: Boolean? = null, ban: Boolean? = null) = viewModelScope.launch {
        try {
            api.act(args.talkId, args.session, action, identity, muted, ban)
            if (action == "invite") _state.update { s -> s.copy(hands = s.hands.filter { it.identity != identity }) }
        } catch (e: Exception) {
            _state.update { it.copy(status = describe(e)) }
        }
    }

    fun micPermissionDenied() = _state.update { it.copy(status = "Allow the microphone to speak. You stay in the audience.") }

    /** Leave: the screen went away for good (not a rotation). */
    fun leave() = viewModelScope.launch {
        CallNotification.stop(getApplication())
        leaveRoom()
    }

    private suspend fun leaveRoom() {
        val old = room ?: return
        room = null
        roomJobs.forEach(Job::cancel)
        withContext(NonCancellable) { old.disconnect() }
    }

    override fun onCleared() {
        val old = room
        room = null
        roomJobs.forEach(Job::cancel)
        CallNotification.stop(getApplication())
        // viewModelScope is cancelled by now; disconnect() never throws.
        if (old != null) kotlinx.coroutines.MainScope().launch { old.disconnect() }
    }
}

/** A line for the screen from a failure of the server or of the SDK. */
fun describe(e: Throwable): String = when (e) {
    is PurpleumeException -> "${e.code.value}: ${e.message}"
    else -> e.message ?: e.toString()
}
