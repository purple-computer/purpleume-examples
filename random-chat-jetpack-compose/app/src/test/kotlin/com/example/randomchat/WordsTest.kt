package com.example.randomchat

import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.TrackModerationState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WordsTest {
    @Test
    fun `why the other person left`() {
        assertTrue(peerLeftMessage("left").startsWith("The other person left."))
        assertTrue(peerLeftMessage(null).startsWith("The other person left."))
        assertTrue(peerLeftMessage("banned").startsWith("The other person was removed."))
        assertTrue(peerLeftMessage("moderation").contains("by moderation"))
    }

    @Test
    fun `leaving yourself says nothing, being removed or out of minutes stops the search`() {
        assertNull(endedMessage(DisconnectReason.CLIENT_INITIATED, null))
        assertEquals("You were removed from the call.", endedMessage(DisconnectReason.KICKED, "banned"))
        assertTrue(endsSearching(DisconnectReason.KICKED, "moderation"))
        assertTrue(endsSearching(DisconnectReason.FORBIDDEN, "spending_limit"))
        assertTrue(endedMessage(DisconnectReason.FORBIDDEN, "spending_limit")!!.contains("spending limit"))
        assertFalse(endsSearching(DisconnectReason.ROOM_CLOSED, null))
        assertFalse(endsSearching(DisconnectReason.RECONNECT_FAILED, null))
    }

    @Test
    fun `moderation notices`() {
        assertEquals("Hidden by moderation", moderationNotice(TrackModerationState.FLAGGED))
        assertEquals("Video is not being checked right now", moderationNotice(TrackModerationState.PAUSED))
        assertNull(moderationNotice(TrackModerationState.CLEAR))
        assertNull(moderationNotice(null))
    }

    @Test
    fun `chat lines are trimmed and capped`() {
        assertNull(chatLine("   "))
        assertEquals("hi", chatLine("  hi \n"))
        assertEquals(MAX_LINE, chatLine("x".repeat(MAX_LINE + 50))!!.length)
    }
}
