package com.example.screenshare

import com.purpleume.rtc.PurpleumeErrorCode

// The share button's states, without Android: unit-tested in ShareStateTest.

enum class Share {
    /** Not sharing: the button says "Share screen". */
    IDLE,

    /** The system consent dialog is open. */
    ASKING,

    /** Consent given; publishScreen is starting the capture and the foreground service. */
    STARTING,

    /** The screen track is published: the button says "Stop sharing". */
    SHARING,
}

sealed interface ShareEvent {
    data object Ask : ShareEvent
    data class Consent(val granted: Boolean) : ShareEvent
    data object Published : ShareEvent

    /** Unpublished: by the stop button, from the system's cast chip or notification, or by a failure. */
    data object Ended : ShareEvent
}

/** The next state. Events that do not fit the current state change nothing. */
fun next(state: Share, event: ShareEvent): Share = when (event) {
    ShareEvent.Ask -> if (state == Share.IDLE) Share.ASKING else state
    is ShareEvent.Consent -> if (state != Share.ASKING) state else if (event.granted) Share.STARTING else Share.IDLE
    ShareEvent.Published -> if (state == Share.STARTING) Share.SHARING else state
    ShareEvent.Ended -> Share.IDLE
}

fun buttonLabel(state: Share): String = when (state) {
    Share.IDLE -> "Share screen"
    Share.ASKING, Share.STARTING -> "Starting..."
    Share.SHARING -> "Stop sharing"
}

/** What to tell the person when publishScreen fails. */
fun shareProblem(code: PurpleumeErrorCode): String = when (code) {
    PurpleumeErrorCode.DEVICE_PERMISSION_DENIED -> "Android did not allow the screen capture. Tap Share screen and choose to share."
    PurpleumeErrorCode.FORBIDDEN -> "This token does not allow sharing the screen."
    PurpleumeErrorCode.LIMIT_EXCEEDED -> "The room has as many tracks as it allows."
    else -> "The screen could not be shared (${code.value})."
}
