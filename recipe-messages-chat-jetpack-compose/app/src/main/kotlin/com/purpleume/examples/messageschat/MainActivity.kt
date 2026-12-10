package com.purpleume.examples.messageschat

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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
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
                    Box(Modifier.safeDrawingPadding().imePadding().padding(16.dp)) { App(vm, room, name) }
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
        Text("Call chat", style = MaterialTheme.typography.headlineSmall)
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
    val lines by vm.lines.collectAsStateWithLifecycle()
    val videos by vm.videos.collectAsStateWithLifecycle()
    val state by vm.messagesState.collectAsStateWithLifecycle()
    val allowed by vm.allowed.collectAsStateWithLifecycle()
    var draft by rememberSaveable { mutableStateOf("") }
    val list = rememberLazyListState()
    // Follow the newest line.
    LaunchedEffect(lines.size) { if (lines.isNotEmpty()) list.animateScrollToItem(lines.lastIndex) }
    val submit = { if (vm.send(draft)) draft = "" }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(videos, key = { it.track.sid }) { v ->
                Column {
                    VideoView(v.track, Modifier.width(120.dp).height(160.dp).background(Color.Black), mirror = v.isLocal)
                    Text(v.name, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list) {
            // A stable key per line: a new line does not redraw the others.
            items(lines, key = { it.id }) { ChatRow(it) }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                draft, { draft = it },
                placeholder = { Text(composerHint(state, allowed)) },
                enabled = canSend(state, allowed),
                isError = draft.isNotEmpty() && draftError(draft) != null,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { submit() }),
                modifier = Modifier.weight(1f),
            )
            Button(onClick = submit, enabled = canSend(state, allowed) && draftError(draft) == null) { Text("Send") }
        }
        OutlinedButton(onClick = vm::leave) { Text("Leave") }
    }
}

@Composable
fun ChatRow(line: ChatLine) {
    val status = when (line.status) {
        LineStatus.SENDING -> " · sending"
        LineStatus.FAILED -> " · not sent"
        else -> ""
    }
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text("${line.from} · ${timeOf(line.at)}$status", style = MaterialTheme.typography.labelSmall,
            color = if (line.status == LineStatus.FAILED) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
        Text(line.text)
    }
}
