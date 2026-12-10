package com.purpleume.examples.audiorooms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class StageTest {
    @Test
    fun roleAndTopicComeFromTheMetadata() {
        assertEquals(Role.HOST, roleOf("""{"role":"host","topic":"Jazz"}"""))
        assertEquals(Role.SPEAKER, roleOf("""{"role":"speaker"}"""))
        assertEquals(Role.LISTENER, roleOf("""{"role":"admin"}"""))
        assertEquals(Role.LISTENER, roleOf("not json"))
        assertEquals(Role.LISTENER, roleOf(null))
        assertEquals("Jazz", topicOf("""{"role":"host","topic":"Jazz"}"""))
        assertEquals("", topicOf(null))
    }

    @Test
    fun theHostComesFirstOnTheStage() {
        fun p(id: String, role: Role) = Person(id, id, role, isLocal = false, micMuted = false)
        val (stage, audience) = splitStage(listOf(p("a", Role.SPEAKER), p("l", Role.LISTENER), p("host", Role.HOST)))
        assertEquals(listOf("host", "a"), stage.map { it.identity })
        assertEquals(listOf("l"), audience.map { it.identity })
    }

    @Test
    fun handsQueueInTheOrderTheyWereRaised() {
        var hands = emptyList<Hand>()
        hands = hands.afterHandMessage("ada", handPayload(true), 10)
        hands = hands.afterHandMessage("bo", handPayload(true), 20)
        // Raised again: keeps its place.
        hands = hands.afterHandMessage("ada", handPayload(true), 30)
        assertEquals(listOf(Hand("ada", 10), Hand("bo", 20)), hands)
        hands = hands.afterHandMessage("ada", handPayload(false), 40)
        assertEquals(listOf("bo"), hands.map { it.identity })
        // Anything else lowers it; a message without a sender changes nothing.
        assertEquals(emptyList<Hand>(), hands.afterHandMessage("bo", "{oops", 50))
        assertEquals(hands, hands.afterHandMessage(null, handPayload(true), 60))
    }

    @Test
    fun someoneWhoLeftTakesTheirHandAlong() {
        val hands = listOf(Hand("ada", 1), Hand("bo", 2))
        assertEquals(listOf(Hand("bo", 2)), hands.onlyAudience(setOf("bo", "cy")))
    }

    @Test
    fun stageMessagesCountOnlyFromTheServer() {
        assertEquals(StageMessage.Invite("123.abc"), parseStage(null, """{"invite":"123.abc"}"""))
        assertEquals(StageMessage.Audience, parseStage(null, """{"audience":true}"""))
        // From another participant: ignored, whatever it says.
        assertNull(parseStage("l-1", """{"invite":"123.abc"}"""))
        assertNull(parseStage(null, "{}"))
        assertNull(parseStage(null, "not json"))
    }
}
