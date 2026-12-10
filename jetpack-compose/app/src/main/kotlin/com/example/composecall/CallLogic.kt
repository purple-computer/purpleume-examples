// The parts of the call screen that do not need a room: which room names the
// server accepts, the order of the tiles, the grid, and what to say when the
// call ends. Plain functions, so the JVM unit tests run them.
package com.example.composecall

import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.PurpleumeErrorCode

/** The same rule as the server (server/lib/app.ts): letters, digits, - and _, up to 64. */
private val ROOM_NAME = Regex("^[A-Za-z0-9_-]{1,64}$")

fun isValidRoomName(name: String): Boolean = ROOM_NAME.matches(name)

/**
 * The order of the remote tiles: whoever was there first stays first, so a
 * tile does not jump when someone else joins. Newcomers go last.
 */
fun arrivalOrder(previous: List<String>, present: Collection<String>): List<String> {
    val here = present.toSet()
    val kept = previous.filter { it in here }
    return kept + present.filter { it !in kept }.sorted()
}

/** One column for two people (each half of the screen), two for more. */
fun gridColumns(tiles: Int): Int = if (tiles <= 2) 1 else 2

/** What to say when the room ends for you, or null when you left yourself. */
fun endedMessage(reason: DisconnectReason, errorReason: String?): String? {
    if (errorReason == "spending_limit") return "The account reached its monthly spending limit."
    return when (reason) {
        DisconnectReason.CLIENT_INITIATED -> null
        DisconnectReason.KICKED -> "You were removed from the call."
        DisconnectReason.ROOM_CLOSED -> "The call was closed."
        else -> "The call ended: ${reason.value}"
    }
}

/** Words for a failed connect or publish. */
fun failureMessage(code: PurpleumeErrorCode, message: String?): String = when (code) {
    PurpleumeErrorCode.DEVICE_PERMISSION_DENIED -> "Allow the camera and the microphone for the app in the system settings."
    PurpleumeErrorCode.UNAUTHORIZED -> "unauthorized: check the API key secret of the token server."
    else -> "${code.value}: ${message ?: ""}".trimEnd(' ', ':')
}

