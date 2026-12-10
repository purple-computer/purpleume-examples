package com.purpleume.examples.moderationtiles

import android.Manifest
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle

class MainActivity : ComponentActivity() {
    private val vm: CallViewModel by viewModels()

    // The SDK never asks for permissions; without them publishCamera / publishMicrophone fail
    // with DEVICE_PERMISSION_DENIED and the app joins without that track.
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        permissions.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO))
        // For development: `adb shell am start ... --es room <room> --es name <name>` fills the form.
        val room = intent.getStringExtra("room") ?: "compose-demo"
        val name = intent.getStringExtra("name") ?: ""
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    Box(Modifier.safeDrawingPadding().padding(16.dp)) { App(vm, room, name) }
                }
            }
        }
    }
}

@Composable
fun App(vm: CallViewModel, initialRoom: String, initialName: String) {
    val screen by vm.screen.collectAsStateWithLifecycle()
    when (val s = screen) {
        is Screen.Join -> JoinScreen(s.error, initialRoom, initialName, vm::join)
        Screen.Joining -> Text("Joining...")
        Screen.InCall -> CallScreen(vm)
    }
}

@Composable
fun JoinScreen(error: String?, initialRoom: String, initialName: String, onJoin: (String, String, String) -> Unit) {
    var name by rememberSaveable { mutableStateOf(initialName) }
    var room by rememberSaveable { mutableStateOf(initialRoom) }
    var passcode by rememberSaveable { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Moderation tiles", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(name, { name = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(room, { room = it }, label = { Text("Room") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(
            passcode, { passcode = it }, label = { Text("Passcode") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
        )
        Button(onClick = { onJoin(name, room, passcode) }, enabled = name.isNotBlank() && passcode.isNotEmpty()) { Text("Join") }
        if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
    }
}

@Composable
fun CallScreen(vm: CallViewModel) {
    val tiles by vm.tiles.collectAsStateWithLifecycle()
    val log by vm.log.collectAsStateWithLifecycle()
    val status by vm.status.collectAsStateWithLifecycle()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LazyVerticalGrid(GridCells.Fixed(2), Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(tiles, key = { it.key }) { VideoTile(it) }
        }
        Text(status, style = MaterialTheme.typography.bodySmall)
        Text("Moderation events", style = MaterialTheme.typography.titleSmall)
        LazyColumn(Modifier.weight(0.5f)) {
            items(log.asReversed()) { Text(it, style = MaterialTheme.typography.bodySmall) }
        }
        OutlinedButton(onClick = vm::leave) { Text("Leave") }
    }
}

@Composable
fun VideoTile(tile: Tile) {
    Column {
        Box(Modifier.fillMaxWidth().aspectRatio(3f / 4f).background(Color.Black)) {
            // TextureViewRenderer: on Android 12+ the SDK's blur is a real blur; below, and for
            // blocked video, the SDK shows black and the card below says why.
            tile.track?.let { VideoView(it, Modifier.fillMaxSize(), mirror = tile.isLocal) }
            when (val o = tile.overlay) {
                is Overlay.Caption -> Text(
                    o.text, color = Color.White,
                    modifier = Modifier.align(Alignment.BottomStart).fillMaxWidth().background(Color(0x99000000)).padding(6.dp),
                )
                is Overlay.Card -> Column(Modifier.align(Alignment.Center).padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(o.title, color = Color.White, style = MaterialTheme.typography.titleSmall)
                    Text(o.detail, color = Color(0xFFDDDDDD), style = MaterialTheme.typography.bodySmall)
                }
                else -> Unit
            }
        }
        val badge = (tile.overlay as? Overlay.Badge)?.text
        Text(if (badge != null) "${tile.name} · $badge" else tile.name, style = MaterialTheme.typography.labelSmall)
    }
}
