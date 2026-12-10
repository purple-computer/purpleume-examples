package com.purpleume.examples.moderationtiles

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** A failure the join screen shows as it is. */
class TokenException(message: String) : Exception(message)

/** What the token server answered: the token, and the seat to send back for the next one. */
data class TokenAnswer(val token: String, val seat: String?)

/** The JSON body of `POST /api/token`. The seat is only sent when the SDK asks for a fresh token. */
fun tokenRequestBody(room: String, name: String, seat: String?): String {
    val body = JSONObject().put("room", room).put("name", name)
    if (seat != null) body.put("seat", seat)
    return body.toString()
}

/** Reads the answer of `POST /api/token`, or throws with the server's error message. */
fun readTokenAnswer(status: Int, body: String): TokenAnswer {
    val json = try {
        JSONObject(body)
    } catch (_: JSONException) {
        throw TokenException("The token server answered $status without JSON")
    }
    if (status != 200) throw TokenException(json.optString("error").ifEmpty { "The token server answered $status" })
    val token = json.optString("token")
    if (token.isEmpty()) throw TokenException("The token server answered without a token")
    return TokenAnswer(token, json.optString("seat").ifEmpty { null })
}

/**
 * Asks your token server for connection tokens: once to join, and again whenever the SDK
 * reconnects (`ConnectOptions.getToken`). The API key secret stays on the server; the app
 * only knows the server's address (BuildConfig.TOKEN_SERVER) and the passcode typed at join.
 */
class TokenClient(
    private val baseUrl: String,
    private val passcode: String,
    private val room: String,
    private val name: String,
) {
    @Volatile
    private var seat: String? = null

    suspend fun fetch(): String = withContext(Dispatchers.IO) {
        val conn = try {
            (URL("${baseUrl.trimEnd('/')}/api/token").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 10_000
                doOutput = true
                setRequestProperty("content-type", "application/json")
                // The passcode goes in a header, never in the URL.
                setRequestProperty("authorization", "Bearer $passcode")
            }
        } catch (e: IOException) {
            throw TokenException("Could not reach the token server at $baseUrl")
        }
        try {
            conn.outputStream.use { it.write(tokenRequestBody(room, name, seat).toByteArray()) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            val answer = readTokenAnswer(status, text)
            seat = answer.seat
            answer.token
        } catch (e: IOException) {
            throw TokenException("Could not reach the token server at $baseUrl")
        } finally {
            conn.disconnect()
        }
    }
}
