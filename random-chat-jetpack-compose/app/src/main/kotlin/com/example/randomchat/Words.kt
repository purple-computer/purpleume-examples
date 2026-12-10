// What the app says when the other person leaves, when the call ends, over a
// video that moderation acts on, and which chat lines it sends. Plain
// functions, so the JVM unit tests run them without a room.
package com.example.randomchat

import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.TrackModerationState

/** The longest chat line the app sends. A message may be up to 4096 bytes. */
const val MAX_LINE = 500

/** The other person left the room. [reason] is the server's; null when the SDK found them gone itself. */
fun peerLeftMessage(reason: String?): String = when (reason) {
    "kicked", "banned" -> "The other person was removed. Looking for someone new..."
    "moderation" -> "The other person was removed by moderation. Looking for someone new..."
    else -> "The other person left. Looking for someone new..."
}

/** The room ended for you, or null when you left it yourself (Next, Stop). */
fun endedMessage(reason: DisconnectReason, errorReason: String?): String? {
    if (errorReason == "spending_limit") return "This app reached its monthly spending limit. Try again later."
    return when (reason) {
        DisconnectReason.CLIENT_INITIATED -> null
        DisconnectReason.KICKED -> "You were removed from the call."
        DisconnectReason.ROOM_CLOSED -> "The call ended."
        else -> "The call ended: ${reason.value}"
    }
}

/** Ending for good (Stop): removed from the call, or out of minutes. Otherwise the app looks for the next person. */
fun endsSearching(reason: DisconnectReason, errorReason: String?): Boolean =
    reason == DisconnectReason.KICKED || errorReason == "spending_limit"

/** Words over a video tile, or null. The SDK blurs or covers a flagged video by itself; this says why. */
fun moderationNotice(state: TrackModerationState?): String? = when (state) {
    TrackModerationState.FLAGGED -> "Hidden by moderation"
    TrackModerationState.PAUSED -> "Video is not being checked right now"
    TrackModerationState.UNAVAILABLE -> "Moderation is unavailable"
    else -> null
}

/** The line to send for what was typed, or null when there is nothing to send. */
fun chatLine(typed: String): String? = typed.trim().take(MAX_LINE).ifEmpty { null }
