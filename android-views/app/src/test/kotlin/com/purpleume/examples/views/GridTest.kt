package com.purpleume.examples.views

import org.junit.Assert.assertEquals
import org.junit.Test

class GridTest {
    @Test
    fun columnsGrowWithTheSquareRoot() {
        assertEquals(listOf(1, 1, 2, 2, 2, 3, 3, 3, 3, 3, 4), (0..10).map(::spanCount))
    }

    @Test
    fun rowsFitTheGridUntilTheyWouldBeTooLow() {
        // Two people side by side on a 1000 x 1600 grid: one row, the whole height.
        assertEquals(1600, tileHeight(1000, 1600, 2))
        // Nine people: three rows of 533.
        assertEquals(533, tileHeight(1000, 1600, 9))
        // Ten people in four columns on a short grid: half the width of a column, and the grid scrolls.
        assertEquals(125, tileHeight(1000, 300, 10))
    }

    @Test
    fun theLabelSaysWhenTheMicrophoneIsMuted() {
        assertEquals("Ada", tileLabel("Ada", false))
        assertEquals("Ada (muted)", tileLabel("Ada", true))
    }
}
