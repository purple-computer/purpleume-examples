package com.example.datingcall

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class DatingServerTest {
    private class Sent(val method: String, val path: String, val json: String?, val bearer: String?)

    private fun server(vararg answers: HttpResult): Pair<DatingServer, MutableList<Sent>> {
        val sent = mutableListOf<Sent>()
        val queue = ArrayDeque(answers.toList())
        return DatingServer("http://10.0.2.2:3001", Http { method, url, json, bearer ->
            sent += Sent(method, url.removePrefix("http://10.0.2.2:3001"), json, bearer)
            queue.removeFirst()
        }) to sent
    }

    private val signedIn = HttpResult(200, """{"session":"s.mac","user":{"id":"alex","name":"Alex"},"matches":[{"id":"sam","name":"Sam"}]}""")
    private val ringing = """{"call":{"id":"call-1","state":"ringing","reason":null,"direction":"incoming","peer":{"id":"sam","name":"Sam"},"endedByMe":false}}"""

    @Test
    fun `sign in, then every request carries the session`() {
        val (s, sent) = server(signedIn, HttpResult(200, ringing))
        val (me, matches) = s.signIn("alex")
        assertEquals(User("alex", "Alex"), me)
        assertEquals(listOf(User("sam", "Sam")), matches)
        val call = s.poll()!!
        assertEquals("GET", sent[1].method)
        assertNull(sent[1].json)
        assertEquals("s.mac", sent[1].bearer)
        assertEquals("call-1", call.id)
        assertTrue(call.incoming)
        assertNull(call.reason)
        assertEquals(Screen.INCOMING, screenFor(call))
    }

    @Test
    fun `no call is null`() {
        val (s, _) = server(signedIn, HttpResult(200, """{"call":null}"""))
        s.signIn("alex")
        assertNull(s.poll())
    }

    @Test
    fun `the token and the report send only the call id`() {
        val (s, sent) = server(signedIn, HttpResult(200, """{"token":"ey.t"}"""), HttpResult(204, ""))
        s.signIn("alex")
        assertEquals("ey.t", s.token("call-1"))
        s.report("call-1")
        assertEquals("/api/token", sent[1].path)
        assertEquals("/api/report", sent[2].path)
        for (i in 1..2) assertEquals("""{"id":"call-1"}""", JSONObject(sent[i].json!!).toString())
    }

    @Test
    fun `a refusal carries the server's words`() {
        val (s, _) = server(signedIn, HttpResult(409, """{"error":"busy"}"""))
        s.signIn("alex")
        val e = assertThrows(ServerException::class.java) { s.call("sam") }
        assertEquals(409, e.status)
        assertEquals("Sam is in another call, or you are.", callError(e.message!!, "Sam"))
    }

    @Test
    fun `an unreachable server says where it tried`() {
        val s = DatingServer("http://10.0.2.2:3001", Http { _, _, _, _ -> throw IOException("Connection refused") })
        val e = assertThrows(ServerException::class.java) { s.signIn("alex") }
        assertEquals("Cannot reach the server at http://10.0.2.2:3001 (Connection refused)", e.message)
    }
}
