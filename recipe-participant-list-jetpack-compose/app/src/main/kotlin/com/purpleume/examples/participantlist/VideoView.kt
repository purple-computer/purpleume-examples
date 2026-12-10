package com.purpleume.examples.participantlist

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import com.purpleume.rtc.TextureViewRenderer
import com.purpleume.rtc.Track

/**
 * One video track in a Compose layout. The SDK's TextureViewRenderer is a normal view, so it
 * scrolls and clips with the rest of the screen. The track is detached before the view goes
 * away: a call usually outlives the activity, and an attached renderer would keep it in memory.
 */
@Composable
fun VideoView(track: Track, modifier: Modifier = Modifier, mirror: Boolean = false) {
    key(track) {
        val context = LocalContext.current
        val renderer = remember { TextureViewRenderer(context) }
        DisposableEffect(track) {
            track.attach(renderer)
            renderer.setMirror(mirror)
            onDispose {
                track.detach(renderer)
                renderer.release()
            }
        }
        AndroidView(factory = { renderer }, modifier = modifier)
    }
}
