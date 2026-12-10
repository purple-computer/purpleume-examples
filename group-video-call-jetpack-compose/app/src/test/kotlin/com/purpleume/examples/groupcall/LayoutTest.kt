package com.purpleume.examples.groupcall

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LayoutTest {
    @Test
    fun columnsGrowWithTheSquareRoot() {
        assertEquals(listOf(1, 1, 2, 2, 2, 3, 3, 3, 3, 3, 4), (0..10).map(::columnsFor))
    }

    @Test
    fun screenSharesComeFirstThenYou() {
        data class T(val id: String, val kind: TileKind, val local: Boolean)
        val tiles = listOf(T("bo", TileKind.CAMERA, false), T("me", TileKind.CAMERA, true), T("bo-screen", TileKind.SCREEN, false))
        assertEquals(listOf("bo-screen", "me", "bo"), orderTiles(tiles, T::kind, T::local).map { it.id })
    }

    @Test
    fun aSecondTapGoesBackToTheGrid() {
        assertEquals("a/camera", toggleSpotlight(null, "a/camera"))
        assertNull(toggleSpotlight("a/camera", "a/camera"))
        assertEquals("b/camera", toggleSpotlight("a/camera", "b/camera"))
    }

    @Test
    fun theSpotlightFollowsWhoIsThereAndANewShareTakesIt() {
        val present = listOf(tileKey("a", TileKind.CAMERA), tileKey("b", TileKind.SCREEN))
        assertEquals("a/camera", nextSpotlight("a/camera", present))
        assertNull(nextSpotlight("gone/camera", present))
        // Nothing in the spotlight: a share that just started takes it.
        assertEquals("b/screen", nextSpotlight(null, present, newShare = "b/screen"))
        // Something you chose stays.
        assertEquals("a/camera", nextSpotlight("a/camera", present, newShare = "b/screen"))
    }
}
