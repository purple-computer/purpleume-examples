package com.purpleume.examples.participantlist

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class TokenClientTest {
    @Test
    fun `the body carries room and name, and the seat only when there is one`() {
        val first = JSONObject(tokenRequestBody("demo-room", "Ada", null))
        assertEquals("demo-room", first.getString("room"))
        assertEquals("Ada", first.getString("name"))
        assertFalse(first.has("seat"))
        assertEquals("guest-1.mac", JSONObject(tokenRequestBody("demo-room", "Ada", "guest-1.mac")).getString("seat"))
    }

    @Test
    fun `a 200 answer gives the token and the seat`() {
        val answer = readTokenAnswer(200, """{"token":"eyJ.a.b","seat":"guest-1.mac"}""")
        assertEquals(TokenAnswer("eyJ.a.b", "guest-1.mac"), answer)
        assertNull(readTokenAnswer(200, """{"token":"eyJ.a.b"}""").seat)
    }

    @Test
    fun `an error answer shows the server's message`() {
        val e = assertThrows(TokenException::class.java) { readTokenAnswer(401, """{"error":"wrong passcode"}""") }
        assertEquals("wrong passcode", e.message)
    }

    @Test
    fun `no JSON or no token is an error, not a crash`() {
        assertThrows(TokenException::class.java) { readTokenAnswer(502, "<html>Bad gateway</html>") }
        assertThrows(TokenException::class.java) { readTokenAnswer(200, "{}") }
    }
}
