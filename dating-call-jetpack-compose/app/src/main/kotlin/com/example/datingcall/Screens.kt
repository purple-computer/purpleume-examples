// Which screen the phone shows for a call, what it says when a call ends,
// and the words over a video that moderation acts on. Plain functions, so the
// JVM unit tests run them without a room.
package com.example.datingcall

import com.purpleume.rtc.TrackModerationState

enum class Screen { MATCHES, INCOMING, OUTGOING, IN_CALL }

/** The screen for the latest call. An ended call goes back to the matches, with [endedMessage] on top. */
fun screenFor(call: CallView?): Screen = when {
    call == null || call.state == "ended" -> Screen.MATCHES
    call.state == "active" -> Screen.IN_CALL
    call.incoming -> Screen.INCOMING
    else -> Screen.OUTGOING
}

/** Why a call ended, from your side. Null when there is nothing to say (you ended it yourself). */
fun endedMessage(call: CallView): String? {
    val name = call.peer.name
    if (call.endedByMe && call.reason != "reported") return null
    return when (call.reason) {
        "canceled" -> if (call.incoming) "Missed call from $name." else null
        "declined" -> if (call.incoming) null else "$name declined the call."
        "missed" -> if (call.incoming) "Missed call from $name." else "$name did not answer."
        "hung_up" -> "$name hung up."
        "lost" -> "The call with $name was lost."
        "reported" -> if (call.endedByMe) "You reported $name. They cannot call you again." else "The call ended."
        "moderation" -> "The call ended: moderation flagged a video."
        else -> "The call ended."
    }
}

/** A call that was going on before and is over now: say why, once. */
fun justEnded(before: CallView?, now: CallView?): Boolean =
    now != null && now.state == "ended" && before != null && before.id == now.id && before.state != "ended"

/** What the server said when a call could not start. */
fun callError(serverError: String, name: String): String = when (serverError) {
    "busy" -> "$name is in another call, or you are."
    "blocked" -> "You cannot call $name."
    else -> serverError
}

/** Words over a video, or null. The SDK blurs or covers a flagged video by itself, your own preview included. */
fun moderationNotice(state: TrackModerationState?): String? = when (state) {
    TrackModerationState.FLAGGED -> "Video hidden by moderation"
    TrackModerationState.PAUSED -> "Video is not being checked right now"
    else -> null
}
