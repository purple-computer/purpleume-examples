// The random chat server's routes, as the app calls them (server/lib/app.ts).
// The server tells visitors apart by a random key it hands out once; the app
// keeps it and sends it as `Authorization: Bearer <key>`. The app never sends
// a room or an identity, and nothing about the person it reports: the server
// knows who that is from the match.
//
// Nothing here touches Android views, so the JVM unit tests run it with a
// fake Http.
package com.example.randomchat

import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** What one request answered. */
class HttpResult(val status: Int, val body: String)

/** One POST. The tests pass a fake. */
fun interface Http {
    @Throws(IOException::class)
    fun post(url: String, bearer: String?): HttpResult
}

/** What /api/match answered. */
sealed interface MatchAnswer {
    /** Nobody else is searching yet: ask again in a second. */
    data object Waiting : MatchAnswer

    /** Paired: a token for the new room of the two. */
    class Matched(val token: String) : MatchAnswer

    /** Reported or flagged: out of matching for a day. */
    data object Banned : MatchAnswer

    /** Too many requests: wait a few seconds and ask again. */
    data object Slow : MatchAnswer
}

class ServerException(message: String, val status: Int? = null) : Exception(message)

/** Blocking calls: the ViewModel runs them on Dispatchers.IO. */
class ChatServer(private val base: String, private val http: Http = UrlConnectionHttp) {
    @Volatile
    private var key: String? = null

    private fun post(path: String): HttpResult = try {
        http.post(base + path, key)
    } catch (e: IOException) {
        throw ServerException("Cannot reach the server at $base (${e.message})")
    }

    private fun body(res: HttpResult): JSONObject = try {
        JSONObject(res.body)
    } catch (e: JSONException) {
        JSONObject()
    }

    private fun fail(res: HttpResult): Nothing =
        throw ServerException(body(res).optString("error").ifEmpty { "The server answered ${res.status}." }, res.status)

    /** Gets a visitor key once, the first time the app needs one. */
    private fun ensureKey() {
        if (key != null) return
        val res = post("/api/visitor")
        if (res.status != 200) fail(res)
        key = body(res).optString("key").ifEmpty { fail(res) }
    }

    /** Joins the queue, or answers with a token once someone is paired with us. */
    fun match(): MatchAnswer {
        ensureKey()
        val res = post("/api/match")
        return when (res.status) {
            403 -> MatchAnswer.Banned
            429 -> MatchAnswer.Slow
            200 -> {
                val b = body(res)
                val token = b.optString("token")
                if (b.optString("status") == "matched" && token.isNotEmpty()) MatchAnswer.Matched(token) else MatchAnswer.Waiting
            }
            else -> fail(res)
        }
    }

    /** A fresh token for the current match, for the SDK's getToken. */
    fun token(): String {
        val res = post("/api/token")
        if (res.status != 200) fail(res)
        return body(res).optString("token").ifEmpty { fail(res) }
    }

    /** Out of the queue and out of the current match. */
    fun leave() {
        if (key == null) return
        post("/api/leave")
    }

    /** Reports the person we are paired with. True when it went through. */
    fun report(): Boolean = post("/api/report").status == 204
}

/** [Http] with HttpURLConnection: no extra library for a few requests. */
object UrlConnectionHttp : Http {
    override fun post(url: String, bearer: String?): HttpResult {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 10_000
            conn.readTimeout = 10_000
            conn.doOutput = true
            conn.setRequestProperty("accept", "application/json")
            conn.setRequestProperty("content-type", "application/json")
            if (bearer != null) conn.setRequestProperty("authorization", "Bearer $bearer")
            conn.outputStream.use { it.write("{}".toByteArray()) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            return HttpResult(status, stream?.bufferedReader()?.use { it.readText() } ?: "")
        } finally {
            conn.disconnect()
        }
    }
}
