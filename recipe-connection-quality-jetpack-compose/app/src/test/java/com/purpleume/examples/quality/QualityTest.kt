package com.purpleume.examples.quality

import com.purpleume.rtc.ConnectionQuality
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class QualityTest {
    @Test
    fun barsAndWords() {
        assertEquals(listOf(3, 2, 1, 0), ConnectionQuality.entries.map(::barsFor))
        assertEquals("Their connection is weak, not yours", describeQuality(ConnectionQuality.POOR, isYou = false))
        assertTrue(describeQuality(ConnectionQuality.POOR, isYou = true).startsWith("Your connection is weak"))
        assertTrue(isWeak(ConnectionQuality.LOST))
        assertFalse(isWeak(ConnectionQuality.GOOD))
    }

    @Test
    fun suggestsOncePerWeakSpellAfterTwentySeconds() {
        val watch = PoorWatch(afterMs = 20_000)
        assertFalse(watch.update(ConnectionQuality.POOR, 0))
        assertFalse(watch.check(19_999))
        assertFalse(watch.update(ConnectionQuality.LOST, 10_000)) // still the same spell
        assertTrue(watch.check(20_000))
        assertFalse(watch.check(40_000)) // once per spell
        assertFalse(watch.update(ConnectionQuality.GOOD, 41_000))
        assertFalse(watch.update(ConnectionQuality.POOR, 50_000))
        assertTrue(watch.check(70_000)) // a new spell
    }

    @Test
    fun goodBeforeTheTimeLimitResetsTheSpell() {
        val watch = PoorWatch(afterMs = 20_000)
        watch.update(ConnectionQuality.POOR, 0)
        watch.update(ConnectionQuality.EXCELLENT, 15_000)
        watch.update(ConnectionQuality.POOR, 16_000)
        assertFalse(watch.check(30_000))
        assertTrue(watch.check(36_000))
    }

    @Test
    fun theLogKeepsTheLastChangesInUtc() {
        val log = QualityLog(capacity = 2)
        log.add(0, "user-a", ConnectionQuality.GOOD)
        log.add(1_000, "user-b", ConnectionQuality.POOR)
        log.add(2_000, "user-a", ConnectionQuality.LOST)
        assertEquals(2, log.entries.size)
        assertEquals(
            "room demo\n1970-01-01T00:00:01Z user-b poor\n1970-01-01T00:00:02Z user-a lost",
            log.report("demo"),
        )
    }
}
