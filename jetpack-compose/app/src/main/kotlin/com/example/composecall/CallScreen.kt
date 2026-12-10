// The call: one tile per person, the buttons, and a notice while the SDK
// reconnects. Each tile embeds the SDK's renderer with AndroidView.
package com.example.composecall

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.purpleume.rtc.TextureViewRenderer

@Composable
fun ColumnScope.CallScreen(
    state: CallUiState,
    onMicrophone: () -> Unit,
    onCamera: () -> Unit,
    onSwitchCamera: () -> Unit,
    onLeave: () -> Unit,
) {
    Box(Modifier.weight(1f).fillMaxWidth()) {
        val tiles = state.tiles
        if (gridColumns(tiles.size) == 1) {
            // Two people: each gets half of the screen.
            Column(Modifier.fillMaxSize()) {
                tiles.forEach { tile -> key(tile.identity) { VideoTile(tile, Modifier.weight(1f).fillMaxWidth()) } }
            }
        } else {
            // Keyed by identity, so a renderer never moves to someone else.
            LazyVerticalGrid(columns = GridCells.Fixed(2), modifier = Modifier.fillMaxSize()) {
                items(tiles, key = { it.identity }) { tile -> VideoTile(tile, Modifier.aspectRatio(3f / 4f)) }
            }
        }
        if (state.reconnecting) {
            Text(
                "Reconnecting...",
                color = Color.White,
                modifier = Modifier.align(Alignment.TopCenter).padding(8.dp).background(Color(0xCC000000)).padding(8.dp),
            )
        }
    }
    state.status?.let { Text(it, modifier = Modifier.padding(horizontal = 12.dp)) }
    Row(
        Modifier.fillMaxWidth().padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        OutlinedButton(onClick = onMicrophone) { Text(if (state.micMuted) "Unmute" else "Mute") }
        OutlinedButton(onClick = onCamera) { Text(if (state.cameraMuted) "Video on" else "Video off") }
        OutlinedButton(onClick = onSwitchCamera) { Text("Flip") }
        Button(
            onClick = onLeave,
            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
        ) { Text("End") }
    }
}

@Composable
private fun VideoTile(tile: Tile, modifier: Modifier) {
    Box(modifier.padding(2.dp).background(Color.Black).testTag("tile-${if (tile.isLocal) "local" else "remote"}")) {
        val track = tile.video
        if (track != null && !tile.videoMuted) {
            // A new track means a new renderer. onRelease detaches it, so the
            // track does not keep a destroyed view (and its activity) alive.
            key(track) {
                AndroidView(
                    factory = { context ->
                        TextureViewRenderer(context).also { renderer ->
                            if (tile.isLocal) renderer.setMirror(true)
                            track.attach(renderer)
                        }
                    },
                    onRelease = { renderer ->
                        track.detach(renderer)
                        renderer.release()
                    },
                    modifier = Modifier.fillMaxSize(),
                )
            }
        } else {
            Text(
                if (tile.isLocal) "Camera off" else "No video",
                color = Color.White,
                modifier = Modifier.align(Alignment.Center),
            )
        }
        Text(
            tile.name + if (tile.audioMuted) " (muted)" else "",
            color = Color.White,
            modifier = Modifier.align(Alignment.BottomStart).padding(6.dp).background(Color(0x99000000)).padding(4.dp),
        )
    }
}
