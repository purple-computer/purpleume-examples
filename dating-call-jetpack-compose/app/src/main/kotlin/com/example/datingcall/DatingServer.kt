// The dating call server's routes, as the app calls them (server/lib/app.ts).
// The app keeps the session the server signs at sign-in and sends it as
// `Authorization: Bearer <session>`. It sends a call's id and nothing else:
// the server decides who may call whom, the room, and the identity.
//
// Nothing here touches Android views, so the JVM unit tests run it with a
// fake Http.
package com.example.datingcall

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

data class User(val id: String, val name: String)

/** A call, from your side, as the server sees it. */
data class CallView(
    /** Also the name of the call's room. */
    val id: String,
    /** `ringing`, `active` or `ended`. */
    val state: String,
    /** Why it ended: `canceled`, `declined`, `missed`, `hung_up`, `lost`, `reported` or `moderation`. */
    val reason: String?,
    val incoming: Boolean,
    val peer: User,
    val endedByMe: Boolean,
)

class ServerException(message: String, val status: Int? = null) : Exception(message)

/** Blocking calls: the ViewModel runs them on Dispatchers.IO. */
class DatingServer(private val base: String, private val http: Http = UrlConnectionHttp) {
    @Volatile
    private var session: String? = null

    private fun send(method: String, path: String, payload: JSONObject? = null): JSONObject {
        val res = try {
            http.send(method, base + path, if (method == "GET") null else (payload ?: JSONObject()).toString(), session)
        } catch (e: IOException) {
            throw ServerException("Cannot reach the server at $base (${e.message})")
        }
        if (res.status == 204) return JSONObject()
        val body = try {
            JSONObject(res.body)
        } catch (e: JSONException) {
            JSONObject()
        }
        if (res.status != 200) throw ServerException(body.optString("error").ifEmpty { "The server answered ${res.status}." }, res.status)
        return body
    }

    /** The stand-in sign-in: be Alex or Sam. Returns you and your matches. */
    fun signIn(userId: String): Pair<User, List<User>> {
        val b = send("POST", "/api/sign-in", JSONObject().put("user", userId))
        session = b.getString("session")
        val matches = b.getJSONArray("matches")
        return user(b.getJSONObject("user")) to (0 until matches.length()).map { user(matches.getJSONObject(it)) }
    }

    /** Your latest call, and a note to the server that you are still here. */
    fun poll(): CallView? = callOf(send("GET", "/api/call"))

    /** Rings one of your matches. */
    fun call(to: String): CallView? = callOf(send("POST", "/api/call", JSONObject().put("to", to)))

    fun accept(id: String): CallView? = callOf(send("POST", "/api/call/accept", JSONObject().put("id", id)))

    /** Cancel, decline or hang up: the server picks which from the call's state. */
    fun end(id: String): CallView? = callOf(send("POST", "/api/call/end", JSONObject().put("id", id)))

    /** A token for the room of an answered call: to join, and for getToken. */
    fun token(id: String): String = send("POST", "/api/token", JSONObject().put("id", id)).getString("token")

    /** Reports the other person in the call. The server removes them. */
    fun report(id: String) {
        send("POST", "/api/report", JSONObject().put("id", id))
    }

    private fun user(j: JSONObject) = User(j.getString("id"), j.getString("name"))

    private fun callOf(body: JSONObject): CallView? {
        val j = body.optJSONObject("call") ?: return null
        return CallView(
            id = j.getString("id"),
            state = j.getString("state"),
            reason = if (j.isNull("reason")) null else j.getString("reason"),
            incoming = j.optString("direction") == "incoming",
            peer = user(j.getJSONObject("peer")),
            endedByMe = j.optBoolean("endedByMe"),
        )
    }
}

/** [Http] with HttpURLConnection: no extra library for a few requests. */
object UrlConnectionHttp : Http {
    override fun send(method: String, url: String, json: String?, bearer: String?): HttpResult {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 10_000
            conn.readTimeout = 10_000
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
