package com.purpleume.examples.audiorooms

import org.json.JSONObject

// Who is on the stage and what the room messages mean, kept apart from the
// SDK and the screens so that it can be tested on the JVM.

enum class Role { HOST, SPEAKER, LISTENER }

/** The host's identity in every talk (the server gives it). */
const val HOST_IDENTITY = "host"

/** Topics of the room messages of this app. */
object Topics {
    /** A listener to the host: `{"raised":true|false}`. */
    const val HAND = "hand"

    /** The host to everyone, when its messages open: listeners with a hand up send it again. */
    const val HAND_ASK = "hand.ask"

    /** The server to one participant: `{"invite":"..."}` or `{"audience":true}`. */
    const val STAGE = "stage"
}

/** The role a participant joined with, from the metadata of their token. */
fun roleOf(metadata: String?): Role = when (field(metadata, "role")) {
    "host" -> Role.HOST
    "speaker" -> Role.SPEAKER
    else -> Role.LISTENER
}

/** The topic of the talk, in the host's metadata. */
fun topicOf(metadata: String?): String = field(metadata, "topic") ?: ""

private fun field(json: String?, name: String): String? =
    try {
        JSONObject(json ?: "{}").optString(name, "").ifEmpty { null }
    } catch (_: Exception) {
        null
    }

/** One person in the talk, as the screen shows them. */
data class Person(
    val identity: String,
    val name: String,
    val role: Role,
    val isLocal: Boolean,
    val micMuted: Boolean,
)

/** The stage (the host first, then in the order given) and the audience. */
fun splitStage(people: List<Person>): Pair<List<Person>, List<Person>> {
    val stage = people.filter { it.role != Role.LISTENER }.sortedBy { if (it.role == Role.HOST) 0 else 1 }
    return stage to people.filter { it.role == Role.LISTENER }
}

/** A raised hand the host sees, with when the server accepted the message. */
data class Hand(val identity: String, val at: Long)

/**
 * The host's queue of raised hands after a `hand` message: added once at the
 * time of the first raise, removed when lowered. Only messages with a sender
 * count; the payload is somebody else's text, so anything but
 * `{"raised":true}` lowers the hand.
 */
fun List<Hand>.afterHandMessage(from: String?, payload: String, sentAt: Long): List<Hand> {
    if (from == null) return this
    val raised = try {
        JSONObject(payload).optBoolean("raised", false)
    } catch (_: Exception) {
        false
    }
    if (!raised) return filter { it.identity != from }
    return if (any { it.identity == from }) this else this + Hand(from, sentAt)
}

/** The hands of people still in the audience: someone who left or went on the stage takes their hand along. */
fun List<Hand>.onlyAudience(audience: Set<String>): List<Hand> = filter { it.identity in audience }

fun handPayload(raised: Boolean): String = JSONObject().put("raised", raised).toString()

/** What the server said about the stage. */
sealed interface StageMessage {
    data class Invite(val invite: String) : StageMessage
    data object Audience : StageMessage
}

/**
 * A `stage` message. Only the server sends them: a message with a sender
 * (another participant) is ignored, whatever it says.
 */
fun parseStage(from: String?, payload: String): StageMessage? {
    if (from != null) return null
    return try {
        val json = JSONObject(payload)
        val invite = json.optString("invite", "")
        when {
            invite.isNotEmpty() -> StageMessage.Invite(invite)
            json.optBoolean("audience", false) -> StageMessage.Audience
            else -> null
        }
    } catch (_: Exception) {
        null
    }
}
