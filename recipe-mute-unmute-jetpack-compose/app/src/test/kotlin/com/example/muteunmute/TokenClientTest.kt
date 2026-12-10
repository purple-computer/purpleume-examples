package com.example.muteunmute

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
    fun `sends the passcode and the room, then the seat on the next request`() = runTest {
        val http = Recorder(mutableListOf(HttpReply(200, """{"token":"t1","seat":"s1"}"""), HttpReply(200, """{"token":"t2","seat":"s1"}""")))
        val client = TokenClient("http://10.0.2.2:3001/", "correct horse battery", http)

        assertEquals("t1", client.fetch("demo", "Ada"))
        val (url, headers, first) = http.sent[0]
        assertEquals("http://10.0.2.2:3001/api/token", url)
        assertEquals("Bearer correct horse battery", headers["Authorization"])
        assertEquals("demo", first.getString("room"))
        assertFalse(first.has("seat"))

        assertEquals("t2", client.fetch("demo", "Ada"))
        assertEquals("s1", http.sent[1].third.getString("seat"))
    }

    @Test
    fun `the server's error is shown`() = runTest {
        val client = TokenClient("http://x", "p", Recorder(mutableListOf(HttpReply(401, """{"error":"wrong passcode"}"""))))
        val e = runCatching { client.fetch("demo", "Ada") }.exceptionOrNull()
        assertEquals("Token server: wrong passcode", e?.message)
    }

    @Test
    fun `no server, or no token in the answer`() = runTest {
        val down = TokenClient("http://10.0.2.2:3001", "p") { _, _, _ -> throw IOException("refused") }
        assertEquals("Cannot reach the token server at http://10.0.2.2:3001", runCatching { down.fetch("demo", "Ada") }.exceptionOrNull()?.message)
        val empty = TokenClient("http://x", "p", Recorder(mutableListOf(HttpReply(200, "{}"))))
        val e = runCatching { empty.fetch("demo", "Ada") }.exceptionOrNull()
        assertEquals(TokenException::class, e!!::class)
    }

    @Test
    fun `a body that is not JSON still gives the status`() = runTest {
        val client = TokenClient("http://x", "p", Recorder(mutableListOf(HttpReply(502, "<html>Bad gateway</html>"))))
        assertEquals("Token server: HTTP 502", runCatching { client.fetch("demo", "Ada") }.exceptionOrNull()?.message)
    }

    @Test
    fun `a host passcode gives a host, who can ask for a mute`() = runTest {
        val http = Recorder(mutableListOf(HttpReply(200, """{"token":"t","seat":"s","host":true}"""), HttpReply(204, "")))
        val client = TokenClient("http://x", "host passcode!", http)
        client.fetch("demo", "Ada")
        assertEquals(true, client.isHost)
        client.mute("demo", "user-0123456789abcdef", "microphone", true)
        val (url, headers, body) = http.sent[1]
        assertEquals("http://x/api/mute", url)
        assertEquals("Bearer host passcode!", headers["Authorization"])
        assertEquals("user-0123456789abcdef", body.getString("identity"))
        assertEquals("microphone", body.getString("source"))
        assertEquals(true, body.getBoolean("muted"))
    }

    @Test
    fun `a guest is not a host, and the server refuses its mute`() = runTest {
        val http = Recorder(mutableListOf(HttpReply(200, """{"token":"t","seat":"s","host":false}"""), HttpReply(403, """{"error":"only a host can mute people"}""")))
        val client = TokenClient("http://x", "guest passcode", http)
        client.fetch("demo", "Ada")
        assertEquals(false, client.isHost)
        val e = runCatching { client.mute("demo", "user-0123456789abcdef", "camera", true) }.exceptionOrNull()
        assertEquals("Token server: only a host can mute people", e?.message)
    }
}
