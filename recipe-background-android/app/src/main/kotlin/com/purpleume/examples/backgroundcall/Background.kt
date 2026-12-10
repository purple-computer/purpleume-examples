package com.purpleume.examples.backgroundcall

import android.Manifest

/** Where the call is. The call lives in [CallHolder], outside any activity. */
sealed interface Phase {
    data object Idle : Phase
    data object Joining : Phase
    data class InCall(val room: String, val others: Int) : Phase
    data class Ended(val reason: String?) : Phase
}

/** The service runs exactly while there is a call to keep. */
fun needsService(phase: Phase): Boolean = phase is Phase.InCall

/** The runtime permissions to ask for before joining, by Android version (`Build.VERSION.SDK_INT`). */
fun permissionsToAsk(sdkInt: Int): List<String> = buildList {
    add(Manifest.permission.CAMERA)
    add(Manifest.permission.RECORD_AUDIO)
    if (sdkInt >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
}

/**
 * The foreground-service types the SDK's RoomForegroundService will run with: on Android 11+
 * mediaPlayback, plus microphone and camera when their permission is granted (Android 14+
 * refuses a type without its permission, and refuses microphone and camera when the service
 * is started from the background). Below Android 11 there are no types.
 */
fun serviceTypes(sdkInt: Int, microphone: Boolean, camera: Boolean): List<String> = when {
    sdkInt < 30 -> emptyList()
    else -> buildList {
        add("mediaPlayback")
        if (microphone) add("microphone")
        if (camera) add("camera")
    }
}

/** What the user is told will keep going when they leave the app. */
fun backgroundNote(types: List<String>, sdkInt: Int): String = when {
    sdkInt < 30 -> "The call keeps going when you leave the app."
    "microphone" in types && "camera" in types -> "Your microphone and camera keep going when you leave the app."
    "microphone" in types -> "Your microphone keeps going when you leave the app. Allow the camera to keep it too."
    else -> "Allow the microphone, or the others hear silence while the app is in the background."
}

/** The text of the ongoing-call notification. */
fun notificationText(phase: Phase.InCall): String = when (phase.others) {
    0 -> "Waiting in ${phase.room}"
    1 -> "In ${phase.room} with 1 person"
    else -> "In ${phase.room} with ${phase.others} people"
}
