package com.example.telehealth

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException

class ClinicApiTest {
    private class Sent(val method: String, val path: String, val json: String?, val bearer: String?)

    private fun api(vararg answers: HttpResult): Pair<ClinicApi, MutableList<Sent>> {
        val sent = mutableListOf<Sent>()
        val queue = ArrayDeque(answers.toList())
        return ClinicApi("http://10.0.2.2:3001", Http { method, url, json, bearer ->
            sent += Sent(method, url.removePrefix("http://10.0.2.2:3001"), json, bearer)
            queue.removeFirst()
        }) to sent
    }

    private val id = "0123456789abcdef01234567"

    @Test
    fun `check-in keeps the session for the same visit only`() {
        val (a, sent) = api(HttpResult(200, """{"status":"waiting","session":"p1"}"""), HttpResult(200, """{"status":"waiting","session":"p2"}"""), HttpResult(200, """{"status":"waiting","session":"p3"}"""))
        val first = a.checkIn(id, "Ada", null)
        assertEquals(PatientSession(id, "p1"), first)
        assertNull(sent[0].bearer)
        assertEquals("Ada", JSONObject(sent[0].json!!).getString("name"))
        a.checkIn(id, "Ada", first)
        assertEquals("p1", sent[1].bearer)
        a.checkIn("ffffffffffffffffffffffff", "Ada", first)
        assertNull("a session of another visit is not sent", sent[2].bearer)
    }

    @Test
    fun `status and the patient's token use the patient's session`() {
        val me = PatientSession(id, "p1")
        val (a, sent) = api(HttpResult(200, """{"status":"admitted"}"""), HttpResult(200, """{"token":"ey.t"}"""))
        assertEquals(VisitStatus.ADMITTED, a.status(me))
        assertEquals("ey.t", a.patientToken(me))
        assertEquals("GET", sent[0].method)
        assertEquals("/api/visits/$id/status", sent[0].path)
        assertEquals("/api/visits/$id/token", sent[1].path)
        assertEquals("p1", sent[1].bearer)
    }

    @Test
    fun `before Admit the token route refuses with the server's words`() {
        val (a, _) = api(HttpResult(403, """{"error":"please wait: the clinician has not admitted you yet"}"""))
        val e = assertThrows(ApiException::class.java) { a.patientToken(PatientSession(id, "p1")) }
        assertEquals(403, e.status)
        assertEquals("please wait: the clinician has not admitted you yet", e.message)
    }

    @Test
    fun `the clinician's list`() {
        val (a, sent) = api(HttpResult(200, """{"visits":[{"id":"$id","status":"waiting","createdAt":1,"name":"Ada","waitingSince":1000},{"id":"$id","status":"open","createdAt":2}],"now":5}"""))
        val visits = a.visits("c1")
        assertEquals(Visit(id, VisitStatus.WAITING, "Ada", 1000), visits[0])
        assertEquals(Visit(id, VisitStatus.OPEN, null, null), visits[1])
        assertEquals("c1", sent[0].bearer)
    }

    @Test
    fun `an unreachable server says where it tried`() {
        val a = ClinicApi("http://10.0.2.2:3001", Http { _, _, _, _ -> throw IOException("Connection refused") })
        val e = assertThrows(ApiException::class.java) { a.signIn("passcode") }
        assertEquals(0, e.status)
        assertEquals("Cannot reach the clinic server at http://10.0.2.2:3001 (Connection refused)", e.message)
    }
}
