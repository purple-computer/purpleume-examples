package com.example.cameramicpermissions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.purpleume.rtc.TextureViewRenderer
import com.purpleume.rtc.Track

/**
 * A video track in Compose: the SDK's TextureViewRenderer in an AndroidView.
 * The renderer is detached and released when it leaves the screen, so an old
 * view is not kept alive by the call.
 */
@Composable
fun VideoView(track: Track, modifier: Modifier = Modifier, mirror: Boolean = false) {
    key(track) {
        AndroidView(
            factory = { context -> TextureViewRenderer(context).also { track.attach(it); it.setMirror(mirror) } },
            modifier = modifier,
            onRelease = { renderer ->
                track.detach(renderer)
                renderer.release()
            },
        )
    }
}
