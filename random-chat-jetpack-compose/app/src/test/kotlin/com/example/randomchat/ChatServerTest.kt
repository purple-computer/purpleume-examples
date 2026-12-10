package com.example.randomchat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class ChatServerTest {
    private class Sent(val url: String, val bearer: String?)

    private fun server(vararg answers: HttpResult): Pair<ChatServer, MutableList<Sent>> {
        val sent = mutableListOf<Sent>()
        val queue = ArrayDeque(answers.toList())
        return ChatServer("http://10.0.2.2:3001", Http { url, bearer ->
            sent += Sent(url, bearer)
            queue.removeFirst()
        }) to sent
    }

    private val key = HttpResult(200, """{"key":"u-00000000-0000-0000-0000-000000000000"}""")

    @Test
    fun `gets a key once, then sends it with every request`() {
        val (s, sent) = server(key, HttpResult(200, """{"status":"waiting"}"""), HttpResult(200, """{"status":"waiting"}"""))
        assertSame(MatchAnswer.Waiting, s.match())
        assertSame(MatchAnswer.Waiting, s.match())
        assertEquals(listOf("/api/visitor", "/api/match", "/api/match"), sent.map { it.url.removePrefix("http://10.0.2.2:3001") })
        assertNull(sent[0].bearer)
        assertEquals("u-00000000-0000-0000-0000-000000000000", sent[2].bearer)
    }

    @Test
    fun `a match carries the token for the new room`() {
        val (s, _) = server(key, HttpResult(200, """{"status":"matched","token":"ey.abc"}"""))
        val answer = s.match()
        assertTrue(answer is MatchAnswer.Matched)
        assertEquals("ey.abc", (answer as MatchAnswer.Matched).token)
    }

    @Test
    fun `403 is banned, 429 is slow down`() {
        val (s, _) = server(key, HttpResult(403, """{"status":"banned"}"""), HttpResult(429, """{"error":"too many"}"""))
        assertSame(MatchAnswer.Banned, s.match())
        assertSame(MatchAnswer.Slow, s.match())
    }

    @Test
    fun `leave before having a key sends nothing`() {
        val (s, sent) = server()
        s.leave()
        assertEquals(0, sent.size)
    }

    @Test
    fun `report is true only for 204`() {
        val (s, _) = server(key, HttpResult(200, """{"status":"waiting"}"""), HttpResult(204, ""), HttpResult(404, """{"error":"no match"}"""))
        s.match()
        assertTrue(s.report())
        assertFalse(s.report())
    }

    @Test
    fun `token errors carry the server's words`() {
        val (s, _) = server(key, HttpResult(200, """{"status":"waiting"}"""), HttpResult(404, """{"error":"no match"}"""))
        s.match()
        val e = assertThrows(ServerException::class.java) { s.token() }
        assertEquals("no match", e.message)
        assertEquals(404, e.status)
    }

    @Test
    fun `an unreachable server says where it tried`() {
        val s = ChatServer("http://10.0.2.2:3001", Http { _, _ -> throw IOException("Connection refused") })
        val e = assertThrows(ServerException::class.java) { s.match() }
        assertEquals("Cannot reach the server at http://10.0.2.2:3001 (Connection refused)", e.message)
    }
}
