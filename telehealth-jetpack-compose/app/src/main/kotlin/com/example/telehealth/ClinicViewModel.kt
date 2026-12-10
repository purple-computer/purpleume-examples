// The clinic's state for both sides: the patient's check-in and waiting room,
// the clinician's list of visits, and the visit itself. It lives in a
// ViewModel, so a rotation keeps the waiting room and the call going.
package com.example.telehealth

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.purpleume.rtc.ConnectOptions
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

private const val TAG = "Telehealth"

enum class Role { NONE, PATIENT, CLINICIAN }

/** The visit on screen, the same for both sides. */
data class VisitUi(
    val title: String,
    /** Set for the clinician: the visit End visit closes. */
    val clinicianVisitId: String? = null,
    val connected: Boolean = false,
    val status: String = "Connecting...",
    val reconnecting: Boolean = false,
    val otherName: String? = null,
    val otherVideo: Track? = null,
    val myVideo: Track? = null,
    val micMuted: Boolean = false,
    val cameraMuted: Boolean = false,
)

data class ClinicUiState(
    val role: Role = Role.NONE,
    val status: String = "",
    // Patient
    val patientWaiting: Boolean = false,
    val gaveUp: Boolean = false,
    // Clinician
    val clinicianSignedIn: Boolean = false,
    val visits: List<Visit> = emptyList(),
    val now: Long = 0,
    // Both
    val visit: VisitUi? = null,
)

class ClinicViewModel(app: Application) : AndroidViewModel(app) {
    private val api = ClinicApi(BuildConfig.SERVER_URL)
    private val _state = MutableStateFlow(ClinicUiState())
    val state: StateFlow<ClinicUiState> = _state.asStateFlow()

    private var patient: PatientSession? = null
    private var clinician: String? = null
    private var poller: Job? = null
    private var room: Room? = null
    private var events: Job? = null

    private suspend fun <T> io(block: () -> T): T = withContext(Dispatchers.IO) { block() }

    private fun say(text: String) = _state.update { it.copy(status = text) }

    fun choose(role: Role) = _state.update { it.copy(role = role, status = "") }

    // --- Patient -----------------------------------------------------------

    fun checkIn(typedVisit: String, name: String) {
        val id = visitIdIn(typedVisit) ?: return say("Paste the visit id your clinician sent you.")
        viewModelScope.launch {
            try {
                patient = io { api.checkIn(id, name, patient) }
                say("In the waiting room. The clinician will let you in.")
                startWaiting()
            } catch (e: ApiException) {
                say(e.message ?: "")
            }
        }
    }

    fun startWaiting() {
        val me = patient ?: return
        poller?.cancel()
        _state.update { it.copy(patientWaiting = true, gaveUp = false) }
        val since = System.currentTimeMillis()
        poller = viewModelScope.launch {
            while (keepPolling(System.currentTimeMillis() - since)) {
                // purpleume:excerpt start
                // The waiting room is the app's own state on the clinic
                // server. The patient joins the room only after the clinician
                // pressed Admit: until then the token route answers 403 and
                // the patient is not in the room, so waiting costs nothing.
                val status = try {
                    io { api.status(me) }
                } catch (e: ApiException) {
                    say(e.message ?: "")
                    null
                }
                if (status == VisitStatus.ENDED) {
                    _state.update { it.copy(patientWaiting = false, status = "This visit has ended.") }
                    return@launch
                }
                if (status == VisitStatus.ADMITTED) {
                    _state.update { it.copy(patientWaiting = false, status = "") }
                    // The same check again when the SDK reconnects.
                    return@launch join(VisitUi(title = "Your visit")) { io { api.patientToken(me) } }
                }
                // purpleume:excerpt end
                delay(POLL_EVERY_MS)
            }
            _state.update { it.copy(patientWaiting = false, gaveUp = true) }
        }
    }

    // --- Clinician ---------------------------------------------------------

    fun signIn(passcode: String) {
        viewModelScope.launch {
            try {
                clinician = io { api.signIn(passcode) }
                _state.update { it.copy(clinicianSignedIn = true, status = "") }
                pollVisits()
            } catch (e: ApiException) {
                say(e.message ?: "")
            }
        }
    }

    private fun pollVisits() {
        val session = clinician ?: return
        poller?.cancel()
        poller = viewModelScope.launch {
            while (true) {
                try {
                    val visits = io { api.visits(session) }
                    _state.update { it.copy(visits = visits, now = System.currentTimeMillis()) }
                } catch (e: ApiException) {
                    say(e.message ?: "")
                }
                delay(POLL_EVERY_MS)
            }
        }
    }

    /** A new visit; the screen copies its id for the clinician to send. */
    fun newVisit(onCreated: (String) -> Unit) = clinicianAction { session ->
        val v = io { api.newVisit(session) }
        onCreated(v.id)
        say("New visit ${v.id}, copied. Send it to the patient.")
    }

