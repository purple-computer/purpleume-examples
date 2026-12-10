package com.example.cameramicpermissions

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** One HTTP answer: the status and the body. */
class HttpReply(val status: Int, val body: String)

/** Sends a JSON POST. Replaced by a fake in the unit tests. */
fun interface Http {
    suspend fun post(url: String, headers: Map<String, String>, body: String): HttpReply
}

/** A failure to show to the person, in words. */
class TokenException(message: String) : Exception(message)

/**
 * Asks the token server in `server/` for a connection token. The passcode
 * stands in for your sign-in; the API secret never leaves the server.
 *
 * The first answer carries a seat. It is sent back on the next request (the
 * SDK asks again when it reconnects), so the person stays the same participant.
 */
class TokenClient(
    private val baseUrl: String,
    private val passcode: String,
    private val http: Http = UrlHttp,
) {
    private var seat: String? = null

    /** A token for [room] that allows [sources] ("camera", "microphone"). */
    suspend fun fetch(room: String, name: String, sources: List<String>): String {
        val body = JSONObject().put("room", room).put("name", name).put("sources", JSONArray(sources))
        seat?.let { body.put("seat", it) }
        val reply = try {
            http.post("${baseUrl.trimEnd('/')}/api/token", mapOf("Authorization" to "Bearer $passcode"), body.toString())
        } catch (e: IOException) {
            throw TokenException("Cannot reach the token server at $baseUrl")
        }
        val json = runCatching { JSONObject(reply.body) }.getOrNull()
        if (reply.status != 200) {
            val error = json?.optString("error")?.takeIf { it.isNotEmpty() } ?: "HTTP ${reply.status}"
            throw TokenException("Token server: $error")
        }
        val token = json?.optString("token").orEmpty()
        if (token.isEmpty()) throw TokenException("Token server: no token in the answer")
        json?.optString("seat")?.takeIf { it.isNotEmpty() }?.let { seat = it }
        return token
    }
}

/** [Http] with HttpURLConnection, on the IO dispatcher. */
object UrlHttp : Http {
    override suspend fun post(url: String, headers: Map<String, String>, body: String): HttpReply = withContext(Dispatchers.IO) {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 10_000
            conn.readTimeout = 10_000
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
            conn.outputStream.use { it.write(body.toByteArray()) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            HttpReply(status, stream?.bufferedReader()?.use { it.readText() }.orEmpty())
        } finally {
            conn.disconnect()
        }
    }
}
