package com.purpleume.examples.participantlist

import com.purpleume.rtc.ConnectionQuality

/** The state of a microphone or a camera, as the list shows it. */
enum class Media { OFF, MUTED, ON }

/** No publication is OFF; a muted one is MUTED (still published, so the others see "muted"). */
fun mediaOf(published: Boolean, muted: Boolean): Media = when {
    !published -> Media.OFF
    muted -> Media.MUTED
    else -> Media.ON
}

/** One row of the list. A data class, so Compose skips the rows whose value did not change. */
data class Member(
    val identity: String,
    val name: String,
    val isLocal: Boolean,
    val microphone: Media,
    val camera: Media,
    val quality: ConnectionQuality,
)

/**
 * The new list from the room's current members: you first, then everyone in the order they
 * came. People already in [previous] keep their place; newcomers go at the end in the order
 * given. The room's own map has no order, so the list keeps it.
 */
fun orderRoster(previous: List<Member>, current: List<Member>): List<Member> {
    val byId = current.associateBy { it.identity }
    val kept = previous.mapNotNull { byId[it.identity] }
    val keptIds = kept.mapTo(HashSet()) { it.identity }
    val added = current.filter { it.identity !in keptIds }
    return (kept + added).sortedByDescending { it.isLocal } // stable: the order above stays
}

/** Who was in [previous] and is not in [current]: people who left while the SDK reconnected. */
fun droppedFrom(previous: List<Member>, current: List<Member>): List<Member> {
    val ids = current.mapTo(HashSet()) { it.identity }
    return previous.filter { !it.isLocal && it.identity !in ids }
}

/** The line under the list when someone leaves, from `ParticipantLeft.reason`. */
fun leftLine(name: String, reason: String?): String = when (reason) {
    "left" -> "$name left"
    "kicked" -> "$name was removed from the call"
    "banned" -> "$name was removed and banned from the room"
    "moderation" -> "$name was removed by moderation"
    "timeout" -> "$name lost their connection"
    "replaced" -> "$name joined again from another device"
    "room_closed" -> "The room was closed"
    null -> "$name left while you were reconnecting"
    else -> "$name left ($reason)" // reasons a newer server may add
}
