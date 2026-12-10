package com.example.cameramicpermissions

import com.purpleume.rtc.PurpleumeErrorCode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PermissionGateTest {
    @Test
    fun `the system's answers become one of four`() {
        assertEquals(Answer.GRANTED, answerOf(granted = true, showRationale = false, refusedForGood = true))
        assertEquals(Answer.NOT_ASKED, answerOf(granted = false, showRationale = false, refusedForGood = false))
        assertEquals(Answer.REFUSED, answerOf(granted = false, showRationale = true, refusedForGood = false))
        assertEquals(Answer.BLOCKED, answerOf(granted = false, showRationale = false, refusedForGood = true))
    }

    @Test
    fun `before asking, the gate asks`() {
        assertEquals(Decision(Gate.ASK, emptyList()), decide(Answer.NOT_ASKED, Answer.NOT_ASKED))
    }

    @Test
    fun `both allowed, the token asks for both`() {
        assertEquals(Decision(Gate.READY, listOf(CAMERA, MICROPHONE)), decide(Answer.GRANTED, Answer.GRANTED))
    }

    @Test
    fun `camera refused, the microphone alone is offered`() {
        val once = decide(Answer.REFUSED, Answer.GRANTED)
        assertEquals(Gate.MICROPHONE_ONLY, once.gate)
        assertEquals(listOf(MICROPHONE), once.sources)
        assertEquals(false, once.cameraBlocked)
        // Refused twice: only the settings can turn it on.
        assertTrue(decide(Answer.BLOCKED, Answer.GRANTED).cameraBlocked)
    }

    @Test
    fun `microphone refused once asks again, refused for good opens the settings`() {
        assertEquals(Gate.ASK_AGAIN, decide(Answer.GRANTED, Answer.REFUSED).gate)
        assertEquals(Gate.OPEN_SETTINGS, decide(Answer.GRANTED, Answer.BLOCKED).gate)
        assertEquals(emptyList<String>(), decide(Answer.GRANTED, Answer.BLOCKED).sources)
    }

    @Test
    fun `a device without a camera joins with the microphone, and is never asked for the camera`() {
        assertEquals(Decision(Gate.READY, listOf(MICROPHONE), noCamera = true), decide(Answer.NOT_ASKED, Answer.GRANTED, hasCamera = false))
        assertEquals(Gate.ASK, decide(Answer.NOT_ASKED, Answer.NOT_ASKED, hasCamera = false).gate)
    }

    @Test
    fun `camera errors are told in words, others are not`() {
        assertNotNull(cameraProblem(PurpleumeErrorCode.DEVICE_NOT_FOUND))
        assertNotNull(cameraProblem(PurpleumeErrorCode.DEVICE_IN_USE))
        assertNotNull(cameraProblem(PurpleumeErrorCode.DEVICE_PERMISSION_DENIED))
        assertNull(cameraProblem(PurpleumeErrorCode.CONNECTION_FAILED))
    }
}
