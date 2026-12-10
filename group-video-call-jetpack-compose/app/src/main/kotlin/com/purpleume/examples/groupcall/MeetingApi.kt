package com.purpleume.examples.groupcall

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** An answer of the server that was not a success, with its message. `status` 0: the server was not reached. */
class ApiException(val status: Int, message: String) : Exception(message)

/** Who joins which meeting: the server's signed session, kept by the app. */
data class Attendee(val meetingId: String, val session: String, val identity: String)

/** One HTTP POST with a JSON body: the status and the body. Swapped for a stand-in in the tests. */
fun interface Transport {
    @Throws(IOException::class)
    fun post(url: String, bearer: String?, body: String): Pair<Int, String>
}

object UrlTransport : Transport {
    override fun post(url: String, bearer: String?, body: String): Pair<Int, String> {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            conn.setRequestProperty("content-type", "application/json")
            if (bearer != null) conn.setRequestProperty("authorization", "Bearer $bearer")
            conn.doOutput = true
            conn.outputStream.use { it.write(body.toByteArray()) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            return status to (stream?.bufferedReader()?.use { it.readText() } ?: "")
        } finally {
            conn.disconnect()
        }
    }
}

/**
 * The three routes of the server in server/. The API key secret stays there;
 * the app never picks a room or an identity.
 */
class MeetingApi(private val baseUrl: String, private val transport: Transport = UrlTransport) {

    private suspend fun post(path: String, body: JSONObject, bearer: String? = null): JSONObject = withContext(Dispatchers.IO) {
        val (status, text) = try {
            transport.post(baseUrl.trimEnd('/') + path, bearer, body.toString())
        } catch (e: IOException) {
            throw ApiException(0, "Cannot reach the server at $baseUrl (${e.message})")
        }
        val json = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
        if (status != 200) throw ApiException(status, json.optString("error").ifEmpty { "The server answered $status" })
        json
    }

    /** A new meeting id. The passcode stands in for your sign-in. */
    suspend fun newMeeting(passcode: String): String = post("/api/meetings", JSONObject().put("passcode", passcode)).getString("id")

    /** Enters a name for a meeting. Capitals and spaces in a typed id do not matter. */
    suspend fun join(meetingId: String, name: String): Attendee {
        val id = meetingId.trim().lowercase()
        val json = post("/api/meetings/${URLEncoder.encode(id, "UTF-8")}/join", JSONObject().put("name", name))
        return Attendee(id, json.getString("session"), json.getString("identity"))
    }

    /** A token for the meeting's room; also the SDK's getToken when it reconnects. */
    suspend fun token(attendee: Attendee): String =
        post("/api/meetings/${URLEncoder.encode(attendee.meetingId, "UTF-8")}/token", JSONObject(), attendee.session).getString("token")
}
