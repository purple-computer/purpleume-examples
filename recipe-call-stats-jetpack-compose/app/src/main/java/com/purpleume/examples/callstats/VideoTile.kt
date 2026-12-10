// A video track in Compose: an AndroidView around the WebRTC renderer.
package com.purpleume.examples.callstats

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.viewinterop.AndroidView
import com.purpleume.rtc.Track
import org.webrtc.SurfaceViewRenderer

/**
 * Shows [track], or black without one. Keyed by the track's sid: a new track
 * gets a new renderer. The renderer is detached and released when it leaves
 * the screen, so the call never keeps an old view alive.
 */
@Composable
fun VideoTile(track: Track?, modifier: Modifier = Modifier, mirror: Boolean = false) {
    Box(modifier.background(Color.Black)) {
        if (track != null) {
            key(track.sid) {
                AndroidView(
                    factory = { context -> SurfaceViewRenderer(context).also { track.attach(it); it.setMirror(mirror) } },
                    onRelease = { renderer ->
                        track.detach(renderer)
                        renderer.release()
                    },
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
    }
}
