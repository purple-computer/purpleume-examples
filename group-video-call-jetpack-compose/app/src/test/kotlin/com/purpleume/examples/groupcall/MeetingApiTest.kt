package com.purpleume.examples.groupcall

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException

class MeetingApiTest {
    @Test
    fun joinTidiesTheTypedIdAndKeepsTheSession() = runTest {
        val urls = mutableListOf<String>()
        val api = MeetingApi("http://10.0.2.2:3001", Transport { url, _, body ->
            urls += url
            assertEquals("Ada", JSONObject(body).getString("name"))
            200 to """{"session":"s.mac","identity":"u-1"}"""
        })
        val a = api.join("  ABCDEFGHIJ-xyz ", "Ada")
        assertEquals(Attendee("abcdefghij-xyz", "s.mac", "u-1"), a)
        assertEquals("http://10.0.2.2:3001/api/meetings/abcdefghij-xyz/join", urls.single())
    }

    @Test
    fun theTokenRouteGetsTheSessionAsBearer() = runTest {
        var bearer: String? = null
        val api = MeetingApi("http://x", Transport { _, b, _ -> bearer = b; 200 to """{"token":"jwt"}""" })
        assertEquals("jwt", api.token(Attendee("m", "s.mac", "u-1")))
        assertEquals("s.mac", bearer)
    }

    @Test
    fun theServersErrorIsTheMessage() = runTest {
        val api = MeetingApi("http://x", Transport { _, _, _ -> 404 to """{"error":"no such meeting"}""" })
        try { api.join("nope", "Ada"); fail() } catch (e: ApiException) {
            assertEquals(404, e.status)
            assertEquals("no such meeting", e.message)
        }
    }

    @Test
    fun anUnreachableServerSaysWhere() = runTest {
        val api = MeetingApi("http://10.0.2.2:3001", Transport { _, _, _ -> throw IOException("refused") })
        try { api.newMeeting("pass"); fail() } catch (e: ApiException) { assertEquals(0, e.status) }
    }
}
