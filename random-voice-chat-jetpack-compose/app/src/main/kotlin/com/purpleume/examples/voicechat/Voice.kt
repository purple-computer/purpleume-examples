package com.purpleume.examples.voicechat

import org.json.JSONObject

// What the app reads from the voice chat server, and what to do when the
// stranger goes. Plain Kotlin, no SDK and no Compose, so the JVM tests can
// check it without a device.

/** One answer of POST /api/match. */
data class MatchResult(
    /** `waiting`, `matched` or `banned`. */
    val status: String,
    val token: String? = null,
    /** Your own nickname in this call: the stranger sees it. */
    val nickname: String? = null,
    val colour: String? = null,
) {
    val matched: Boolean get() = status == "matched" && token != null
}

fun parseMatch(json: JSONObject): MatchResult = MatchResult(
    status = json.optString("status", "waiting"),
    token = json.optString("token").ifEmpty { null },
    nickname = json.optString("nickname").ifEmpty { null },
    colour = json.optString("colour").ifEmpty { null },
)

/** `#d9480f` as an ARGB colour (0xffd9480f). Grey for anything else. */
fun colourValue(hex: String?): Long {
    val m = Regex("^#([0-9a-fA-F]{6})$").find(hex ?: "") ?: return 0xff868e96
    return 0xff000000 or m.groupValues[1].toLong(16)
}

/** The stranger's colour, from the token's metadata the server wrote. */
fun colourOfMetadata(metadata: String?): String? {
    if (metadata.isNullOrEmpty()) return null
    return try {
        JSONObject(metadata).optString("colour").ifEmpty { null }
    } catch (_: Exception) {
        null
    }
}

/** What the app does when the stranger leaves the room. */
enum class AfterLeft { SEARCH_AGAIN, WAIT_FOR_RETURN }

/**
 * `timeout`: their network dropped, they may come back within seconds.
 * Anything else (`left`, `kicked`, ...): look for someone new.
 */
fun afterLeft(reason: String?): AfterLeft = if (reason == "timeout") AfterLeft.WAIT_FOR_RETURN else AfterLeft.SEARCH_AGAIN

/** How long the app waits for a stranger whose network dropped. */
const val RETURN_WINDOW_MS = 20_000L

/** How often the app asks to be paired while it waits. */
const val SEARCH_EVERY_MS = 1_000L
