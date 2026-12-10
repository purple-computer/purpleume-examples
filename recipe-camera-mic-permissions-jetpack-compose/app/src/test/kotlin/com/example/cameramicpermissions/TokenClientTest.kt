package com.example.cameramicpermissions

import java.io.IOException
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class TokenClientTest {
    private class Recorder(val replies: MutableList<HttpReply>) : Http {
        val sent = mutableListOf<Triple<String, Map<String, String>, JSONObject>>()
        override suspend fun post(url: String, headers: Map<String, String>, body: String): HttpReply {
            sent += Triple(url, headers, JSONObject(body))
            return replies.removeAt(0)
        }
    }

    @Test
    fun `sends the passcode and the allowed sources, then the seat on the next request`() = runTest {
        val http = Recorder(mutableListOf(HttpReply(200, """{"token":"t1","seat":"s1"}"""), HttpReply(200, """{"token":"t2","seat":"s1"}""")))
        val client = TokenClient("http://10.0.2.2:3001/", "correct horse battery", http)

        assertEquals("t1", client.fetch("demo", "Ada", listOf(MICROPHONE)))
        val (url, headers, first) = http.sent[0]
        assertEquals("http://10.0.2.2:3001/api/token", url)
        assertEquals("Bearer correct horse battery", headers["Authorization"])
        assertEquals("""["microphone"]""", first.getJSONArray("sources").toString())
        assertFalse(first.has("seat"))

        assertEquals("t2", client.fetch("demo", "Ada", listOf(MICROPHONE)))
        assertEquals("s1", http.sent[1].third.getString("seat"))
    }

    @Test
    fun `the server's error is shown`() = runTest {
        val client = TokenClient("http://x", "p", Recorder(mutableListOf(HttpReply(401, """{"error":"wrong passcode"}"""))))
        val e = runCatching { client.fetch("demo", "Ada", listOf(CAMERA, MICROPHONE)) }.exceptionOrNull()
        assertEquals("Token server: wrong passcode", e?.message)
    }

    @Test
    fun `no server, or no token in the answer`() = runTest {
        val down = TokenClient("http://10.0.2.2:3001", "p") { _, _, _ -> throw IOException("refused") }
        assertEquals("Cannot reach the token server at http://10.0.2.2:3001", runCatching { down.fetch("demo", "Ada", listOf(MICROPHONE)) }.exceptionOrNull()?.message)
        val empty = TokenClient("http://x", "p", Recorder(mutableListOf(HttpReply(200, "{}"))))
        val e = runCatching { empty.fetch("demo", "Ada", listOf(MICROPHONE)) }.exceptionOrNull()
        assertEquals(TokenException::class, e!!::class)
    }

    @Test
    fun `a body that is not JSON still gives the status`() = runTest {
        val client = TokenClient("http://x", "p", Recorder(mutableListOf(HttpReply(502, "<html>Bad gateway</html>"))))
        assertEquals("Token server: HTTP 502", runCatching { client.fetch("demo", "Ada", listOf(MICROPHONE)) }.exceptionOrNull()?.message)
    }
}
