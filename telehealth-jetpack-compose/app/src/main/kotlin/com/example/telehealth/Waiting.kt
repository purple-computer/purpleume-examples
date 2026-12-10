// The waiting room's rules and the words of the visit, kept apart from the
// composables so that the JVM unit tests run them.
package com.example.telehealth

import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.PurpleumeErrorCode

/** How often the waiting room and the clinician's list ask the server. */
const val POLL_EVERY_MS = 3_000L

/** After this long the waiting room stops asking and offers Keep waiting. */
const val GIVE_UP_AFTER_MS = 60 * 60 * 1000L

private val VISIT_ID = Regex("""\b[0-9a-f]{24}\b""")

/** The visit id in what the patient pasted: the id itself, or a message or a link that contains it. */
fun visitIdIn(text: String): String? = VISIT_ID.find(text.lowercase())?.value

/** Whether the waiting room should ask again, [waitedMs] after it started. */
fun keepPolling(waitedMs: Long): Boolean = waitedMs < GIVE_UP_AFTER_MS

/** "just now", "1 min", "12 min", "1 h 5 min": how long someone has waited. */
fun waitedFor(ms: Long): String {
    val minutes = ms / 60_000
    if (minutes < 1) return "just now"
    if (minutes < 60) return "$minutes min"
    val m = minutes % 60
    return if (m == 0L) "${minutes / 60} h" else "${minutes / 60} h $m min"
}

/** What the clinician's list says about a visit. */
fun visitLine(v: Visit, now: Long): String = when (v.status) {
    VisitStatus.OPEN -> "Nobody yet"
    VisitStatus.WAITING -> "Waiting ${waitedFor(now - (v.waitingSince ?: now))}"
    VisitStatus.ADMITTED -> "Admitted"
    VisitStatus.ENDED -> "Ended"
}

/** A failed connect or publish, in a sentence. */
fun describeError(code: PurpleumeErrorCode, message: String?): String = when (code) {
    PurpleumeErrorCode.DEVICE_PERMISSION_DENIED -> "Allow the camera and the microphone for this app in the system settings."
    PurpleumeErrorCode.DEVICE_NOT_FOUND -> "No camera on this device. The other person can still hear you."
    PurpleumeErrorCode.LIMIT_EXCEEDED -> "A limit of the plan stopped this."
    else -> "${code.value}: ${message ?: ""}".trimEnd(' ', ':')
}

/** Why the visit ended for you, in a sentence. */
fun describeLeft(reason: DisconnectReason, errorReason: String?): String {
    if (errorReason == "spending_limit") return "The visit ended: the account reached its monthly spending limit."
    return when (reason) {
        DisconnectReason.ROOM_CLOSED -> "The visit has ended."
        DisconnectReason.CLIENT_INITIATED -> "You left the visit."
        DisconnectReason.RECONNECT_FAILED -> "The connection was lost."
        DisconnectReason.REPLACED -> "You joined this visit from another device."
        else -> "Left the visit: ${reason.value}"
    }
}
