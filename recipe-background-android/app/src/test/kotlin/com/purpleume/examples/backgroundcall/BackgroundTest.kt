package com.purpleume.examples.backgroundcall

import android.Manifest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundTest {
    @Test
    fun `the service runs only during a call`() {
        assertFalse(needsService(Phase.Idle))
        assertFalse(needsService(Phase.Joining))
        assertTrue(needsService(Phase.InCall("demo", 0)))
        assertFalse(needsService(Phase.Ended(null)))
    }

    @Test
    fun `notifications are asked for from Android 13`() {
        assertEquals(listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO), permissionsToAsk(32))
        assertTrue(Manifest.permission.POST_NOTIFICATIONS in permissionsToAsk(33))
    }

    @Test
    fun `service types follow the granted permissions`() {
        assertEquals(emptyList<String>(), serviceTypes(29, microphone = true, camera = true))
        assertEquals(listOf("mediaPlayback", "microphone", "camera"), serviceTypes(34, microphone = true, camera = true))
        assertEquals(listOf("mediaPlayback", "microphone"), serviceTypes(34, microphone = true, camera = false))
        assertEquals(listOf("mediaPlayback"), serviceTypes(34, microphone = false, camera = false))
    }

    @Test
    fun `what the user is told`() {
        assertEquals("Your microphone and camera keep going when you leave the app.", backgroundNote(listOf("mediaPlayback", "microphone", "camera"), 34))
        assertTrue(backgroundNote(listOf("mediaPlayback"), 34).startsWith("Allow the microphone"))
        assertEquals("The call keeps going when you leave the app.", backgroundNote(emptyList(), 29))
    }

    @Test
    fun `notification text`() {
        assertEquals("Waiting in demo", notificationText(Phase.InCall("demo", 0)))
        assertEquals("In demo with 1 person", notificationText(Phase.InCall("demo", 1)))
        assertEquals("In demo with 3 people", notificationText(Phase.InCall("demo", 3)))
    }
}
