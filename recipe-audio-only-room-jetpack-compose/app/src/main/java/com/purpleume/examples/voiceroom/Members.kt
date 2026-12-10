// The member list of the voice room, from the room's participants. Kept apart
// from Compose so it can be tested without a room.
package com.purpleume.examples.voiceroom

import com.purpleume.rtc.AudioRoute

enum class MemberState { SPEAKING, MUTED, NO_MICROPHONE }

data class Member(val identity: String, val name: String, val state: MemberState, val isYou: Boolean = false) {
    val label: String
        get() = when (state) {
            MemberState.SPEAKING -> "Microphone on"
            MemberState.MUTED -> "Muted"
            MemberState.NO_MICROPHONE -> "Listening"
        }
}

/** [micMuted] is `null` when the person has not published a microphone. */
fun stateOf(micMuted: Boolean?): MemberState = when (micMuted) {
    null -> MemberState.NO_MICROPHONE
    true -> MemberState.MUTED
    false -> MemberState.SPEAKING
}

/** You first, then everyone else by name. */
fun sortMembers(members: Iterable<Member>): List<Member> =
    members.sortedWith(compareBy<Member> { !it.isYou }.thenBy { it.name.lowercase() })

/** The line under the room's name. */
fun roomLine(count: Int, reconnecting: Boolean): String = when {
    reconnecting -> "Reconnecting..."
    count == 1 -> "Only you so far"
    else -> "$count people in the room"
}

/** The name of an audio route on the route buttons. */
fun routeLabel(route: AudioRoute): String = when (route) {
    AudioRoute.SPEAKER -> "Speaker"
    AudioRoute.EARPIECE -> "Earpiece"
    AudioRoute.WIRED_HEADSET -> "Headset"
    AudioRoute.BLUETOOTH -> "Bluetooth"
}

/** Routes in a fixed order for the buttons: Bluetooth and headsets first. */
fun orderedRoutes(available: Set<AudioRoute>): List<AudioRoute> =
    listOf(AudioRoute.BLUETOOTH, AudioRoute.WIRED_HEADSET, AudioRoute.SPEAKER, AudioRoute.EARPIECE).filter { it in available }

/** What the app says when the room has ended. */
fun endedText(reason: String, errorReason: String?): String = when (errorReason) {
    "spending_limit" -> "The room ended: the account reached its monthly spending limit."
    else -> "Left the room: $reason"
}
