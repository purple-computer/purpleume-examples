package com.purpleume.examples.groupcall

import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.sqrt

// The grid's arithmetic and the spotlight, kept apart from Compose and the
// SDK so that the JVM tests can check them.

/** What kind of picture a tile shows. */
enum class TileKind { CAMERA, SCREEN }

/** Columns for `n` camera tiles: 1, 1, 2, 2, 2, 3, 3, 3, 3, 3 ... */
fun columnsFor(n: Int): Int = max(1, ceil(sqrt(n.toDouble())).toInt())

/** The key of a tile: one camera tile per person, one more while they share the screen. */
fun tileKey(identity: String, kind: TileKind): String = "$identity/${kind.name.lowercase()}"

/** Screen shares first (they span the whole row), then you, then everyone else as they joined. */
fun <T> orderTiles(tiles: List<T>, kind: (T) -> TileKind, isLocal: (T) -> Boolean): List<T> =
    tiles.sortedBy { if (kind(it) == TileKind.SCREEN) 0 else if (isLocal(it)) 1 else 2 }

/** The spotlight after a tap on `tapped`: tapping the spotlighted tile again goes back to the grid. */
fun toggleSpotlight(current: String?, tapped: String): String? = if (current == tapped) null else tapped

/**
 * The spotlight, or none when that tile is gone (the person left, the share
 * stopped). A screen share someone else just started takes the whole screen
 * when nothing holds the spotlight.
 */
fun nextSpotlight(spotlight: String?, present: Collection<String>, newShare: String? = null): String? =
    spotlight?.takeIf { it in present } ?: newShare?.takeIf { it in present }
