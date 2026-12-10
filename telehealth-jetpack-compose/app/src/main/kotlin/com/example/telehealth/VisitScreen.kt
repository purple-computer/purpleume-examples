// The two-person visit, the same for the patient and the clinician: the other
// person large, you small in a corner, Mute, Camera off and Leave. The
// clinician also gets End visit. Each video embeds the SDK's renderer with
// AndroidView.
package com.example.telehealth

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.purpleume.rtc.TextureViewRenderer
import com.purpleume.rtc.Track
import com.purpleume.rtc.TrackSource

@Composable
fun ColumnScope.VisitScreen(visit: VisitUi, onToggle: (TrackSource) -> Unit, onEndVisit: () -> Unit, onLeave: () -> Unit) {
    Text(visit.title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(12.dp))
    if (visit.reconnecting) {
        LinearProgressIndicator(Modifier.fillMaxWidth())
        Text("Reconnecting...", Modifier.padding(horizontal = 12.dp))
    }
    Box(Modifier.weight(1f).fillMaxWidth().background(Color.Black)) {
        if (visit.connected) {
            Video(visit.otherVideo, mirror = false, Modifier.fillMaxSize())
            Text(
                visit.otherName ?: "Waiting for the other person...",
                color = Color.White,
                modifier = Modifier.align(Alignment.TopStart).padding(12.dp),
            )
            Box(Modifier.align(Alignment.BottomEnd).padding(12.dp).size(110.dp, 150.dp).background(Color.DarkGray)) {
                Video(visit.myVideo, mirror = true, Modifier.fillMaxSize())
            }
        }
    }
    if (visit.status.isNotEmpty()) Text(visit.status, Modifier.padding(8.dp))
    Row(
        Modifier.fillMaxWidth().padding(8.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        if (visit.connected) {
            OutlinedButton(onClick = { onToggle(TrackSource.MICROPHONE) }) { Text(if (visit.micMuted) "Unmute" else "Mute") }
            OutlinedButton(onClick = { onToggle(TrackSource.CAMERA) }) { Text(if (visit.cameraMuted) "Video on" else "Video off") }
        }
        if (visit.clinicianVisitId != null && visit.connected) {
            Button(onClick = onEndVisit, colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)) { Text("End visit") }
        }
        FilledTonalButton(onClick = onLeave) { Text("Leave") }
    }
}

/** One video. A new track means a new renderer; onRelease detaches the old one. */
@Composable
private fun Video(track: Track?, mirror: Boolean, modifier: Modifier) {
    if (track == null) return
    key(track) {
        AndroidView(
            factory = { context ->
                TextureViewRenderer(context).also { renderer ->
                    renderer.setMirror(mirror)
                    track.attach(renderer)
                }
            },
            onRelease = { renderer ->
                track.detach(renderer)
                renderer.release()
            },
            modifier = modifier,
        )
    }
}
