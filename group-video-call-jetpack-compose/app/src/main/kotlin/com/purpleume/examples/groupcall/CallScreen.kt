package com.purpleume.examples.groupcall

import android.app.Activity
import android.app.Application
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.purpleume.rtc.ScreenShare
import com.purpleume.rtc.TrackSource

/** The meeting: a grid of tiles, a tap to put one on the whole screen, and the buttons. */
@Composable
fun CallScreen(api: MeetingApi, attendee: Attendee, onLeave: () -> Unit) {
    val context = LocalContext.current
    val app = context.applicationContext as Application
    val vm: CallViewModel = viewModel(
        key = attendee.session,
        factory = viewModelFactory { initializer { CallViewModel(app, api, attendee) } },
    )
    val state by vm.state.collectAsStateWithLifecycle()
    val activity = LocalActivity.current
    DisposableEffect(vm) {
        onDispose { if (activity?.isChangingConfigurations != true) vm.leave() }
    }

    // The system's consent for the whole screen (MediaProjection). Single-use:
    // asked again for every share.
    val screenConsent = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        if (result.resultCode == Activity.RESULT_OK && data != null) vm.shareScreen(data)
    }

    Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        Text(attendee.meetingId, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(8.dp))
        if (state.reconnecting) Text("Reconnecting...", modifier = Modifier.padding(horizontal = 8.dp))
        val spotlight = state.tiles.find { it.key == state.spotlight }
        when {
            !state.connected -> Text(state.status, modifier = Modifier.padding(16.dp).weight(1f))
            spotlight != null -> VideoTile(spotlight, onTap = { vm.tap(spotlight.key) }, modifier = Modifier.weight(1f).fillMaxWidth())
            else -> {
                val cameras = state.tiles.count { it.kind == TileKind.CAMERA }
                val columns = columnsFor(cameras)
                LazyVerticalGrid(
                    columns = GridCells.Fixed(columns),
                    modifier = Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    items(
                        state.tiles,
                        key = { it.key },
                        // A screen share spans the whole row.
                        span = { if (it.kind == TileKind.SCREEN) GridItemSpan(maxLineSpan) else GridItemSpan(1) },
                    ) { tile ->
                        VideoTile(
                            tile,
                            onTap = { vm.tap(tile.key) },
                            modifier = Modifier.fillMaxWidth().aspectRatio(if (tile.kind == TileKind.SCREEN) 16 / 9f else 3 / 4f),
                        )
                    }
                }
            }
        }
        if (state.connected && state.status.isNotEmpty()) Text(state.status, modifier = Modifier.padding(8.dp))
        FlowRow(Modifier.padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (state.connected) {
                OutlinedButton(onClick = { vm.toggle(TrackSource.MICROPHONE) }) { Text(if (state.micMuted) "Unmute" else "Mute") }
                OutlinedButton(onClick = { vm.toggle(TrackSource.CAMERA) }) { Text(if (state.cameraOff) "Camera on" else "Camera off") }
                OutlinedButton(onClick = vm::switchCamera) { Text("Switch") }
                if (state.sharing) {
                    Button(onClick = vm::stopSharing) { Text("Stop sharing") }
                } else {
                    OutlinedButton(onClick = { screenConsent.launch(ScreenShare.createPermissionIntent(context)) }) { Text("Share screen") }
                }
            }
            FilledTonalButton(onClick = onLeave) { Text("Leave") }
        }
    }
}
