package com.example.datingcall

import com.purpleume.rtc.TrackModerationState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreensTest {
    private val sam = User("sam", "Sam")
    private fun call(state: String, incoming: Boolean = false, reason: String? = null, endedByMe: Boolean = false) =
        CallView("call-1", state, reason, incoming, sam, endedByMe)

    @Test
    fun `the screen follows the call`() {
        assertEquals(Screen.MATCHES, screenFor(null))
        assertEquals(Screen.OUTGOING, screenFor(call("ringing")))
        assertEquals(Screen.INCOMING, screenFor(call("ringing", incoming = true)))
        assertEquals(Screen.IN_CALL, screenFor(call("active")))
        assertEquals(Screen.MATCHES, screenFor(call("ended", reason = "hung_up")))
    }

    @Test
    fun `why it ended, from each side`() {
        assertEquals("Sam declined the call.", endedMessage(call("ended", reason = "declined")))
        assertNull(endedMessage(call("ended", incoming = true, reason = "declined", endedByMe = true)))
        assertEquals("Missed call from Sam.", endedMessage(call("ended", incoming = true, reason = "missed")))
        assertEquals("Sam did not answer.", endedMessage(call("ended", reason = "missed")))
        assertEquals("Sam hung up.", endedMessage(call("ended", reason = "hung_up")))
        assertNull(endedMessage(call("ended", reason = "hung_up", endedByMe = true)))
        assertEquals("You reported Sam. They cannot call you again.", endedMessage(call("ended", reason = "reported", endedByMe = true)))
        assertEquals("The call ended: moderation flagged a video.", endedMessage(call("ended", reason = "moderation")))
    }

    @Test
    fun `an ended call is announced once`() {
        assertTrue(justEnded(call("active"), call("ended", reason = "hung_up")))
        assertFalse(justEnded(call("ended", reason = "hung_up"), call("ended", reason = "hung_up")))
        assertFalse(justEnded(null, call("ended", reason = "hung_up")))
        assertFalse(justEnded(call("active"), call("active")))
    }

    @Test
    fun `call errors and moderation notices`() {
        assertEquals("You cannot call Sam.", callError("blocked", "Sam"))
        assertEquals("you can only call your matches", callError("you can only call your matches", "Sam"))
        assertEquals("Video hidden by moderation", moderationNotice(TrackModerationState.FLAGGED))
        assertNull(moderationNotice(TrackModerationState.OFF))
    }
}
