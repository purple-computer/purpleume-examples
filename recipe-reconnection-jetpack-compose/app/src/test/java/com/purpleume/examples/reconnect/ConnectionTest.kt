package com.purpleume.examples.reconnect

import com.purpleume.rtc.DisconnectReason
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionTest {
    @Test
    fun bannerPerAttempt() {
        assertEquals("Connection lost. Reconnecting, attempt 2 (after 480 ms)...", reconnectingText(2, 480))
    }

    @Test
    fun backResumedOrAsANewSession() {
        assertEquals("Back in the call. The others did not notice.", reconnectedText(true))
        assertTrue(reconnectedText(false).contains("new session"))
    }

    @Test
    fun rejoinOnlyWhereItCanWork() {
        val failed = endScreenFor(DisconnectReason.RECONNECT_FAILED)
        assertTrue(failed.canRejoin)
        assertTrue(failed.networkTest)
        assertTrue(endScreenFor(DisconnectReason.CLIENT_INITIATED).canRejoin)
        assertTrue(endScreenFor(DisconnectReason.REGION_AT_CAPACITY).canRejoin)
        for (r in listOf(DisconnectReason.UNAUTHORIZED, DisconnectReason.KICKED, DisconnectReason.ROOM_CLOSED, DisconnectReason.REPLACED)) {
            assertFalse(r.value, endScreenFor(r).canRejoin)
        }
        assertEquals("Reason: protocol_error.", endScreenFor(DisconnectReason.PROTOCOL_ERROR).body)
    }

    @Test
    fun spendingLimitWinsOverTheReason() {
        val end = endScreenFor(DisconnectReason.KICKED, "spending_limit")
        assertEquals("The account reached its monthly spending limit.", end.body)
        assertFalse(end.canRejoin)
    }
}
