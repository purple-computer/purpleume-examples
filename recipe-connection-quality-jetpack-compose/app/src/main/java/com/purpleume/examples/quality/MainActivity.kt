// The join screen and the call screen: a tile per participant with signal
// bars on top, the Reconnecting overlay on your tile, and the suggestion to
// turn the camera off when your connection stays weak.
package com.purpleume.examples.quality

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.purpleume.rtc.ConnectionQuality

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
        Text("Connection quality", style = MaterialTheme.typography.headlineSmall)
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
    }
}

@Composable
fun CallScreen(ui: CallUi, vm: CallViewModel) {
    val context = LocalContext.current
    BackHandler { vm.leave() }
    Column(Modifier.safeDrawingPadding().padding(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(ui.roomName, style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
            Bars(ui.myQuality)
        }
        Text(describeQuality(ui.myQuality, isYou = true), style = MaterialTheme.typography.bodySmall)
        LazyVerticalGrid(GridCells.Fixed(2), Modifier.weight(1f).padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(ui.tiles, key = { it.identity }) { tile ->
                Column {
                    Box(Modifier.fillMaxWidth().aspectRatio(3f / 4f)) {
                        VideoTile(tile.video, Modifier.fillMaxSize(), mirror = tile.isYou)
                        Bars(tile.quality, Modifier.align(Alignment.TopEnd).padding(6.dp))
                        if (tile.isYou && ui.reconnectAttempt != null) {
                            Box(Modifier.fillMaxSize().background(Color(0xAA000000)), contentAlignment = Alignment.Center) {
                                Text("Reconnecting (attempt ${ui.reconnectAttempt})", color = Color.White)
                            }
                        }
                    }
                    Text(tile.name, style = MaterialTheme.typography.labelLarge)
                    Text(describeQuality(tile.quality, tile.isYou), style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        if (ui.suggestCameraOff) {
            Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Column(Modifier.padding(12.dp)) {
                    Text("Your connection has been weak for 20 seconds. Turn your camera off so your voice keeps going?")
                    Row {
                        TextButton(onClick = { vm.setCamera(false) }) { Text("Turn camera off") }
                        TextButton(onClick = vm::dismissSuggestion) { Text("Not now") }
                    }
                }
            }
        }
        if (ui.status.isNotEmpty()) Text(ui.status)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { vm.setCamera(!ui.cameraOn) }) { Text(if (ui.cameraOn) "Camera off" else "Camera on") }
            OutlinedButton(onClick = { copy(context, vm.qualityReport()) }) { Text("Copy log (${ui.logSize})") }
            Button(onClick = vm::leave) { Text("Leave") }
        }
    }
}

/** Three bars, filled up to [barsFor]. Read out as the quality's name. */
@Composable
fun Bars(q: ConnectionQuality, modifier: Modifier = Modifier) {
    val filled = barsFor(q)
    val color = if (isWeak(q)) Color(0xFFD32F2F) else Color(0xFF2E7D32)
    Canvas(modifier.background(Color(0x99000000)).padding(3.dp).size(24.dp, 18.dp).semantics { contentDescription = "Connection ${q.value}" }) {
        val w = size.width / 4
        for (i in 0 until 3) {
            val h = size.height * (i + 1) / 3
            drawRect(
                color = if (i < filled) color else Color(0x66FFFFFF),
                topLeft = Offset(i * (w + w / 2), size.height - h),
                size = Size(w, h),
            )
        }
    }
}

private fun copy(context: Context, text: String) {
    val clipboard = context.getSystemService(ClipboardManager::class.java)
    clipboard.setPrimaryClip(ClipData.newPlainText("Connection quality", text))
}
