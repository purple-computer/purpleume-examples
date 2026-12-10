package com.purpleume.examples.messageschat

import com.purpleume.rtc.MessagesState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.TimeZone

class ChatTest {
    private fun line(id: Long, status: LineStatus = LineStatus.RECEIVED) = ChatLine(id, "Bob", "hi $id", 0, mine = false, status)

    @Test
    fun `drafts - empty and too long are refused, 4096 bytes is fine`() {
        assertEquals("Type a message", draftError("   "))
        assertNull(draftError("hello"))
        assertNull(draftError("a".repeat(MAX_BYTES)))
        assertEquals("At most 4096 bytes", draftError("a".repeat(MAX_BYTES + 1)))
        // Bytes, not characters: 1366 Japanese characters are 4098 bytes.
        assertEquals("At most 4096 bytes", draftError("あ".repeat(1366)))
    }

    @Test
    fun `the newest lines are kept`() {
        var lines = emptyList<ChatLine>()
        for (i in 1L..5L) lines = appendLine(lines, line(i), max = 3)
        assertEquals(listOf(3L, 4L, 5L), lines.map { it.id })
    }

    @Test
    fun `a sending line becomes sent or failed, the others stay the same objects`() {
        val lines = listOf(line(1), line(2, LineStatus.SENDING))
        val marked = markLine(lines, 2, LineStatus.SENT)
        assertEquals(LineStatus.SENT, marked[1].status)
        assertTrue(marked[0] === lines[0])
        assertEquals(LineStatus.FAILED, markLine(lines, 2, LineStatus.FAILED)[1].status)
    }

    @Test
    fun `send only while the message connection is open and allowed`() {
        assertTrue(canSend(MessagesState.OPEN, allowed = true))
        assertFalse(canSend(MessagesState.OPEN, allowed = false))
        assertFalse(canSend(MessagesState.CONNECTING, allowed = true))
        assertFalse(canSend(MessagesState.UNAVAILABLE, allowed = true))
        assertFalse(canSend(MessagesState.OFF, allowed = true))
    }

    @Test
    fun `composer hints`() {
        assertEquals("Message everyone in the call", composerHint(MessagesState.OPEN, true))
        assertEquals("Connecting the chat...", composerHint(MessagesState.CONNECTING, true))
        assertEquals("Chat is not offered in this room", composerHint(MessagesState.UNAVAILABLE, false))
        assertEquals("Your token does not allow sending messages", composerHint(MessagesState.OPEN, false))
    }

    @Test
    fun `time of a line`() {
        assertEquals("09:05", timeOf(9 * 3_600_000L + 5 * 60_000L, TimeZone.getTimeZone("UTC")))
    }
}
