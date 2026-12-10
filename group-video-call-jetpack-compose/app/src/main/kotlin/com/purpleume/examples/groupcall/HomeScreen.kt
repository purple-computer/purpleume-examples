package com.purpleume.examples.groupcall

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/** The meeting id and your name; for the host, the passcode and New meeting. */
@Composable
fun HomeScreen(api: MeetingApi, onJoined: (Attendee) -> Unit) {
    val scope = rememberCoroutineScope()
    @Suppress("DEPRECATION") val clipboard = LocalClipboardManager.current
    var meetingId by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var passcode by rememberSaveable { mutableStateOf("") }
    var status by remember { mutableStateOf("") }

    // The SDK never asks for permissions: the camera and the microphone before
    // joining, and on Android 13+ the notification of a screen share.
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        scope.launch {
            try {
                onJoined(api.join(meetingId, name.trim()))
            } catch (e: ApiException) {
                status = e.message ?: ""
            }
        }
    }

    Column(
        Modifier.fillMaxSize().safeDrawingPadding().padding(16.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("Join a meeting", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(meetingId, { meetingId = it }, label = { Text("Meeting id") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(name, { name = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Button(
            enabled = meetingId.isNotBlank() && name.isNotBlank(),
            onClick = {
                status = ""
                permissions.launch(
                    buildList {
                        add(Manifest.permission.CAMERA)
                        add(Manifest.permission.RECORD_AUDIO)
                        if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
                    }.toTypedArray(),
                )
            },
        ) { Text("Join") }
        HorizontalDivider(Modifier.padding(vertical = 8.dp))
        Text("Host", style = MaterialTheme.typography.titleMedium)
        OutlinedTextField(
            passcode, { passcode = it }, label = { Text("Host passcode") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
        )
        OutlinedButton(
            enabled = passcode.isNotEmpty(),
            onClick = {
                scope.launch {
                    try {
                        meetingId = api.newMeeting(passcode)
                        clipboard.setText(AnnotatedString(meetingId))
                        status = "New meeting. The id is copied: send it around, then join."
                    } catch (e: ApiException) {
                        status = e.message ?: ""
                    }
                }
            },
        ) { Text("New meeting") }
        if (status.isNotEmpty()) Text(status)
    }
}
