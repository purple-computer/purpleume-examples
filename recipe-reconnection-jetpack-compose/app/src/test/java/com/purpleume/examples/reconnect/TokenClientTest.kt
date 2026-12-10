package com.purpleume.examples.reconnect

import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test

class TokenClientTest {
    @Test
    fun sendsThePasscodeAndSendsTheSeatBack() = runBlocking {
        val bodies = mutableListOf<JSONObject>()
        var auth = ""
        var url = ""
        val client = TokenClient("http://10.0.2.2:3001/", "correct horse battery", "reconnect-demo", "Ada") { u, passcode, body ->
            url = u
            auth = passcode
            bodies += JSONObject(body)
            HttpAnswer(200, """{"token":"t${bodies.size}","seat":"user-0123456789abcdef.mac"}""")
        }
        assertEquals("t1", client.fetch())
        assertEquals("t2", client.fetch())
        assertEquals("http://10.0.2.2:3001/api/token", url)
        assertEquals("correct horse battery", auth)
        assertFalse(bodies[0].has("seat"))
        assertEquals("user-0123456789abcdef.mac", bodies[1].getString("seat"))
        assertEquals("reconnect-demo", bodies[1].getString("room"))
    }

    @Test
    fun serverErrorsKeepTheServersWords() {
        val e = assertThrows(TokenException::class.java) { readTokenAnswer(401, """{"error":"wrong passcode"}""") }
        assertEquals("Token server: wrong passcode", e.message)
        assertEquals("Token server: HTTP 502", assertThrows(TokenException::class.java) { readTokenAnswer(502, "<html>") }.message)
        assertEquals("Token server: unexpected answer", assertThrows(TokenException::class.java) { readTokenAnswer(200, "{}") }.message)
    }

    @Test
    fun anUnreachableServerSaysWhere() {
        val client = TokenClient("http://10.0.2.2:3001", "p", "r", "n") { _, _, _ -> throw IOException("refused") }
        val e = assertThrows(TokenException::class.java) { runBlocking { client.fetch() } }
        assertEquals("Cannot reach the token server at http://10.0.2.2:3001 (refused)", e.message)
    }
}
