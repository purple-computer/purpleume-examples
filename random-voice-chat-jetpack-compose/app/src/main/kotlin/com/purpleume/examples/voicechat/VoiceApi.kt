package com.purpleume.examples.voicechat

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** An error the server answered with, in its own words. `status` 0: the server was not reached. */
class ApiException(val status: Int, message: String) : Exception(message)

/** One HTTP POST: the status and the body. Swapped for a stand-in in the tests. */
fun interface Transport {
    @Throws(IOException::class)
    fun post(url: String, bearer: String?): Pair<Int, String>
}

object UrlTransport : Transport {
    override fun post(url: String, bearer: String?): Pair<Int, String> {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            if (bearer != null) conn.setRequestProperty("authorization", "Bearer $bearer")
            conn.doOutput = true
            conn.outputStream.use { }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            return status to (stream?.bufferedReader()?.use { it.readText() } ?: "")
        } finally {
            conn.disconnect()
        }
    }
}

/** Where the app keeps the anonymous device id the server gave it. */
interface DeviceStore {
    fun read(): String?
    fun write(device: String)
}

class PrefsDeviceStore(context: Context) : DeviceStore {
    private val prefs = context.getSharedPreferences("voice", Context.MODE_PRIVATE)
    override fun read(): String? = prefs.getString("device", null)
    override fun write(device: String) = prefs.edit().putString("device", device).apply()
}

/** The voice chat server in server/: matching, tokens, leaving and reports. */
class VoiceApi(private val baseUrl: String, private val devices: DeviceStore, private val transport: Transport = UrlTransport) {

    private suspend fun post(path: String): Pair<Int, JSONObject> = withContext(Dispatchers.IO) {
        val (status, text) = try {
            transport.post(baseUrl.trimEnd('/') + path, devices.read())
        } catch (e: IOException) {
            throw ApiException(0, "Cannot reach the voice chat server at $baseUrl (${e.message})")
        }
        val json = try {
            JSONObject(text)
        } catch (_: Exception) {
            JSONObject().put("error", "The server answered $status")
        }
        status to json
    }

    /**
     * Pairs you with someone, or keeps you waiting. The first answer carries a
     * new device id: it is kept on the phone, so a ban follows the device,
     * not the nickname.
     */
    suspend fun match(): MatchResult {
        val (status, json) = post("/api/match")
        json.optString("device").ifEmpty { null }?.let(devices::write)
        if (status == 403) return MatchResult("banned")
        if (status != 200) throw ApiException(status, json.optString("error", "error $status"))
        return parseMatch(json)
    }

    /** A fresh token for the current match: the SDK's getToken when it reconnects. */
    suspend fun token(): String {
        val (status, json) = post("/api/token")
        if (status != 200) throw ApiException(status, json.optString("error", "no match"))
        return json.getString("token")
    }

    /** Out of the queue and out of the match, before Next or stopping. */
    suspend fun leave() {
        post("/api/leave")
    }

    /** Reports the stranger of the current match. The server knows who that is. */
    suspend fun report() {
        val (status, json) = post("/api/report")
        if (status != 204) throw ApiException(status, json.optString("error", "not reported"))
    }
}
