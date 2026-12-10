// The join screen and the voice room in Compose. The room itself lives in
// VoiceRoomViewModel, so a rotation does not leave the call.
package com.purpleume.examples.voiceroom

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.ListItem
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
import androidx.compose.ui.Modifier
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
                    val vm: VoiceRoomViewModel = viewModel()
                    val ui by vm.ui.collectAsStateWithLifecycle()
                    if (ui.inRoom) VoiceRoomScreen(ui, vm) else JoinScreen(ui, vm)
                }
            }
        }
    }
}

@Composable
fun JoinScreen(ui: VoiceUi, vm: VoiceRoomViewModel) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var name by rememberSaveable { mutableStateOf("Android") }
    var room by rememberSaveable { mutableStateOf(BuildConfig.DEFAULT_ROOM) }
    var passcode by rememberSaveable { mutableStateOf("") }
    var denied by rememberSaveable { mutableStateOf(false) }

    // The microphone only (and, on Android 13+, the call notification). The
    // SDK never asks by itself.
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        denied = granted[Manifest.permission.RECORD_AUDIO] != true
        if (!denied) vm.join(passcode, room, name)
    }
    fun join() {
        val needed = buildList {
            add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }
        val missing = needed.filter { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) vm.join(passcode, room, name) else ask.launch(missing.toTypedArray())
    }

    Column(Modifier.safeDrawingPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Voice room", style = MaterialTheme.typography.headlineSmall)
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
        if (denied) Text("Allow the microphone to talk in the room.")
        if (ui.status.isNotEmpty()) Text(ui.status)
    }
}

@Composable
fun VoiceRoomScreen(ui: VoiceUi, vm: VoiceRoomViewModel) {
    BackHandler { vm.leave() }
    Column(Modifier.safeDrawingPadding().padding(16.dp)) {
        Text(ui.roomName, style = MaterialTheme.typography.headlineSmall)
        Text(ui.line)
        LazyColumn(Modifier.weight(1f)) {
            items(ui.members, key = { it.identity }) { m ->
                ListItem(headlineContent = { Text(m.name) }, supportingContent = { Text(m.label) })
            }
        }
        if (ui.status.isNotEmpty()) Text(ui.status)
        // Where the sound goes. The SDK picks Bluetooth, then a wired headset,
        // then the speaker by itself; the chips override it.
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ui.routes.forEach { r ->
                FilterChip(selected = r == ui.route, onClick = { vm.chooseRoute(r) }, label = { Text(routeLabel(r)) })
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            OutlinedButton(onClick = vm::toggleMic) { Text(if (ui.micMutedByMe) "Unmute" else "Mute") }
            Button(onClick = vm::leave) { Text("Leave") }
        }
    }
}
