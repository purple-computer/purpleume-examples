// The stats logic, apart from Compose so it can be tested: formatting, the
// thresholds that turn a number red, the last minute of samples, and the
// report the Copy diagnostics button writes.
package com.purpleume.examples.callstats

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import org.json.JSONArray
import org.json.JSONObject

/** One `room.getStats()` result, as plain values (the SDK's RoomStats has no public constructor). */
data class StatsSample(
    val rttMs: Double?,
    /** Fraction 0 to 1, the worse of sending and receiving. */
    val packetLoss: Double?,
    /** Bits per second. */
    val bitrateUp: Long,
    val bitrateDown: Long,
    /** "udp", "tcp" or "relay". */
    val connectionType: String?,
    /** Milliseconds since the Unix epoch. */
    val timestamp: Long,
)

/** Round trip above this is shown in red. */
const val RTT_LIMIT_MS = 300.0

/** Packet loss above this fraction (3 %) is shown in red. */
const val LOSS_LIMIT = 0.03

// null means not measured yet: the first values come a second or two after joining.
fun formatRtt(ms: Double?): String = if (ms == null) "-" else "${Math.round(ms)} ms"
fun formatLoss(fraction: Double?): String = if (fraction == null) "-" else String.format(Locale.ROOT, "%.1f %%", fraction * 100)
fun formatKbps(bitsPerSecond: Long): String = "${Math.round(bitsPerSecond / 1000.0)} kbit/s"
fun formatPath(type: String?): String = type ?: "-"

fun rttHigh(ms: Double?): Boolean = ms != null && ms > RTT_LIMIT_MS
fun lossHigh(fraction: Double?): Boolean = fraction != null && fraction > LOSS_LIMIT

/** The last [capacity] samples, oldest first. At one sample every two seconds, 30 samples are the last minute. */
class StatsHistory(private val capacity: Int = 30) {
    private val list = ArrayDeque<StatsSample>()
    val samples: List<StatsSample> get() = list.toList()
    val latest: StatsSample? get() = list.lastOrNull()

    fun add(s: StatsSample) {
        list.addLast(s)
        while (list.size > capacity) list.removeFirst()
    }

    /** After a reconnect: rates from before it would mislead. */
    fun clear() = list.clear()

    /** The round trips for the sparkline, skipping samples not measured yet. */
    val rttSeries: List<Double> get() = list.mapNotNull { it.rttMs }
}

/** The JSON for a support ticket: room, node, your quality and the samples. No media and no participant names. */
fun diagnosticsReport(
    room: String,
    roomSid: String,
    via: String,
    url: String,
    edgeId: String?,
    coreId: String?,
    quality: String,
    samples: List<StatsSample>,
): String {
    val utc = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
    val list = JSONArray()
    for (s in samples) {
        list.put(
            JSONObject()
                .put("timestamp", utc.format(Date(s.timestamp)))
                .put("rttMs", s.rttMs ?: JSONObject.NULL)
                .put("packetLoss", s.packetLoss ?: JSONObject.NULL)
                .put("bitrateUp", s.bitrateUp)
                .put("bitrateDown", s.bitrateDown)
                .put("connectionType", s.connectionType ?: JSONObject.NULL),
        )
    }
    return JSONObject()
        .put("room", room)
        .put("roomSid", roomSid)
        .put(
            "connection",
            JSONObject().put("via", via).put("url", url).put("edgeId", edgeId ?: JSONObject.NULL).put("coreId", coreId ?: JSONObject.NULL),
        )
        .put("quality", quality)
        .put("samples", list)
        .toString(2)
}
