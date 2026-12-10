package com.example.deviceswitch

import com.purpleume.rtc.AudioRoute
import com.purpleume.rtc.CameraFacing
import com.purpleume.rtc.PurpleumeErrorCode
import org.junit.Assert.assertEquals
import org.junit.Test

class DeviceChoicesTest {
    @Test
    fun `the menu lists what is connected, in a fixed order, with the one in use marked`() {
        val choices = audioChoices(setOf(AudioRoute.BLUETOOTH, AudioRoute.SPEAKER, AudioRoute.EARPIECE), AudioRoute.BLUETOOTH)
        assertEquals(listOf(AudioRoute.EARPIECE, AudioRoute.SPEAKER, AudioRoute.BLUETOOTH), choices.map { it.route })
        assertEquals(listOf(false, false, true), choices.map { it.selected })
        assertEquals("Phone (earpiece)", choices.first().label)
    }

    @Test
    fun `an emulator has the speaker only`() {
        assertEquals(listOf(AudioChoice(AudioRoute.SPEAKER, "Speaker", true)), audioChoices(setOf(AudioRoute.SPEAKER), AudioRoute.SPEAKER))
    }

    @Test
    fun `a headset that was unplugged leaves the menu`() {
        val before = audioChoices(setOf(AudioRoute.SPEAKER, AudioRoute.WIRED_HEADSET), AudioRoute.WIRED_HEADSET)
        val after = audioChoices(setOf(AudioRoute.SPEAKER), AudioRoute.SPEAKER)
        assertEquals(2, before.size)
        assertEquals(listOf("Speaker"), after.map { it.label })
    }

    @Test
    fun `the camera button names the other lens`() {
        assertEquals("Back camera", cameraButton(CameraFacing.FRONT))
        assertEquals("Front camera", cameraButton(CameraFacing.BACK))
    }

    @Test
    fun `a phone with one camera is told so`() {
        assertEquals("This device has one camera only.", switchProblem(PurpleumeErrorCode.DEVICE_NOT_FOUND))
        assertEquals("The camera could not switch (timeout).", switchProblem(PurpleumeErrorCode.TIMEOUT))
    }
}
