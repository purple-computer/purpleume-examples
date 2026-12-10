// The join screen with the end of the last call, and the call screen with
// the reconnecting banner.
package com.purpleume.examples.reconnect

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.purpleume.rtc.RoomState

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    val vm: CallViewModel = viewModel()
                    val ui by vm.ui.collectAsStateWithLifecycle()
                    if (ui.inCall) CallScreen(ui, vm) else JoinScreen(ui, vm)
                }
            }
        }
    }
}

@Composable
fun JoinScreen(ui: CallUi, vm: CallViewModel) {
    val context = LocalContext.current
    var name by rememberSaveable { mutableStateOf("Android") }
    var room by rememberSaveable { mutableStateOf(BuildConfig.DEFAULT_ROOM) }
    var passcode by rememberSaveable { mutableStateOf("") }
    var denied by rememberSaveable { mutableStateOf(false) }
    val needed = arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        denied = granted.values.any { !it }
        if (!denied) vm.join(passcode, room, name)
    }
    fun join() {
        val missing = needed.filter { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) vm.join(passcode, room, name) else ask.launch(missing.toTypedArray())
    }
    Column(Modifier.safeDrawingPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Reconnection", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(name, { name = it }, Modifier.fillMaxWidth(), label = { Text("Your name") }, singleLine = true)
        OutlinedTextField(room, { room = it }, Modifier.fillMaxWidth(), label = { Text("Room") }, singleLine = true)
        OutlinedTextField(
            passcode, { passcode = it }, Modifier.fillMaxWidth(),
            label = { Text("Passcode (CALL_PASSCODE of the server)") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        )
        Button(onClick = ::join, enabled = !ui.busy, modifier = Modifier.fillMaxWidth()) { Text("Join") }
        if (denied) Text("Allow the camera and the microphone to join the call.")
        if (ui.status.isNotEmpty()) Text(ui.status)
        ui.end?.let { end -> EndCard(end, onRejoin = vm::rejoin) }
    }
}

@Composable
fun EndCard(end: EndScreen, onRejoin: () -> Unit) {
    val context = LocalContext.current
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp)) {
            Text(end.title, style = MaterialTheme.typography.titleMedium)
            if (end.body.isNotEmpty()) Text(end.body)
            Row {
                if (end.canRejoin) TextButton(onClick = onRejoin) { Text("Rejoin") }
                if (end.networkTest) {
                    TextButton(onClick = {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://purpleume.com/network-test/")))
                    }) { Text("Network test") }
                }
            }
        }
    }
}

@Composable
fun CallScreen(ui: CallUi, vm: CallViewModel) {
    BackHandler { vm.leave() }
    val reconnecting = ui.state == RoomState.RECONNECTING
    Column(Modifier.safeDrawingPadding().padding(8.dp)) {
        Text(ui.roomName, style = MaterialTheme.typography.titleLarge)
        if (ui.banner.isNotEmpty()) {
            Text(
                ui.banner,
                color = Color.White,
                modifier = Modifier.fillMaxWidth().background(if (reconnecting) Color(0xFFB26A00) else Color(0xFF2E7D32)).padding(8.dp),
            )
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            VideoTile(ui.remoteVideo, Modifier.fillMaxSize())
            if (ui.remoteVideo == null) Text("Waiting for someone to join", color = Color.White, modifier = Modifier.align(Alignment.Center))
            VideoTile(ui.myVideo, Modifier.align(Alignment.BottomEnd).padding(8.dp).size(96.dp, 128.dp), mirror = true)
            // Dimmed while the SDK reconnects: the picture may be frozen. A layer
            // on top, because a SurfaceView ignores alpha.
            if (reconnecting) Box(Modifier.fillMaxSize().background(Color(0x99000000)))
        }
        if (ui.status.isNotEmpty()) Text(ui.status)
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("State: ${ui.state.value}", modifier = Modifier.weight(1f).align(Alignment.CenterVertically))
            Button(onClick = vm::leave) { Text("Leave") }
        }
    }
}
