package com.purpleume.examples.participantlist

import com.purpleume.rtc.ConnectionQuality
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Test

class RosterTest {
    private fun m(id: String, local: Boolean = false, mic: Media = Media.ON) =
        Member(id, id.uppercase(), local, mic, Media.ON, ConnectionQuality.GOOD)

    @Test
    fun `mic and camera states`() {
        assertEquals(Media.OFF, mediaOf(published = false, muted = false))
        assertEquals(Media.OFF, mediaOf(published = false, muted = true))
        assertEquals(Media.MUTED, mediaOf(published = true, muted = true))
        assertEquals(Media.ON, mediaOf(published = true, muted = false))
    }

    @Test
    fun `you first, then the order of arrival`() {
        val first = orderRoster(emptyList(), listOf(m("me", local = true), m("bob")))
        // The room's map comes in another order: the list keeps its own.
        val second = orderRoster(first, listOf(m("carol"), m("bob"), m("me", local = true)))
        assertEquals(listOf("me", "bob", "carol"), second.map { it.identity })
    }

    @Test
    fun `a row is updated in place and who left is dropped`() {
        val before = orderRoster(emptyList(), listOf(m("me", local = true), m("bob"), m("carol")))
        val after = orderRoster(before, listOf(m("me", local = true), m("carol", mic = Media.MUTED)))
        assertEquals(listOf("me", "carol"), after.map { it.identity })
        assertEquals(Media.MUTED, after[1].microphone)
        assertNotSame(before[2], after[1])
    }

    @Test
    fun `unchanged rows compare equal, so Compose skips them`() {
        assertEquals(m("bob"), m("bob"))
    }

    @Test
    fun `dropped after a reconnect, never you`() {
        val before = listOf(m("me", local = true), m("bob"), m("carol"))
        assertEquals(listOf("bob"), droppedFrom(before, listOf(m("carol"))).map { it.identity })
    }

    @Test
    fun `leave lines`() {
        assertEquals("Bob left", leftLine("Bob", "left"))
        assertEquals("Bob was removed from the call", leftLine("Bob", "kicked"))
        assertEquals("Bob was removed and banned from the room", leftLine("Bob", "banned"))
        assertEquals("Bob lost their connection", leftLine("Bob", "timeout"))
        assertEquals("Bob joined again from another device", leftLine("Bob", "replaced"))
        assertEquals("Bob left while you were reconnecting", leftLine("Bob", null))
        assertEquals("Bob left (something_new)", leftLine("Bob", "something_new"))
    }
}
