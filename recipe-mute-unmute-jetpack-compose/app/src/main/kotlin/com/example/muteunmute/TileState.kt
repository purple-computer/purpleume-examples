package com.example.muteunmute

import com.purpleume.rtc.Participant
import com.purpleume.rtc.PurpleumeErrorCode
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackSource

// What a tile and a button show, from the publications' muted state. The
// functions on plain values are unit-tested in TileStateTest.

/** One tile of the grid. A data class: Compose redraws a tile only when one of these changes. */
data class Tile(
    val identity: String,
    val name: String,
    val isLocal: Boolean,
    /** The camera track to draw, or null to show the initials. */
    val video: Track?,
    val microphoneOff: Boolean,
)

/**
 * A participant's tile. No microphone publication counts as off; the camera
 * is drawn only while it is published, not muted, and has a track (a remote
 * one is subscribed).
 */
fun tileOf(p: Participant, isLocal: Boolean): Tile {
    val mic = p.getPublication(TrackSource.MICROPHONE)
    val cam = p.getPublication(TrackSource.CAMERA)
    val video = cam?.track?.takeIf { !cam.muted }
    return Tile(p.identity, p.name?.takeIf { it.isNotBlank() } ?: p.identity, isLocal, video, microphoneOff = mic == null || mic.muted)
}

/** Up to two initials for a tile without video. */
fun initials(name: String): String =
    name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2).joinToString("") { it.first().uppercase() }.ifEmpty { "?" }

/** What TalkBack reads for a tile. */
fun tileDescription(t: Tile): String =
    "${t.name}${if (t.isLocal) " (you)" else ""}, microphone ${if (t.microphoneOff) "off" else "on"}, camera ${if (t.video == null) "off" else "on"}"

/** The label of your own microphone or camera button. */
data class ButtonState(val label: String, val muted: Boolean, val byHost: Boolean)

/**
 * [mutedByPublisher]: you muted it. [mutedByServer]: the host did, through the
 * REST API; while it lasts only the server can lift it.
 */
fun buttonState(source: TrackSource, mutedByPublisher: Boolean, mutedByServer: Boolean): ButtonState {
    val what = if (source == TrackSource.CAMERA) "camera" else "microphone"
    return when {
        mutedByServer -> ButtonState("The host turned your $what off", muted = true, byHost = true)
        mutedByPublisher -> ButtonState(if (source == TrackSource.CAMERA) "Turn camera on" else "Unmute", muted = true, byHost = false)
        else -> ButtonState(if (source == TrackSource.CAMERA) "Turn camera off" else "Mute", muted = false, byHost = false)
    }
}

/** What to say when your own setMuted fails. */
fun muteProblem(code: PurpleumeErrorCode, source: TrackSource): String = when (code) {
    PurpleumeErrorCode.FORBIDDEN -> "The host muted your ${if (source == TrackSource.CAMERA) "camera" else "microphone"}. Only the host can allow it again."
    else -> "That did not work (${code.value})."
}
