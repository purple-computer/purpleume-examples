package com.example.deviceswitch

// Switching the camera and the audio output during a purpleUMe call, in
// Jetpack Compose.
//
// "Back camera / Front camera" calls localParticipant.switchCamera(). "Audio"
// lists room.audio.availableRoutes (earpiece, speaker, wired headset,
// Bluetooth) and calls room.audio.setRoute(). The SDK's AudioRouter does the
// AudioManager work: MODE_IN_COMMUNICATION, audio focus and
// setCommunicationDevice. The microphone follows the output.

import android.Manifest
import android.os.Bundle
import androidx.activity.ComponentActivity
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
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.purpleume.rtc.AudioRoute
import com.purpleume.rtc.AudioRouter
import com.purpleume.rtc.CameraFacing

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
        Text("Switch camera and audio", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(
            form.passcode, { form.passcode = it }, label = { Text("Passcode") }, singleLine = true,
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
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        val remote = call.remoteVideo
        if (remote != null) VideoView(remote, Modifier.fillMaxSize())
        else Text("Waiting for someone with a camera", color = Color.White, modifier = Modifier.align(Alignment.Center))
        // Mirror the self-view only for the front camera, as a mirror would.
        call.localVideo?.let {
            VideoView(it, Modifier.align(Alignment.TopEnd).safeDrawingPadding().padding(12.dp).size(120.dp, 160.dp), mirror = call.facing == CameraFacing.FRONT)
        }
        Column(Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            call.notice?.let { Text(it, color = Color.White, modifier = Modifier.padding(bottom = 8.dp)) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(call::flipCamera) { Text(cameraButton(call.facing)) }
                call.audio?.let { AudioButton(it, call::chooseOutput) }
                Button(call::leave) { Text("Leave") }
            }
        }
    }
}

/** "Audio: Speaker", and a menu of the outputs connected now. */
@Composable
private fun AudioButton(audio: AudioRouter, choose: (AudioRoute?) -> Unit) {
    val route by audio.route.collectAsState()
    val available by audio.availableRoutes.collectAsState()
    var open by remember { mutableStateOf(false) }
    Box {
        Button({ open = true }) { Text("Audio: ${label(route)}") }
        DropdownMenu(open, { open = false }) {
            for (choice in audioChoices(available, route)) {
                DropdownMenuItem(
                    text = { Text(if (choice.selected) "${choice.label} (in use)" else choice.label) },
                    onClick = { choose(choice.route); open = false },
                )
            }
            DropdownMenuItem(text = { Text("Automatic") }, onClick = { choose(null); open = false })
        }
    }
}
