// The call: the other person large, you in a corner, Mute, Camera off,
// Hang up and Report, and the words over a video that moderation acts on.
// Each video embeds the SDK's renderer with AndroidView.
package com.example.datingcall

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

@Composable
fun ColumnScope.CallScreen(
    state: PhoneUiState,
    onMicrophone: () -> Unit,
    onCamera: () -> Unit,
    onHangUp: () -> Unit,
    onReport: () -> Unit,
) {
    Box(Modifier.weight(1f).fillMaxWidth().background(Color.Black)) {
        Video(state.peerVideo, mirror = false, Modifier.fillMaxSize())
        state.peerNotice?.let { Label(it, Modifier.align(Alignment.TopCenter)) }
        Box(Modifier.align(Alignment.BottomEnd).padding(12.dp).size(110.dp, 150.dp).background(Color.DarkGray)) {
            Video(state.myVideo, mirror = true, Modifier.fillMaxSize())
            state.myNotice?.let { Label(it, Modifier.align(Alignment.TopCenter)) }
        }
    }
    Text(state.callStatus, Modifier.padding(8.dp))
    Row(
        Modifier.fillMaxWidth().padding(8.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        OutlinedButton(onClick = onMicrophone) { Text(if (state.micMuted) "Unmute" else "Mute") }
        OutlinedButton(onClick = onCamera) { Text(if (state.cameraMuted) "Video on" else "Video off") }
        OutlinedButton(onClick = onReport) { Text("Report") }
        Button(onClick = onHangUp, colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)) {
            Text("End")
        }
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

@Composable
private fun Label(text: String, modifier: Modifier) {
    Text(text, color = Color.White, modifier = modifier.padding(8.dp).background(Color(0xDD000000)).padding(6.dp))
}
