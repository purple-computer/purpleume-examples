package com.example.cameramicpermissions

import com.purpleume.rtc.PurpleumeErrorCode

// The decisions of the gate screen, without Android: unit-tested in
// PermissionGateTest. MainActivity reads the system's answers and draws the
// screen from decide().

/** What the system says about one permission. */
enum class Answer {
    /** Allowed. */
    GRANTED,

    /** Never asked, or allowed once and then turned off in the settings: the dialog will show. */
    NOT_ASKED,

    /** Refused once (`shouldShowRequestPermissionRationale` is true): explain, then the dialog shows again. */
    REFUSED,

    /** Refused twice ("Don't allow" again): the dialog will not show, only the settings can allow it. */
    BLOCKED,
}

/**
 * Android has no "refused for good" status. After a request, a refusal with
 * no rationale to show means the system will not ask again; [refusedForGood]
 * is that, remembered by the app.
 */
fun answerOf(granted: Boolean, showRationale: Boolean, refusedForGood: Boolean): Answer = when {
    granted -> Answer.GRANTED
    showRationale -> Answer.REFUSED
    refusedForGood -> Answer.BLOCKED
    else -> Answer.NOT_ASKED
}

/** The five states of the gate screen. */
enum class Gate { ASK, READY, MICROPHONE_ONLY, ASK_AGAIN, OPEN_SETTINGS }

/**
 * One state for the screen, and the sources the token will allow.
 * [cameraBlocked]: only the settings can turn the camera on.
 * [noCamera]: the device has no camera at all, so it is never asked for.
 */
data class Decision(val gate: Gate, val sources: List<String>, val cameraBlocked: Boolean = false, val noCamera: Boolean = false)

const val CAMERA = "camera"
const val MICROPHONE = "microphone"

/** Turns the two answers into one state. Without the microphone there is no call. */
fun decide(camera: Answer, microphone: Answer, hasCamera: Boolean = true): Decision {
    if (!hasCamera) {
        return when (microphone) {
            Answer.GRANTED -> Decision(Gate.READY, listOf(MICROPHONE), noCamera = true)
            Answer.NOT_ASKED -> Decision(Gate.ASK, emptyList(), noCamera = true)
            Answer.REFUSED -> Decision(Gate.ASK_AGAIN, emptyList(), noCamera = true)
            Answer.BLOCKED -> Decision(Gate.OPEN_SETTINGS, emptyList(), noCamera = true)
        }
    }
    return when (microphone) {
        Answer.GRANTED ->
            if (camera == Answer.GRANTED) Decision(Gate.READY, listOf(CAMERA, MICROPHONE))
            else Decision(Gate.MICROPHONE_ONLY, listOf(MICROPHONE), cameraBlocked = camera == Answer.BLOCKED)
        Answer.NOT_ASKED -> Decision(Gate.ASK, emptyList())
        Answer.REFUSED -> Decision(Gate.ASK_AGAIN, emptyList())
        Answer.BLOCKED -> Decision(Gate.OPEN_SETTINGS, emptyList(), cameraBlocked = camera == Answer.BLOCKED)
    }
}

/** What to tell the person when publishCamera fails; null for other errors. */
fun cameraProblem(code: PurpleumeErrorCode): String? = when (code) {
    PurpleumeErrorCode.DEVICE_NOT_FOUND -> "No camera found on this device. You are in the call with the microphone."
    PurpleumeErrorCode.DEVICE_IN_USE -> "Another app is using the camera. Close it, then join again to send video."
    PurpleumeErrorCode.DEVICE_PERMISSION_DENIED -> "The camera permission was turned off. You are in the call with the microphone."
    else -> null
}
