package com.example.composecall

import com.purpleume.rtc.DisconnectReason
import com.purpleume.rtc.PurpleumeErrorCode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CallLogicTest {
    @Test
    fun `room names follow the server's rule`() {
        assertTrue(isValidRoomName("e2e-room_1"))
        assertTrue(isValidRoomName("a".repeat(64)))
        assertFalse(isValidRoomName(""))
        assertFalse(isValidRoomName("a".repeat(65)))
        assertFalse(isValidRoomName("two words"))
        assertFalse(isValidRoomName("room/../other"))
    }

    @Test
    fun `tiles keep their place when someone joins or leaves`() {
        var order = arrivalOrder(emptyList(), listOf("sam", "ada"))
        assertEquals(listOf("ada", "sam"), order)
        order = arrivalOrder(order, listOf("sam", "ada", "bo"))
        assertEquals(listOf("ada", "sam", "bo"), order)
        order = arrivalOrder(order, listOf("sam", "bo"))
        assertEquals(listOf("sam", "bo"), order)
        order = arrivalOrder(order, listOf("ada", "sam", "bo"))
        assertEquals(listOf("sam", "bo", "ada"), order)
    }

    @Test
    fun `two people share one column, more go in two`() {
        assertEquals(1, gridColumns(1))
        assertEquals(1, gridColumns(2))
        assertEquals(2, gridColumns(3))
    }

    @Test
    fun `leaving yourself says nothing, other endings say why`() {
        assertNull(endedMessage(DisconnectReason.CLIENT_INITIATED, null))
        assertEquals("You were removed from the call.", endedMessage(DisconnectReason.KICKED, "kicked"))
        assertEquals("The call was closed.", endedMessage(DisconnectReason.ROOM_CLOSED, null))
        assertEquals("The account reached its monthly spending limit.", endedMessage(DisconnectReason.FORBIDDEN, "spending_limit"))
        assertEquals("The call ended: reconnect_failed", endedMessage(DisconnectReason.RECONNECT_FAILED, null))
    }

    @Test
    fun `failures name the code`() {
        assertEquals("connection_failed: no route", failureMessage(PurpleumeErrorCode.CONNECTION_FAILED, "no route"))
        assertEquals("timeout", failureMessage(PurpleumeErrorCode.TIMEOUT, null))
        assertTrue(failureMessage(PurpleumeErrorCode.DEVICE_PERMISSION_DENIED, "x").startsWith("Allow the camera"))
    }
}
