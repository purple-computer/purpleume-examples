package com.example.muteunmute

// Mute and camera-off controls in a purpleUMe call, in Jetpack Compose.
//
// Your two buttons call localParticipant.setMuted(). Every tile shows a
// "mic off" badge and initials instead of the video while the camera is off.
// A host (who joins with HOST_PASSCODE) long-presses a tile to mute that
// person's microphone or camera through server/ and the REST API; the muted
// person reads mutedByServer and is told why the button no longer unmutes.

import android.Manifest
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.purpleume.rtc.TrackSource

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    val call: CallViewModel = viewModel()
                    if (call.inCall) CallScreen(call) else JoinScreen(call)
                }
            }
        }
    }
}

@Composable
private fun JoinScreen(call: CallViewModel) {
    val form = call.form
    // The SDK never asks for permissions: ask for both, then join.
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        if (result.values.all { it }) call.join(BuildConfig.TOKEN_SERVER)
        else call.notice = "Allow the camera and the microphone to join."
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Mute and camera off", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(
            form.passcode, { form.passcode = it }, label = { Text("Passcode (guest or host)") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(form.room, { form.room = it }, label = { Text("Room") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(form.name, { form.name = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Button(
            { permissions.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) },
            enabled = form.passcode.isNotBlank() && !call.busy,
        ) { Text("Join") }
        call.notice?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}

@Composable
private fun CallScreen(call: CallViewModel) {
    Column(Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding()) {
        Text(
            if (call.isHost) "${call.form.room} (host: long-press a tile)" else call.form.room,
            color = Color.White, modifier = Modifier.padding(12.dp),
        )
        LazyVerticalGrid(GridCells.Adaptive(160.dp), Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            items(call.tiles, key = { it.identity }) { tile ->
                TileView(tile, hostMenu = call.isHost && !tile.isLocal, onHostMute = { source, muted -> call.hostMute(tile.identity, source, muted) })
            }
        }
        call.notice?.let { Text(it, color = Color(0xFFFFD54F), modifier = Modifier.padding(horizontal = 12.dp)) }
        Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
            ControlButton(call.microphone) { call.toggle(TrackSource.MICROPHONE) }
            ControlButton(call.camera) { call.toggle(TrackSource.CAMERA) }
            Button(call::leave) { Text("Leave") }
        }
    }
}

/** Your own button. It reads the publication, so it also shows a mute the host made. */
@Composable
private fun ControlButton(state: ButtonState, onClick: () -> Unit) {
    Button(
        onClick,
        colors = if (state.muted) ButtonDefaults.buttonColors(containerColor = Color(0xFFB71C1C)) else ButtonDefaults.buttonColors(),
        modifier = Modifier.semantics { contentDescription = state.label },
    ) { Text(state.label, fontSize = 13.sp) }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TileView(tile: Tile, hostMenu: Boolean, onHostMute: (TrackSource, Boolean) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Box(
        Modifier.aspectRatio(3f / 4f).background(Color(0xFF263238))
            .combinedClickable(onClick = {}, onLongClick = { if (hostMenu) menu = true })
            .semantics(mergeDescendants = true) { contentDescription = tileDescription(tile) },
    ) {
        if (tile.video != null) VideoView(tile.video, Modifier.fillMaxSize(), mirror = tile.isLocal)
        else Text(initials(tile.name), color = Color.White, fontSize = 40.sp, modifier = Modifier.align(Alignment.Center))
        Row(Modifier.align(Alignment.BottomStart).background(Color(0x99000000)).padding(6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(if (tile.isLocal) "${tile.name} (you)" else tile.name, color = Color.White, fontSize = 13.sp)
            if (tile.microphoneOff) Text("mic off", color = Color(0xFFFF8A80), fontSize = 13.sp)
        }
        DropdownMenu(menu, { menu = false }) {
            DropdownMenuItem(text = { Text("Mute microphone") }, onClick = { onHostMute(TrackSource.MICROPHONE, true); menu = false })
            DropdownMenuItem(text = { Text("Allow microphone") }, onClick = { onHostMute(TrackSource.MICROPHONE, false); menu = false })
            DropdownMenuItem(text = { Text("Turn camera off") }, onClick = { onHostMute(TrackSource.CAMERA, true); menu = false })
            DropdownMenuItem(text = { Text("Allow camera") }, onClick = { onHostMute(TrackSource.CAMERA, false); menu = false })
        }
    }
}
