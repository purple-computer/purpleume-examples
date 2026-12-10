package com.example.composecall

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException

class TokenServerTest {
    private class Sent(val url: String, val json: JSONObject, val bearer: String?)

    private fun server(vararg answers: HttpResult): Pair<TokenServer, MutableList<Sent>> {
        val sent = mutableListOf<Sent>()
        val queue = ArrayDeque(answers.toList())
        val http = Http { url, json, bearer ->
            sent += Sent(url, JSONObject(json), bearer)
            queue.removeFirst()
        }
        return TokenServer("http://10.0.2.2:3001", http) to sent
    }

    @Test
    fun `signs in, then asks for a token with the session and only the room`() {
        val (s, sent) = server(
            HttpResult(200, """{"session":"sealed.mac","identity":"u-1"}"""),
            HttpResult(200, """{"token":"ey.token"}"""),
        )
        s.signIn("passcode", "Ada")
        assertEquals("ey.token", s.token("e2e-room"))

        assertEquals("http://10.0.2.2:3001/api/sign-in", sent[0].url)
        assertEquals("Ada", sent[0].json.getString("name"))
        assertNull(sent[0].bearer)
        assertEquals("http://10.0.2.2:3001/api/token", sent[1].url)
        assertEquals("sealed.mac", sent[1].bearer)
        // The app names the room; the identity comes from the session.
        assertEquals(1, sent[1].json.length())
        assertEquals("e2e-room", sent[1].json.getString("room"))
    }

    @Test
    fun `no token before signing in`() {
        val (s, sent) = server()
        val e = assertThrows(TokenServerException::class.java) { s.token("room") }
        assertEquals(401, e.status)
        assertEquals(0, sent.size)
    }

    @Test
    fun `shows the server's error`() {
        val (s, _) = server(HttpResult(403, """{"error":"wrong passcode"}"""))
        val e = assertThrows(TokenServerException::class.java) { s.signIn("nope", "Ada") }
        assertEquals("wrong passcode", e.message)
        assertEquals(403, e.status)
    }

    @Test
    fun `an answer that is not JSON still gives words`() {
        val (s, _) = server(HttpResult(502, "<html>Bad gateway</html>"))
        val e = assertThrows(TokenServerException::class.java) { s.signIn("passcode", "Ada") }
        assertEquals("The token server answered 502.", e.message)
    }

    @Test
    fun `an unreachable server says where it tried`() {
        val s = TokenServer("http://10.0.2.2:3001", Http { _, _, _ -> throw IOException("Connection refused") })
        val e = assertThrows(TokenServerException::class.java) { s.signIn("passcode", "Ada") }
        assertEquals("Cannot reach the token server at http://10.0.2.2:3001 (Connection refused)", e.message)
    }
}
