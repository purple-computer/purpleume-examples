package com.purpleume.examples.views

import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.sqrt

// The grid's arithmetic, kept apart from the views so that the JVM tests can
// check it.

/** Columns for `n` tiles: 1, 1, 2, 2, 2, 3, 3, 3, 3, 3 ... */
fun spanCount(n: Int): Int = max(1, ceil(sqrt(n.toDouble())).toInt())

/**
 * The height of one tile, so that all rows fit the grid when they can and
 * the grid scrolls when they cannot: never lower than 3:4 of the width would
 * give at a quarter of it.
 */
fun tileHeight(gridWidth: Int, gridHeight: Int, n: Int): Int {
    val columns = spanCount(n)
    val rows = max(1, ceil(n / columns.toDouble()).toInt())
    val fit = gridHeight / rows
    val minimum = (gridWidth / columns) / 2
    return max(fit, minimum)
}

/** The label of a tile: the name, and whether the microphone is muted. */
fun tileLabel(name: String, micMuted: Boolean): String = if (micMuted) "$name (muted)" else name
