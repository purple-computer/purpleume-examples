package com.purpleume.examples.backgroundcall

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.purpleume.rtc.RoomForegroundService

class MainActivity : ComponentActivity() {
    // The SDK never asks for permissions. Ask before joining: the service's microphone and
    // camera types are only granted with these permissions, and only while the app is in front.
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        permissions.launch(permissionsToAsk(Build.VERSION.SDK_INT).toTypedArray())
        // For development: `adb shell am start ... --es room <room> --es name <name>` fills the form.
        val room = intent.getStringExtra("room") ?: "compose-demo"
        val name = intent.getStringExtra("name") ?: ""
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    Box(Modifier.safeDrawingPadding().padding(16.dp)) { App(room, name) }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        Log.i(TAG, "app in the foreground, service running ${RoomForegroundService.isRunning}")
    }

    override fun onStop() {
        Log.i(TAG, "app in the background, service running ${RoomForegroundService.isRunning}")
        super.onStop()
    }

    @Composable
    fun App(initialRoom: String, initialName: String) {
        val phase by CallHolder.phase.collectAsStateWithLifecycle()
        when (val p = phase) {
            Phase.Idle -> JoinScreen(null, initialRoom, initialName)
            is Phase.Ended -> JoinScreen(p.reason, initialRoom, initialName)
            Phase.Joining -> Text("Joining...")
            is Phase.InCall -> CallScreen(p)
        }
    }

    @Composable
    fun JoinScreen(error: String?, initialRoom: String, initialName: String) {
        var name by rememberSaveable { mutableStateOf(initialName) }
        var room by rememberSaveable { mutableStateOf(initialRoom) }
        var passcode by rememberSaveable { mutableStateOf("") }
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Background call", style = MaterialTheme.typography.headlineSmall)
            OutlinedTextField(name, { name = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(room, { room = it }, label = { Text("Room") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(
                passcode, { passcode = it }, label = { Text("Passcode") }, singleLine = true,
                visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = { CallHolder.join(this@MainActivity, name, room, passcode) },
                enabled = name.isNotBlank() && passcode.isNotEmpty(),
            ) { Text("Join") }
            if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
        }
    }

    @Composable
    fun CallScreen(phase: Phase.InCall) {
        val videos by CallHolder.videos.collectAsStateWithLifecycle()
        val types = serviceTypes(Build.VERSION.SDK_INT, granted(Manifest.permission.RECORD_AUDIO), granted(Manifest.permission.CAMERA))
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(notificationText(phase), style = MaterialTheme.typography.titleMedium)
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(videos, key = { it.track.sid }) { v ->
                    Column {
                        // The views go when the activity does; the tracks and the call stay in CallHolder.
                        VideoView(v.track, Modifier.width(150.dp).height(200.dp).background(Color.Black), mirror = v.isLocal)
                        Text(v.name, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
            Text(backgroundNote(types, Build.VERSION.SDK_INT))
            Text("Press Home: the call goes on, and the notification brings you back.", style = MaterialTheme.typography.bodySmall)
            Button(onClick = { CallHolder.leave(this@MainActivity) }) { Text("Leave") }
        }
    }

    private fun granted(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
}
