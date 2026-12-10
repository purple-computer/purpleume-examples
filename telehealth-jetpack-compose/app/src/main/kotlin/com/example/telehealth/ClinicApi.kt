// The clinic server's routes, as the app calls them (server/lib/app.ts). The
// API key secret stays on the server; the app only gets connection tokens,
// and the patient only once the clinician has admitted them.
//
// Nothing here touches Android views, so the JVM unit tests run it with a
// fake Http.
package com.example.telehealth

import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** What one request answered. */
class HttpResult(val status: Int, val body: String)

/** One request: GET without a body, or POST with a JSON body. The tests pass a fake. */
fun interface Http {
    @Throws(IOException::class)
    fun send(method: String, url: String, json: String?, bearer: String?): HttpResult
}

/** An answer of the clinic server that was not a success, with its words. */
class ApiException(val status: Int, message: String) : Exception(message)

/** The status of a visit, as the server keeps it. */
enum class VisitStatus {
    OPEN, WAITING, ADMITTED, ENDED;

    companion object {
        fun of(value: String?): VisitStatus = entries.firstOrNull { it.name.equals(value, ignoreCase = true) } ?: OPEN
    }
}

/** A visit as the clinician sees it. */
data class Visit(val id: String, val status: VisitStatus, val name: String?, val waitingSince: Long?)

/** The patient of one visit: the session the server sealed at check-in. The server made the identity. */
data class PatientSession(val visitId: String, val session: String)

/** Blocking calls: the ViewModel runs them on Dispatchers.IO. */
class ClinicApi(private val base: String, private val http: Http = UrlConnectionHttp) {
    private fun send(method: String, path: String, bearer: String? = null, body: JSONObject? = null): JSONObject {
        val res = try {
            http.send(method, base + path, if (method == "GET") null else (body ?: JSONObject()).toString(), bearer)
        } catch (e: IOException) {
            throw ApiException(0, "Cannot reach the clinic server at $base (${e.message})")
        }
        val data = try {
            JSONObject(res.body)
        } catch (e: JSONException) {
            JSONObject()
        }
        if (res.status !in 200..299) throw ApiException(res.status, data.optString("error").ifEmpty { "The clinic server answered ${res.status}." })
        return data
    }

    private fun visit(j: JSONObject) = Visit(
        id = j.getString("id"),
        status = VisitStatus.of(j.optString("status")),
        name = if (j.isNull("name")) null else j.optString("name").ifEmpty { null },
        waitingSince = if (j.has("waitingSince") && !j.isNull("waitingSince")) j.getLong("waitingSince") else null,
    )

    // Clinician. The passcode stands in for your clinicians' sign-in.

    fun signIn(passcode: String): String = send("POST", "/api/clinic/sign-in", body = JSONObject().put("passcode", passcode)).getString("session")

    fun visits(clinician: String): List<Visit> {
        val list = send("GET", "/api/clinic/visits", clinician).getJSONArray("visits")
        return (0 until list.length()).map { visit(list.getJSONObject(it)) }
    }

    fun newVisit(clinician: String): Visit = visit(send("POST", "/api/clinic/visits", clinician))

    fun admit(clinician: String, visitId: String) {
        send("POST", "/api/clinic/visits/$visitId/admit", clinician)
    }

    /** Ends the visit: the server closes the room, which disconnects both sides. */
    fun end(clinician: String, visitId: String) {
        send("POST", "/api/clinic/visits/$visitId/end", clinician)
    }

    fun clinicianToken(clinician: String, visitId: String): String =
        send("POST", "/api/clinic/visits/$visitId/token", clinician).getString("token")

    // Patient.

    /** Checks in to the waiting room. The earlier session for this visit keeps it the same patient. */
    fun checkIn(visitId: String, name: String, before: PatientSession?): PatientSession {
        val bearer = before?.takeIf { it.visitId == visitId }?.session
        val data = send("POST", "/api/visits/$visitId/check-in", bearer, JSONObject().put("name", name))
        return PatientSession(visitId, data.getString("session"))
    }

    fun status(me: PatientSession): VisitStatus =
        VisitStatus.of(send("GET", "/api/visits/${me.visitId}/status", me.session).optString("status"))

    /** The patient's token: 403 until the clinician has admitted this patient, 410 after the visit ended. */
    fun patientToken(me: PatientSession): String = send("POST", "/api/visits/${me.visitId}/token", me.session).getString("token")
}

/** [Http] with HttpURLConnection: no extra library for a few requests. */
object UrlConnectionHttp : Http {
    override fun send(method: String, url: String, json: String?, bearer: String?): HttpResult {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 15_000
            conn.setRequestProperty("accept", "application/json")
            if (bearer != null) conn.setRequestProperty("authorization", "Bearer $bearer")
            if (json != null) {
                conn.doOutput = true
                conn.setRequestProperty("content-type", "application/json")
                conn.outputStream.use { it.write(json.toByteArray()) }
            }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            return HttpResult(status, stream?.bufferedReader()?.use { it.readText() } ?: "")
        } finally {
            conn.disconnect()
        }
    }
}
