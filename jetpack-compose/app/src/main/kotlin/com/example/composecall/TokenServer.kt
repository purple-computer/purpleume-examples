// The token server's routes, as the app calls them (server/lib/app.ts). The
// app signs in with the passcode and a name, keeps the session the server
// seals, and asks for a token for a room with it. The API key secret stays on
// the server; the identity in the token comes from the session, not the app.
//
// Nothing here touches Android views, so the JVM unit tests run it with a
// fake Http.
package com.example.composecall

import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** What one request answered. */
class HttpResult(val status: Int, val body: String)

/** One POST with a JSON body. The tests pass a fake. */
fun interface Http {
    @Throws(IOException::class)
    fun post(url: String, json: String, bearer: String?): HttpResult
}

/** A refusal or a failure of the token server, with the words to show. */
class TokenServerException(message: String, val status: Int? = null) : Exception(message)

class TokenServer(private val base: String, private val http: Http = UrlConnectionHttp) {
    @Volatile
    private var session: String? = null

    /** Signs in with the passcode and a display name. Blocking: call it off the main thread. */
    fun signIn(passcode: String, name: String) {
        val body = post("/api/sign-in", JSONObject().put("passcode", passcode).put("name", name), null)
        session = body.optString("session").ifEmpty { throw TokenServerException("The server sent no session.") }
    }

    /** A connection token for [room]. Also the SDK's getToken when it reconnects. */
    fun token(room: String): String {
        val current = session ?: throw TokenServerException("Sign in first.", 401)
        val body = post("/api/token", JSONObject().put("room", room), current)
        return body.optString("token").ifEmpty { throw TokenServerException("The server sent no token.") }
    }

    private fun post(path: String, json: JSONObject, bearer: String?): JSONObject {
        val res = try {
            http.post(base + path, json.toString(), bearer)
        } catch (e: IOException) {
            throw TokenServerException("Cannot reach the token server at $base (${e.message})")
        }
        val body = try {
            JSONObject(res.body)
        } catch (e: JSONException) {
            JSONObject()
        }
        if (res.status != 200) {
            throw TokenServerException(body.optString("error").ifEmpty { "The token server answered ${res.status}." }, res.status)
        }
        return body
    }
}

/** [Http] with HttpURLConnection: no extra library for two requests. */
object UrlConnectionHttp : Http {
    override fun post(url: String, json: String, bearer: String?): HttpResult {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 10_000
            conn.readTimeout = 10_000
            conn.doOutput = true
            conn.setRequestProperty("content-type", "application/json")
            conn.setRequestProperty("accept", "application/json")
            if (bearer != null) conn.setRequestProperty("authorization", "Bearer $bearer")
            conn.outputStream.use { it.write(json.toByteArray()) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            return HttpResult(status, stream?.bufferedReader()?.use { it.readText() } ?: "")
        } finally {
            conn.disconnect()
        }
    }
}
