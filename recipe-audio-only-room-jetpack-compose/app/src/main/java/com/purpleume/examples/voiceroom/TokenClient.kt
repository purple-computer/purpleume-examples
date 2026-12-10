// Asks the token server (server/) for a connection token. The API key secret
// stays on the server; the app sends the passcode, the room and a name.
package com.purpleume.examples.voiceroom

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

class TokenException(message: String) : Exception(message)

/** One HTTP answer: the status and the body. */
data class HttpAnswer(val status: Int, val body: String)

/** POSTs [body] as JSON with `Authorization: Bearer <passcode>`. */
typealias Post = suspend (url: String, passcode: String, body: String) -> HttpAnswer

/**
 * Fetches tokens for one room. Keeps the seat of the first answer, so a fresh
 * token for a reconnection is for the same participant.
 */
class TokenClient(
    private val server: String,
    private val passcode: String,
    private val room: String,
    private val name: String,
    private val post: Post = ::httpPost,
) {
    private var seat: String? = null

    /** Pass this as `getToken` too: the SDK calls it when it needs a fresh token. */
    suspend fun fetch(): String {
        val body = JSONObject().put("room", room).put("name", name)
        seat?.let { body.put("seat", it) }
        val answer = try {
            post("${server.trimEnd('/')}/api/token", passcode, body.toString())
        } catch (e: IOException) {
            throw TokenException("Cannot reach the token server at $server (${e.message})")
        }
        val (token, newSeat) = readTokenAnswer(answer.status, answer.body)
        seat = newSeat
        return token
    }
}

/** The token and the seat from the server's answer, or a [TokenException] with the server's words. */
fun readTokenAnswer(status: Int, body: String): Pair<String, String> {
    val json = try {
        JSONObject(body)
    } catch (_: JSONException) {
        JSONObject()
    }
    if (status != 200) throw TokenException("Token server: ${json.optString("error").ifEmpty { "HTTP $status" }}")
    val token = json.optString("token")
    val seat = json.optString("seat")
    if (token.isEmpty() || seat.isEmpty()) throw TokenException("Token server: unexpected answer")
    return token to seat
}

private suspend fun httpPost(url: String, passcode: String, body: String): HttpAnswer = withContext(Dispatchers.IO) {
    val conn = URL(url).openConnection() as HttpURLConnection
    try {
        conn.requestMethod = "POST"
        conn.connectTimeout = 10_000
        conn.readTimeout = 10_000
        conn.doOutput = true
        conn.setRequestProperty("content-type", "application/json")
        conn.setRequestProperty("authorization", "Bearer $passcode")
        conn.outputStream.use { it.write(body.toByteArray()) }
        val status = conn.responseCode
        val stream = if (status in 200..299) conn.inputStream else conn.errorStream
        HttpAnswer(status, stream?.bufferedReader()?.use { it.readText() } ?: "")
    } finally {
        conn.disconnect()
    }
}
