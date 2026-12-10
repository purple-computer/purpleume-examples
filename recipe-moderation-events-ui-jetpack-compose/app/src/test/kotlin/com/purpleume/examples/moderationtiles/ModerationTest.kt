package com.purpleume.examples.moderationtiles

import com.purpleume.rtc.ModerationAction
import com.purpleume.rtc.ModerationCategory
import com.purpleume.rtc.ModerationFailMode
import com.purpleume.rtc.ModerationState
import com.purpleume.rtc.TrackModerationState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ModerationTest {
    private val open = ModerationFailMode.OPEN
    private val closed = ModerationFailMode.CLOSED

    @Test
    fun `blur adds a caption, the SDK does the blur`() {
        val o = overlayFor(TrackModerationState.FLAGGED, Flag(ModerationCategory.VIOLENCE, ModerationAction.BLUR), open, "Bob")
        assertEquals(Overlay.Caption("Blurred: violence"), o)
    }

    @Test
    fun `block and disconnect show a card over the black video`() {
        for (action in listOf(ModerationAction.BLOCK, ModerationAction.DISCONNECT)) {
            val o = overlayFor(TrackModerationState.FLAGGED, Flag(ModerationCategory.SEXUAL, action), open, "Bob")
            assertEquals(Overlay.Card("Hidden by moderation", "Bob: sexual content"), o)
        }
    }

    @Test
    fun `notify keeps the video with a badge`() {
        val o = overlayFor(TrackModerationState.FLAGGED, Flag(ModerationCategory.DANGEROUS, ModerationAction.NOTIFY), open, "Bob")
        assertEquals(Overlay.Badge("Flagged: dangerous content"), o)
    }

    @Test
    fun `flagged before you joined has no verdict, still a card`() {
        assertEquals(Overlay.Card("Hidden by moderation", "Bob"), overlayFor(TrackModerationState.FLAGGED, null, open, "Bob"))
    }

    @Test
    fun `not analysed depends on the fail mode`() {
        assertTrue(overlayFor(TrackModerationState.UNAVAILABLE, null, closed, "Bob") is Overlay.Card)
        assertEquals(Overlay.Badge("Not checked by moderation right now"), overlayFor(TrackModerationState.UNAVAILABLE, null, open, "Bob"))
    }

    @Test
    fun `paused, clear and off`() {
        assertEquals(Overlay.Badge("Not checked by moderation (paused)"), overlayFor(TrackModerationState.PAUSED, null, closed, "Bob"))
        assertEquals(Overlay.Badge("Checked"), overlayFor(TrackModerationState.CLEAR, null, open, "Bob"))
        assertEquals(Overlay.None, overlayFor(TrackModerationState.OFF, null, open, "Bob"))
    }

    @Test
    fun `flags follow the events`() {
        val flag = Flag(ModerationCategory.VIOLENCE, ModerationAction.BLUR)
        var flags = applyModeration(emptyMap(), "TR_1", ModerationState.FLAGGED, flag)
        assertEquals(flag, flags["TR_1"])
        flags = applyModeration(flags, "TR_1", ModerationState.CLEAR, Flag(null, null))
        assertTrue(flags.isEmpty())
        flags = applyModeration(mapOf("TR_1" to flag), "TR_1", ModerationState.PAUSED, Flag(null, null))
        assertTrue(flags.isEmpty())
    }

    @Test
    fun `log lines and the status line`() {
        assertEquals("Bob flagged: violence, action blur", moderationLine("Bob", ModerationState.FLAGGED, Flag(ModerationCategory.VIOLENCE, ModerationAction.BLUR), null))
        assertEquals("Moderation paused for Bob's video (quota)", moderationLine("Bob", ModerationState.PAUSED, Flag(null, null), "quota"))
        assertEquals("Moderation is down for this room", statusLine(false, false, null))
        assertEquals("Your video is checked by moderation", statusLine(true, true, null))
        assertEquals("Your video is not checked (region_none)", statusLine(true, false, "region_none"))
    }
}
