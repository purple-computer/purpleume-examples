package com.example.deviceswitch

import com.purpleume.rtc.AudioRoute
import com.purpleume.rtc.CameraFacing
import com.purpleume.rtc.PurpleumeErrorCode

// What the two controls show, without Android: unit-tested in DeviceChoicesTest.

/** One line of the audio menu. */
data class AudioChoice(val route: AudioRoute, val label: String, val selected: Boolean)

/** The menu order: closest to the ear first, the same on every phone. */
private val ORDER = listOf(AudioRoute.EARPIECE, AudioRoute.SPEAKER, AudioRoute.WIRED_HEADSET, AudioRoute.BLUETOOTH)

fun label(route: AudioRoute): String = when (route) {
    AudioRoute.EARPIECE -> "Phone (earpiece)"
    AudioRoute.SPEAKER -> "Speaker"
    AudioRoute.WIRED_HEADSET -> "Wired headset"
    AudioRoute.BLUETOOTH -> "Bluetooth"
}

/** The outputs that can be chosen now, in a fixed order, with the one in use marked. */
fun audioChoices(available: Set<AudioRoute>, current: AudioRoute): List<AudioChoice> =
    ORDER.filter { it in available }.map { AudioChoice(it, label(it), it == current) }

/** The camera button says where it goes, not where it is. */
fun cameraButton(facing: CameraFacing): String = when (facing) {
    CameraFacing.FRONT -> "Back camera"
    CameraFacing.BACK -> "Front camera"
}

/** What to tell the person when switchCamera fails. */
fun switchProblem(code: PurpleumeErrorCode): String = when (code) {
    PurpleumeErrorCode.DEVICE_NOT_FOUND -> "This device has one camera only."
    PurpleumeErrorCode.DEVICE_IN_USE -> "The other camera could not be opened. Another app may be using it."
    PurpleumeErrorCode.NOT_CONNECTED -> "The camera is not on yet."
    else -> "The camera could not switch (${code.value})."
}
