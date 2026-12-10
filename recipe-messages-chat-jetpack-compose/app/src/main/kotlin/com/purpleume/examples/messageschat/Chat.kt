package com.purpleume.examples.messageschat

import com.purpleume.rtc.MessagesState
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Every line of this chat goes on one topic, so other kinds of messages can share the room. */
const val CHAT_TOPIC = "chat"

/** Lines kept on screen. The room keeps no history, so neither does the app. */
const val MAX_LINES = 200

/** A message is 1 to 4096 bytes of UTF-8. */
const val MAX_BYTES = 4096

enum class LineStatus { RECEIVED, SENDING, SENT, FAILED }

/** One line of the chat. Immutable, so Compose redraws only the lines that changed. */
data class ChatLine(
    val id: Long,
    val from: String,
    val text: String,
    val at: Long,
    val mine: Boolean,
    val status: LineStatus,
)

/** Why a draft cannot be sent, or null when it can. */
fun draftError(text: String): String? = when {
    text.isBlank() -> "Type a message"
    text.toByteArray(Charsets.UTF_8).size > MAX_BYTES -> "At most $MAX_BYTES bytes"
    else -> null
}

/** Adds a line at the end and keeps the newest [max]. */
fun appendLine(lines: List<ChatLine>, line: ChatLine, max: Int = MAX_LINES): List<ChatLine> = (lines + line).takeLast(max)

/** The same list with one line's status changed. */
fun markLine(lines: List<ChatLine>, id: Long, status: LineStatus): List<ChatLine> =
    lines.map { if (it.id == id) it.copy(status = status) else it }

/**
 * Whether the composer is enabled. `sendMessage` throws NOT_CONNECTED unless the message
 * connection is OPEN, and the token must carry the message grant.
 */
fun canSend(state: MessagesState, allowed: Boolean): Boolean = allowed && state == MessagesState.OPEN

/** The composer's placeholder for each state of the message connection. */
fun composerHint(state: MessagesState, allowed: Boolean): String = when {
    !allowed && state == MessagesState.OPEN -> "Your token does not allow sending messages"
    state == MessagesState.OPEN -> "Message everyone in the call"
    state == MessagesState.CONNECTING -> "Connecting the chat..."
    state == MessagesState.UNAVAILABLE -> "Chat is not offered in this room"
    else -> "Chat is off"
}

/** "14:05" in the given time zone. */
fun timeOf(at: Long, zone: TimeZone = TimeZone.getDefault()): String =
    SimpleDateFormat("HH:mm", Locale.ROOT).apply { timeZone = zone }.format(Date(at))
