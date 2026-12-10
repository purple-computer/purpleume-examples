// Video calls between matches in a Jetpack Compose dating app: ringing,
// Accept and Decline, the call with Hang up and Report. The server in
// server/ decides who may call whom and mints the tokens; purpleUMe checks
// every video and blurs or hides what it flags.
package com.example.datingcall

import android.Manifest
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    Column(Modifier.fillMaxSize().safeDrawingPadding()) { App() }
                }
            }
        }
    }
}

@Composable
fun ColumnScope.App(vm: PhoneViewModel = viewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val me = state.me
    if (me == null) {
        SignInScreen(state.note, vm::signIn)
        return
    }

    // Ask the server about calls once a second while the app is on screen:
    // that is how a call rings here, and how the server knows you are still
    // there. In your app, a push notification (FCM) from your backend can
    // wake the phone for the ringing instead.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                vm.poll()
                delay(1_000)
            }
        }
    }

    // Ask for the camera and the microphone before the call starts, so the
    // call can publish at once. The SDK never asks by itself.
    var afterPermission by remember { mutableStateOf<(() -> Unit)?>(null) }
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        afterPermission?.invoke()
        afterPermission = null
    }
    val withPermissions = { then: () -> Unit ->
        afterPermission = then
        permissions.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO))
    }

    Text("Signed in as ${me.name}", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(12.dp))
    if (state.note.isNotEmpty()) Text(state.note, modifier = Modifier.padding(horizontal = 12.dp))
    val call = state.call
    when (screenFor(call)) {
        Screen.MATCHES -> state.matches.forEach { m ->
            ListItem(
                headlineContent = { Text(m.name) },
                trailingContent = { Button(onClick = { withPermissions { vm.ring(m) } }) { Text("Video call") } },
            )
        }
        Screen.INCOMING -> Ringing("${call!!.peer.name} is calling") {
            Button(onClick = { withPermissions { vm.accept(call) } }) { Text("Accept") }
            OutlinedButton(onClick = { vm.end(call) }) { Text("Decline") }
        }
        Screen.OUTGOING -> Ringing("Calling ${call!!.peer.name}...") {
            OutlinedButton(onClick = { vm.end(call) }) { Text("Cancel") }
        }
        Screen.IN_CALL -> CallScreen(
            state = state,
            onMicrophone = { vm.toggle(com.purpleume.rtc.TrackSource.MICROPHONE) },
            onCamera = { vm.toggle(com.purpleume.rtc.TrackSource.CAMERA) },
            onHangUp = { vm.end(call!!) },
            onReport = { vm.report(call!!) },
        )
    }
}

/** A stand-in for your sign-in: be Alex or Sam (see server/lib/users.ts). */
@Composable
private fun SignInScreen(note: String, onSignIn: (String) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Dating call", style = MaterialTheme.typography.headlineSmall)
        Text("Sign in as one person here, and as the other on a second device.")
        Button(onClick = { onSignIn("alex") }, modifier = Modifier.fillMaxWidth()) { Text("Sign in as Alex") }
        Button(onClick = { onSignIn("sam") }, modifier = Modifier.fillMaxWidth()) { Text("Sign in as Sam") }
        if (note.isNotEmpty()) Text(note, color = MaterialTheme.colorScheme.error)
    }
}

@Composable
private fun ColumnScope.Ringing(title: String, actions: @Composable () -> Unit) {
    Column(
        Modifier.weight(1f).fillMaxWidth(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(title, style = MaterialTheme.typography.headlineSmall)
        Row(Modifier.padding(24.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) { actions() }
    }
}
