package com.purpleume.examples.audiorooms

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException

class TalksApiTest {
    private class Recorded(val method: String, val url: String, val bearer: String?, val body: String?)

    private fun api(status: Int, body: String, seen: MutableList<Recorded> = mutableListOf()) =
        TalksApi("http://10.0.2.2:3001/", Transport { method, url, bearer, b ->
            seen += Recorded(method, url, bearer, b)
            status to body
        })

    @Test
    fun tokenSendsTheSessionAndTheInvitation() = runTest {
        val seen = mutableListOf<Recorded>()
        val t = api(200, """{"token":"jwt","role":"speaker"}""", seen).token("t1", "sess", invite = "inv")
        assertEquals(TalkToken("jwt", "speaker"), t)
        val r = seen.single()
        assertEquals("POST", r.method)
        assertEquals("http://10.0.2.2:3001/api/talks/t1/token", r.url)
        assertEquals("sess", r.bearer)
        val body = JSONObject(r.body!!)
        assertEquals("inv", body.getString("invite"))
        assertEquals(false, body.has("topic"))
    }

    @Test
    fun hostActionsCarryTheIdentity() = runTest {
        val seen = mutableListOf<Recorded>()
        api(200, """{"ok":true}""", seen).act("t1", "host", "remove", "l-1", ban = true)
        val r = seen.single()
        assertEquals("http://10.0.2.2:3001/api/talks/t1/remove", r.url)
        assertEquals("""{"identity":"l-1","ban":true}""", r.body)
    }

    @Test
    fun liveTalksAreRead() = runTest {
        val talks = api(200, """{"talks":[{"id":"a-b","topic":"Jazz","speakers":["Host","Ada"],"listeners":3}]}""").liveTalks()
        assertEquals(listOf(LiveTalk("a-b", "Jazz", listOf("Host", "Ada"), 3)), talks)
    }

    @Test
    fun theServersErrorIsTheMessage() = runTest {
        try {
            api(403, """{"error":"wrong passcode"}""").hostSignIn("nope")
            fail()
        } catch (e: ApiException) {
            assertEquals(403, e.status)
            assertEquals("wrong passcode", e.message)
        }
        try {
            api(502, "<html>").liveTalks()
            fail()
        } catch (e: ApiException) {
            assertEquals("The server answered 502", e.message)
        }
    }

    @Test
    fun anUnreachableServerSaysWhere() = runTest {
        val down = TalksApi("http://10.0.2.2:3001", Transport { _, _, _, _ -> throw IOException("refused") })
        try {
            down.liveTalks()
            fail()
        } catch (e: ApiException) {
            assertEquals(0, e.status)
            assertEquals(true, e.message!!.startsWith("Cannot reach the server at http://10.0.2.2:3001"))
        }
    }
}
