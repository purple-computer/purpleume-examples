package com.example.screenshare

// Sharing the phone's screen into a purpleUMe room, from Jetpack Compose.
//
// "Share screen" opens the system consent dialog
// (ScreenShare.createPermissionIntent) and hands its result to
// localParticipant.publishScreen(). The SDK runs the capture in its own
// foreground service of type mediaProjection, with a notification, and stops
// it when the screen track is unpublished: by "Stop sharing", or from the
// system's cast chip. The others see a video track with source "screen".

import android.Manifest
import android.app.Activity
import android.os.Build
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.Composable
import androidx.lifecycle.viewmodel.compose.viewModel
import com.purpleume.rtc.ScreenShare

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
    // The microphone, and on Android 13+ the notifications, so that the
    // "sharing your screen" notification is visible. Capture works without it.
    val asks = buildList {
        add(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
    }.toTypedArray()
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        if (result[Manifest.permission.RECORD_AUDIO] == true) call.join(BuildConfig.TOKEN_SERVER)
        else call.notice = "Allow the microphone to join."
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Share the screen", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(
            form.passcode, { form.passcode = it }, label = { Text("Passcode") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(form.room, { form.room = it }, label = { Text("Room") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(form.name, { form.name = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Button({ permissions.launch(asks) }, enabled = form.passcode.isNotBlank() && !call.busy) { Text("Join") }
        call.notice?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}

@Composable
private fun CallScreen(call: CallViewModel) {
    val context = LocalContext.current
    // The system dialog "Start recording or casting with ...". Its result goes to publishScreen.
    val consent = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        call.onConsent(result.resultCode == Activity.RESULT_OK, result.data)
    }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        val remote = call.remoteVideo
        if (remote != null) VideoView(remote, Modifier.fillMaxSize())
        else Text(
            if (call.share == Share.SHARING) "You are sharing your screen. Switch to another app to show it." else "Waiting for someone with video",
            color = Color.White, modifier = Modifier.align(Alignment.Center).padding(24.dp),
        )
        Column(Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            call.notice?.let { Text(it, color = Color(0xFFFFD54F), modifier = Modifier.padding(bottom = 8.dp)) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        if (call.share == Share.SHARING) call.stopSharing()
                        else {
                            call.asking()
                            consent.launch(ScreenShare.createPermissionIntent(context))
                        }
                    },
                    enabled = call.share == Share.IDLE || call.share == Share.SHARING,
                ) { Text(buttonLabel(call.share)) }
                Button(call::leave) { Text("Leave") }
            }
        }
    }
}
