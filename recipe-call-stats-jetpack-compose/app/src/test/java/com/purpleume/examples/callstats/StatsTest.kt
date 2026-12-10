package com.purpleume.examples.callstats

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StatsTest {
    private fun sample(rtt: Double?, at: Long = 0) = StatsSample(rtt, 0.01, 1_200_000, 950_000, "udp", at)

    @Test
    fun formatsAndDashesUntilMeasured() {
        assertEquals("-", formatRtt(null))
        assertEquals("43 ms", formatRtt(42.6))
        assertEquals("-", formatLoss(null))
        assertEquals("2.5 %", formatLoss(0.025))
        assertEquals("1200 kbit/s", formatKbps(1_200_000))
        assertEquals("-", formatPath(null))
        assertEquals("relay", formatPath("relay"))
    }

    @Test
    fun thresholds() {
        assertTrue(rttHigh(301.0))
        assertFalse(rttHigh(300.0))
        assertFalse(rttHigh(null))
        assertTrue(lossHigh(0.031))
        assertFalse(lossHigh(0.03))
    }

    @Test
    fun keepsTheLastMinute() {
        val h = StatsHistory(capacity = 3)
        listOf(10.0, null, 30.0, 40.0).forEachIndexed { i, rtt -> h.add(sample(rtt, i.toLong())) }
        assertEquals(3, h.samples.size)
        assertEquals(listOf(30.0, 40.0), h.rttSeries)
        assertEquals(3L, h.latest?.timestamp)
        h.clear()
        assertNull(h.latest)
    }

    @Test
    fun diagnosticsCarryTheSamplesAndNoNames() {
        val json = JSONObject(
            diagnosticsReport("demo", "rm_1", "edge", "wss://x/rtc", "e1", null, "good", listOf(sample(null, 1_000), sample(55.0, 3_000))),
        )
        assertEquals("rm_1", json.getString("roomSid"))
        assertEquals("edge", json.getJSONObject("connection").getString("via"))
        assertTrue(json.getJSONObject("connection").isNull("coreId"))
        val samples = json.getJSONArray("samples")
        assertEquals(2, samples.length())
        assertTrue(samples.getJSONObject(0).isNull("rttMs"))
        assertEquals("1970-01-01T00:00:03.000Z", samples.getJSONObject(1).getString("timestamp"))
        assertEquals(950_000, samples.getJSONObject(1).getLong("bitrateDown"))
    }
}
