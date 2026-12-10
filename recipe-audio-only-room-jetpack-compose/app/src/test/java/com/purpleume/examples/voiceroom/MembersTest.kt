package com.purpleume.examples.voiceroom

import com.purpleume.rtc.AudioRoute
import org.junit.Assert.assertEquals
import org.junit.Test

class MembersTest {
    @Test
    fun stateFromTheMicrophonePublication() {
        assertEquals(MemberState.NO_MICROPHONE, stateOf(null))
        assertEquals(MemberState.MUTED, stateOf(true))
        assertEquals(MemberState.SPEAKING, stateOf(false))
        assertEquals("Listening", Member("a", "A", MemberState.NO_MICROPHONE).label)
    }

    @Test
    fun youFirstThenByName() {
        val sorted = sortMembers(
            listOf(
                Member("z", "zoe", MemberState.SPEAKING),
                Member("me", "You", MemberState.MUTED, isYou = true),
                Member("b", "Bob", MemberState.SPEAKING),
            ),
        )
        assertEquals(listOf("me", "b", "z"), sorted.map { it.identity })
    }

    @Test
    fun lineUnderTheTitle() {
        assertEquals("Only you so far", roomLine(1, reconnecting = false))
        assertEquals("3 people in the room", roomLine(3, reconnecting = false))
        assertEquals("Reconnecting...", roomLine(3, reconnecting = true))
    }

    @Test
    fun routesInAFixedOrder() {
        assertEquals(
            listOf(AudioRoute.BLUETOOTH, AudioRoute.SPEAKER, AudioRoute.EARPIECE),
            orderedRoutes(setOf(AudioRoute.EARPIECE, AudioRoute.SPEAKER, AudioRoute.BLUETOOTH)),
        )
        assertEquals("Bluetooth", routeLabel(AudioRoute.BLUETOOTH))
    }

    @Test
    fun endedBySpendingLimit() {
        assertEquals("The room ended: the account reached its monthly spending limit.", endedText("kicked", "spending_limit"))
        assertEquals("Left the room: client_initiated", endedText("client_initiated", null))
    }
}
