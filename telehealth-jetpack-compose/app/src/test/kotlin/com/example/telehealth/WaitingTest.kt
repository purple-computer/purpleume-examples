package com.example.telehealth

import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.PurpleumeErrorCode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WaitingTest {
    @Test
    fun `the visit id in a pasted text`() {
        val id = "0123456789abcdef01234567"
        assertEquals(id, visitIdIn(id))
        assertEquals(id, visitIdIn("Your visit: ${id.uppercase()} see you soon"))
        assertEquals(id, visitIdIn("https://clinic.example.com/visit/$id"))
        assertNull(visitIdIn("0123456789abcdef0123456"))
        assertNull(visitIdIn("0123456789abcdef012345678"))
    }

    @Test
    fun `the waiting room stops asking after an hour`() {
        assertTrue(keepPolling(0))
        assertTrue(keepPolling(GIVE_UP_AFTER_MS - 1))
        assertFalse(keepPolling(GIVE_UP_AFTER_MS))
    }

    @Test
    fun `how long someone has waited`() {
        assertEquals("just now", waitedFor(59_000))
        assertEquals("1 min", waitedFor(60_000))
        assertEquals("59 min", waitedFor(59 * 60_000L))
        assertEquals("1 h", waitedFor(60 * 60_000L))
        assertEquals("1 h 5 min", waitedFor(65 * 60_000L))
        assertEquals("Waiting 2 min", visitLine(Visit("x", VisitStatus.WAITING, "Ada", 0), 120_000))
        assertEquals("Nobody yet", visitLine(Visit("x", VisitStatus.OPEN, null, null), 0))
    }

    @Test
    fun `why the visit ended, and errors`() {
        assertEquals("The visit has ended.", describeLeft(DisconnectReason.ROOM_CLOSED, null))
        assertTrue(describeLeft(DisconnectReason.FORBIDDEN, "spending_limit").contains("spending limit"))
        assertEquals("Left the visit: kicked", describeLeft(DisconnectReason.KICKED, "kicked"))
        assertTrue(describeError(PurpleumeErrorCode.DEVICE_NOT_FOUND, null).startsWith("No camera"))
        assertEquals("timeout: slow", describeError(PurpleumeErrorCode.TIMEOUT, "slow"))
    }
}
