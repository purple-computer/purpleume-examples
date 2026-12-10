package com.purpleume.examples.audiorooms

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** An answer of the server that was not a success, with its message. `status` 0: the server was not reached. */
class ApiException(val status: Int, message: String) : Exception(message)

/** A talk with someone in it now. */
data class LiveTalk(val id: String, val topic: String, val speakers: List<String>, val listeners: Int)

/** A token and the role the server gave with it. */
data class TalkToken(val token: String, val role: String)

/** One HTTP exchange: the status and the body. Swapped for a stand-in in the tests. */
fun interface Transport {
    @Throws(IOException::class)
    fun send(method: String, url: String, bearer: String?, body: String?): Pair<Int, String>
}

/** The plain-JDK transport: no HTTP library needed for a few JSON requests. */
object UrlTransport : Transport {
    override fun send(method: String, url: String, bearer: String?, body: String?): Pair<Int, String> {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            conn.setRequestProperty("content-type", "application/json")
            if (bearer != null) conn.setRequestProperty("authorization", "Bearer $bearer")
            if (body != null) {
                conn.doOutput = true
                conn.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            return status to (stream?.bufferedReader()?.use { it.readText() } ?: "")
        } finally {
            conn.disconnect()
        }
    }
}

/**
 * The routes of the server in server/. The API key secret stays there: the
 * app only ever holds a session the server signed and short-lived tokens.
 */
class TalksApi(private val baseUrl: String, private val transport: Transport = UrlTransport) {

    private suspend fun call(method: String, path: String, bearer: String? = null, body: JSONObject? = null): JSONObject =
        withContext(Dispatchers.IO) {
            val (status, text) = try {
                transport.send(method, baseUrl.trimEnd('/') + path, bearer, body?.toString())
            } catch (e: IOException) {
                throw ApiException(0, "Cannot reach the server at $baseUrl (${e.message})")
            }
            val json = try {
                JSONObject(text)
            } catch (_: Exception) {
                JSONObject()
            }
            if (status != 200) throw ApiException(status, json.optString("error").ifEmpty { "The server answered $status" })
            json
        }

    suspend fun liveTalks(): List<LiveTalk> {
        val talks = call("GET", "/api/talks").getJSONArray("talks")
        return (0 until talks.length()).map { i ->
            val t = talks.getJSONObject(i)
            val speakers = t.getJSONArray("speakers")
            LiveTalk(t.getString("id"), t.getString("topic"), (0 until speakers.length()).map { speakers.getString(it) }, t.getInt("listeners"))
        }
    }

    /** The host's sign-in. The passcode stands in for your sign-in. */
    suspend fun hostSignIn(passcode: String): String =
        call("POST", "/api/host/sign-in", body = JSONObject().put("passcode", passcode)).getString("session")

    suspend fun newTalk(hostSession: String): String = call("POST", "/api/talks", hostSession).getString("id")

    /** Enters a name for a talk; the server makes the identity and returns the listener's session. */
    suspend fun listen(talkId: String, name: String): String =
        call("POST", "/api/talks/$talkId/listen", body = JSONObject().put("name", name)).getString("session")

    /** The token for your role. With an invitation of the host, a speaker's. */
    suspend fun token(talkId: String, session: String, invite: String? = null, topic: String? = null): TalkToken {
        val body = JSONObject()
        if (invite != null) body.put("invite", invite)
        if (topic != null) body.put("topic", topic)
        val json = call("POST", "/api/talks/$talkId/token", session, body)
        return TalkToken(json.getString("token"), json.getString("role"))
    }

    /** The host's actions: `invite`, `audience`, `mute` (with muted) and `remove` (with ban). */
    suspend fun act(talkId: String, hostSession: String, action: String, identity: String, muted: Boolean? = null, ban: Boolean? = null) {
        val body = JSONObject().put("identity", identity)
        if (muted != null) body.put("muted", muted)
        if (ban != null) body.put("ban", ban)
        call("POST", "/api/talks/$talkId/$action", hostSession, body)
    }
}
