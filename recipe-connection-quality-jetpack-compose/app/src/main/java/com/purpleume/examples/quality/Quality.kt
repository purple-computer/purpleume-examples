// The connection quality logic, apart from Compose so it can be tested: bars
// and words for each quality, the watch on your own quality that suggests
// turning the camera off, and a log of changes for a support ticket.
package com.purpleume.examples.quality

import com.purpleume.rtc.ConnectionQuality
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Signal bars out of three. `LOST` means no media is flowing. */
fun barsFor(q: ConnectionQuality): Int = when (q) {
    ConnectionQuality.EXCELLENT -> 3
    ConnectionQuality.GOOD -> 2
    ConnectionQuality.POOR -> 1
    ConnectionQuality.LOST -> 0
}

fun isWeak(q: ConnectionQuality): Boolean = q == ConnectionQuality.POOR || q == ConnectionQuality.LOST

/** What the bars mean. Someone else's weak bars say the problem is on their side; your own name the usual causes. */
fun describeQuality(q: ConnectionQuality, isYou: Boolean): String = when (q) {
    ConnectionQuality.EXCELLENT, ConnectionQuality.GOOD -> if (isYou) "Your connection is fine" else "Their connection is fine"
    ConnectionQuality.POOR -> if (isYou) "Your connection is weak: weak Wi-Fi, a busy upload or a VPN" else "Their connection is weak, not yours"
    ConnectionQuality.LOST -> if (isYou) "No media is getting through from you" else "No media is getting through from them"
}

/**
 * Watches your own quality and says, once per weak spell, when it has been
 * `POOR` or `LOST` for [afterMs]. Quality events arrive only on a change, so
 * call [check] from a timer as well.
 */
class PoorWatch(private val afterMs: Long = 20_000) {
    private var since: Long? = null
    private var told = false

    /** Record a new quality. True when the suggestion should show now. */
    fun update(q: ConnectionQuality, nowMs: Long): Boolean {
        if (!isWeak(q)) {
            since = null
            told = false
            return false
        }
        if (since == null) since = nowMs
        return check(nowMs)
    }

    /** True once, when the weak spell has lasted [afterMs]. */
    fun check(nowMs: Long): Boolean {
        val start = since ?: return false
        if (told || nowMs - start < afterMs) return false
        told = true
        return true
    }
}

/** The last [capacity] quality changes, oldest first: what to paste into a support ticket. */
class QualityLog(private val capacity: Int = 50) {
    data class Entry(val atMs: Long, val who: String, val quality: ConnectionQuality)

    private val list = ArrayDeque<Entry>()
    val entries: List<Entry> get() = list.toList()

    fun add(atMs: Long, who: String, quality: ConnectionQuality) {
        list.addLast(Entry(atMs, who, quality))
        while (list.size > capacity) list.removeFirst()
    }

    /** One line per change, UTC times. Identities only, no names. */
    fun report(room: String): String {
        val utc = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
        return (listOf("room $room") + list.map { "${utc.format(Date(it.atMs))} ${it.who} ${it.quality.value}" }).joinToString("\n")
    }
}