    fun admit(v: Visit) = clinicianAction { session -> io { api.admit(session, v.id) } }

    fun joinAsClinician(v: Visit) {
        val session = clinician ?: return
        poller?.cancel()
        viewModelScope.launch {
            join(VisitUi(title = v.name ?: "Visit", clinicianVisitId = v.id)) { io { api.clinicianToken(session, v.id) } }
        }
    }

    /** End visit: the server closes the room, which disconnects both sides. */
    fun endVisit() {
        val id = _state.value.visit?.clinicianVisitId ?: return
        clinicianAction { session -> io { api.end(session, id) } }
    }

    private fun clinicianAction(block: suspend (String) -> Unit) {
        val session = clinician ?: return
        viewModelScope.launch {
            try {
                block(session)
                if (_state.value.visit == null) _state.update { it.copy(visits = io { api.visits(session) }) }
            } catch (e: ApiException) {
                say(e.message ?: "")
            }
        }
    }

    // --- The visit ---------------------------------------------------------

    private suspend fun join(ui: VisitUi, getToken: suspend () -> String) {
        _state.update { it.copy(visit = ui) }
        val r = try {
            Room.connect(getApplication(), getToken(), ConnectOptions(getToken = getToken))
        } catch (e: ApiException) {
            return updateVisit { it.copy(status = e.message ?: "") }
        } catch (e: PurpleumeException) {
            return updateVisit { it.copy(status = describeError(e.code, e.message)) }
        }
        room = r
        events = viewModelScope.launch { r.events.collect { onEvent(r, it) } }
        updateVisit { it.copy(connected = true, status = "") }
        refresh()
        // Each on its own: without a camera the visit goes on with the microphone.
        for (publish in listOf<suspend () -> Unit>({ r.localParticipant.publishCamera() }, { r.localParticipant.publishMicrophone() })) {
            try {
                publish()
            } catch (e: PurpleumeException) {
                updateVisit { it.copy(status = describeError(e.code, e.message)) }
            }
            refresh()
        }
    }

    private fun updateVisit(f: (VisitUi) -> VisitUi) = _state.update { s -> s.copy(visit = s.visit?.let(f)) }

    private fun onEvent(r: Room, event: RoomEvent) {
        if (r !== room) return
        when (event) {
            is RoomEvent.TrackSubscribed ->
                Log.i(TAG, "subscribed to ${event.track.kind.value} of ${event.participant.identity}")
            is RoomEvent.Reconnecting -> updateVisit { it.copy(reconnecting = true) }
            is RoomEvent.Reconnected -> updateVisit { it.copy(reconnecting = false) }
            is RoomEvent.Disconnected -> {
                events?.cancel()
                room = null
                updateVisit {
                    it.copy(connected = false, reconnecting = false, otherVideo = null, myVideo = null, status = describeLeft(event.reason, event.error?.reason))
                }
                return
            }
            else -> Unit // new events may appear in later SDK versions
        }
        refresh()
    }

    private fun refresh() {
        val r = room ?: return
        val other = r.remoteParticipants.values.firstOrNull()
        val otherCam = other?.getPublication(TrackSource.CAMERA)
        val cam = r.localParticipant.getPublication(TrackSource.CAMERA)
        val mic = r.localParticipant.getPublication(TrackSource.MICROPHONE)
        updateVisit {
            it.copy(
                otherName = other?.let { p -> p.name ?: p.identity },
                otherVideo = otherCam?.track?.takeIf { !otherCam.muted },
                myVideo = cam?.track?.takeIf { !cam.muted },
                micMuted = mic?.muted ?: true,
                cameraMuted = cam?.muted ?: true,
            )
        }
    }

    fun toggle(source: TrackSource) {
        val r = room ?: return
        val pub = r.localParticipant.getPublication(source) ?: return
        viewModelScope.launch {
            try {
                r.localParticipant.setMuted(source, !pub.mutedByPublisher)
            } catch (e: PurpleumeException) {
                updateVisit {
                    it.copy(
                        status = if (e.code == PurpleumeErrorCode.FORBIDDEN) "The server muted your ${source.value}. Only the server can unmute it." else describeError(e.code, e.message),
                    )
                }
            }
            refresh()
        }
    }

    /** Leaves the visit screen (and the room, if still in it). */
    fun leaveVisit() {
        val r = room
        room = null
        events?.cancel()
        _state.update { it.copy(visit = null) }
        if (r != null) viewModelScope.launch { r.disconnect() }
        if (clinician != null) pollVisits()
        else _state.update { it.copy(status = "You left the visit.") }
    }

    @OptIn(DelicateCoroutinesApi::class)
    override fun onCleared() {
        // viewModelScope is already cancelled here; disconnect() is quick and never throws.
        room?.let { r -> GlobalScope.launch { r.disconnect() } }
        room = null
    }
}
