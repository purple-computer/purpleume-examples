// A two-person video call in Jetpack Compose: a join screen, then the call.
// CallViewModel holds the room; the composables only draw its state.
package com.example.composecall

import android.Manifest
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) { App() }
            }
        }
    }
}

@Composable
fun App(vm: CallViewModel = viewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        when (state.phase) {
            Phase.IN_CALL -> CallScreen(
                state = state,
                onMicrophone = vm::toggleMicrophone,
                onCamera = vm::toggleCamera,
                onSwitchCamera = vm::switchCamera,
                onLeave = vm::leave,
            )
            else -> JoinScreen(state, onJoin = vm::join)
        }
    }
}

@Composable
private fun JoinScreen(state: CallUiState, onJoin: (String, String, String, Boolean, Boolean) -> Unit) {
    // rememberSaveable: what was typed survives a rotation.
    var passcode by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var room by rememberSaveable { mutableStateOf("") }

    // The SDK never shows a permission dialog: ask here, then join with what
    // the user allowed. Already granted permissions come back at once.
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        onJoin(
            passcode,
            name.trim(),
            room.trim(),
            granted[Manifest.permission.CAMERA] == true,
            granted[Manifest.permission.RECORD_AUDIO] == true,
        )
    }

    Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Video call", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(
            value = passcode,
            onValueChange = { passcode = it },
            label = { Text("Passcode") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth().testTag("passcode"),
        )
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            label = { Text("Your name") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("name"),
        )
        OutlinedTextField(
            value = room,
            onValueChange = { room = it },
            label = { Text("Room") },
            singleLine = true,
            isError = room.isNotEmpty() && !isValidRoomName(room.trim()),
            supportingText = { Text("Letters, digits, - and _. Both people type the same room.") },
            modifier = Modifier.fillMaxWidth().testTag("room"),
        )
        val joining = state.phase == Phase.JOINING
        Button(
            onClick = { permissions.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) },
            enabled = !joining && passcode.isNotEmpty() && name.isNotBlank() && isValidRoomName(room.trim()),
            modifier = Modifier.fillMaxWidth(),
        ) { Text("Join") }
        if (joining) CircularProgressIndicator()
        state.status?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}
