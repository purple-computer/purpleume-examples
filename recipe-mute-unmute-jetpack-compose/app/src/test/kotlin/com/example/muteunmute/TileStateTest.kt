package com.example.muteunmute

import com.purpleume.rtc.PurpleumeErrorCode
import com.purpleume.rtc.TrackSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TileStateTest {
    @Test
    fun `initials from one or two words`() {
        assertEquals("AL", initials("Ada Lovelace"))
        assertEquals("G", initials("grace"))
        assertEquals("?", initials("   "))
    }

    @Test
    fun `the buttons follow who holds the mute`() {
        assertEquals(ButtonState("Mute", muted = false, byHost = false), buttonState(TrackSource.MICROPHONE, mutedByPublisher = false, mutedByServer = false))
        assertEquals(ButtonState("Unmute", muted = true, byHost = false), buttonState(TrackSource.MICROPHONE, mutedByPublisher = true, mutedByServer = false))
        assertEquals("Turn camera on", buttonState(TrackSource.CAMERA, mutedByPublisher = true, mutedByServer = false).label)
        // The host's mute wins, whatever you did yourself.
        val byHost = buttonState(TrackSource.CAMERA, mutedByPublisher = true, mutedByServer = true)
        assertTrue(byHost.byHost)
        assertEquals("The host turned your camera off", byHost.label)
    }

    @Test
    fun `a forbidden unmute is explained`() {
        assertEquals(
            "The host muted your microphone. Only the host can allow it again.",
            muteProblem(PurpleumeErrorCode.FORBIDDEN, TrackSource.MICROPHONE),
        )
        assertEquals("That did not work (not_connected).", muteProblem(PurpleumeErrorCode.NOT_CONNECTED, TrackSource.CAMERA))
    }

    @Test
    fun `TalkBack reads both states`() {
        val tile = Tile("user-1", "Ada", isLocal = false, video = null, microphoneOff = true)
        assertEquals("Ada, microphone off, camera off", tileDescription(tile))
        assertEquals("Ada (you), microphone on, camera off", tileDescription(tile.copy(isLocal = true, microphoneOff = false)))
    }
}
