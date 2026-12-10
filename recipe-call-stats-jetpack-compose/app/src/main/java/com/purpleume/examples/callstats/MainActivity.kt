// The join screen and the call screen: the other person's video, yours in a
// corner, and the stats panel behind the Stats button.
package com.purpleume.examples.callstats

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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel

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
        Text("Call stats", style = MaterialTheme.typography.headlineSmall)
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
        Text(ui.roomName, style = MaterialTheme.typography.titleLarge)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            VideoTile(ui.remoteVideo, Modifier.fillMaxSize())
            if (ui.remoteVideo == null) Text("Waiting for someone to join", color = Color.White, modifier = Modifier.align(Alignment.Center))
            VideoTile(ui.myVideo, Modifier.align(Alignment.BottomEnd).padding(8.dp).size(96.dp, 128.dp), mirror = true)
            if (ui.panelOpen) StatsPanel(ui, onCopy = { copy(context, vm.diagnostics()) }, modifier = Modifier.align(Alignment.TopStart).padding(8.dp))
        }
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = vm::togglePanel) { Text(if (ui.panelOpen) "Hide stats" else "Stats") }
            Button(onClick = vm::leave) { Text("Leave") }
        }
    }
}

/** The numbers over the video. A value turns red above 300 ms of round trip or 3 % of loss. */
@Composable
fun StatsPanel(ui: CallUi, onCopy: () -> Unit, modifier: Modifier = Modifier) {
    val s = ui.latest
    Column(modifier.background(Color(0xCC000000)).padding(10.dp).width(220.dp)) {
        StatRow("Round trip", formatRtt(s?.rttMs), rttHigh(s?.rttMs))
        StatRow("Packet loss", formatLoss(s?.packetLoss), lossHigh(s?.packetLoss))
        StatRow("Sending", s?.let { formatKbps(it.bitrateUp) } ?: "-")
        StatRow("Receiving", s?.let { formatKbps(it.bitrateDown) } ?: "-")
        StatRow("Path", formatPath(s?.connectionType))
        StatRow("Node", ui.via.ifEmpty { "-" })
        StatRow("Quality", ui.quality.ifEmpty { "-" })
        Sparkline(ui.rttSeries, Modifier.fillMaxWidth().height(36.dp).padding(top = 6.dp))
        TextButton(onClick = onCopy) { Text("Copy diagnostics") }
    }
}

@Composable
fun StatRow(label: String, value: String, high: Boolean = false) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, color = Color.White, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
        Text(value, color = if (high) Color(0xFFFF6E6E) else Color.White, style = MaterialTheme.typography.bodySmall)
    }
}

/** The round trips of the last minute as a line. */
@Composable
fun Sparkline(values: List<Double>, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        if (values.size < 2) return@Canvas
        val top = maxOf(values.max(), 1.0)
        val step = size.width / (values.size - 1)
        values.zipWithNext().forEachIndexed { i, (a, b) ->
            drawLine(
                color = Color(0xFF80CBC4),
                start = Offset(i * step, size.height * (1 - (a / top).toFloat())),
                end = Offset((i + 1) * step, size.height * (1 - (b / top).toFloat())),
                strokeWidth = 3f,
            )
        }
    }
}

private fun copy(context: Context, text: String) {
    val clipboard = context.getSystemService(ClipboardManager::class.java)
    clipboard.setPrimaryClip(ClipData.newPlainText("Call diagnostics", text))
}
