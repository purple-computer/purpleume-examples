package com.purpleume.examples.groupcall

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.purpleume.rtc.TextureViewRenderer
import com.purpleume.rtc.Track

/**
 * One video in Compose: a TextureViewRenderer of the SDK inside AndroidView.
 * The renderer remembers which track it shows (in its tag); when the tile
 * leaves the screen it is detached and released, so a track never keeps a
 * view of an old composition alive.
 */
@Composable
fun VideoTile(tile: Tile, onTap: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier
            .background(Color(0xFF202124))
            .border(1.dp, Color(0xFF3C4043))
            .clickable(onClick = onTap),
    ) {
        val track = tile.track
        if (track != null) {
            AndroidView(
                factory = { context -> TextureViewRenderer(context) },
                update = { view ->
                    val shown = view.tag as Track?
                    if (shown !== track) {
                        shown?.detach(view)
                        track.attach(view)
                        view.tag = track
                        // Your own camera like a mirror; screens and others as they are.
                        view.setMirror(tile.isLocal && tile.kind == TileKind.CAMERA)
                    }
                },
                onRelease = { view ->
                    (view.tag as Track?)?.detach(view)
                    view.tag = null
                    view.release()
                },
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Text(tile.name.take(1), color = Color.White, style = MaterialTheme.typography.headlineLarge, modifier = Modifier.align(Alignment.Center))
        }
        Text(
            if (tile.micMuted && tile.kind == TileKind.CAMERA) "${tile.name} (muted)" else tile.name,
            color = Color.White,
            modifier = Modifier.align(Alignment.BottomStart).background(Color(0x99000000)).padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}
