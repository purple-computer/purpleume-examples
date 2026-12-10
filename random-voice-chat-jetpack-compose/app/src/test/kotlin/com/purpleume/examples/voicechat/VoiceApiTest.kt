package com.purpleume.examples.voicechat

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException

class VoiceApiTest {
    private class MemoryStore(var device: String? = null) : DeviceStore {
        override fun read() = device
        override fun write(device: String) { this.device = device }
    }

    @Test
    fun theFirstAnswersDeviceIdIsKeptAndSentFromThenOn() = runTest {
        val store = MemoryStore()
        val bearers = mutableListOf<String?>()
        val api = VoiceApi("http://10.0.2.2:3001", store, Transport { _, bearer ->
            bearers += bearer
            200 to """{"status":"waiting","device":"d-1"}"""
        })
        assertEquals("waiting", api.match().status)
        api.match()
        assertEquals("d-1", store.device)
        assertEquals(listOf(null, "d-1"), bearers)
    }

    @Test
    fun aBanIsAnAnswerNotAnError() = runTest {
        val api = VoiceApi("http://x", MemoryStore("d-1"), Transport { _, _ -> 403 to """{"status":"banned"}""" })
        assertEquals("banned", api.match().status)
    }

    @Test
    fun theServersErrorsAreItsOwnWords() = runTest {
        val api = VoiceApi("http://x", MemoryStore("d-1"), Transport { url, _ ->
            if (url.endsWith("/api/report")) 404 to """{"error":"no match"}""" else 429 to """{"error":"too many requests, slow down"}"""
        })
        try { api.match(); fail() } catch (e: ApiException) { assertEquals("too many requests, slow down", e.message) }
        try { api.report(); fail() } catch (e: ApiException) { assertEquals(404, e.status) }
    }

    @Test
    fun reportSucceedsWithAnEmpty204() = runTest {
        VoiceApi("http://x", MemoryStore("d-1"), Transport { _, _ -> 204 to "" }).report()
    }

    @Test
    fun anUnreachableServerSaysWhere() = runTest {
        val api = VoiceApi("http://10.0.2.2:3001", MemoryStore(), Transport { _, _ -> throw IOException("refused") })
        try { api.token(); fail() } catch (e: ApiException) {
            assertEquals(0, e.status)
            assertEquals(true, e.message!!.startsWith("Cannot reach the voice chat server at http://10.0.2.2:3001"))
        }
    }
}
