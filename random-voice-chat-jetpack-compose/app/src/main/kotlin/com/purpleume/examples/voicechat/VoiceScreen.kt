package com.purpleume.examples.voicechat

import android.Manifest
import android.app.Application
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory

@Composable
fun RulesScreen(onAccept: () -> Unit) {
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
    ) {
        Text("Random voice", style = MaterialTheme.typography.headlineMedium)
        Text("You talk with a stranger, by voice only, under a random nickname. Be kind. Tap Report if someone is not.")
        Text("Replace this screen with your terms of use and the age check the law requires where you operate.")
        Button(onClick = onAccept) { Text("I agree") }
    }
}

@Composable
fun VoiceScreen() {
    val context = LocalContext.current
    val app = context.applicationContext as Application
    val vm: VoiceViewModel = viewModel(factory = viewModelFactory {
        initializer { VoiceViewModel(app, VoiceApi(BuildConfig.SERVER_URL, PrefsDeviceStore(app))) }
    })
    val state by vm.state.collectAsStateWithLifecycle()

    // Voice only: the microphone is all the app asks for (and, on Android 13
    // and later, the notification of the running call).
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted[Manifest.permission.RECORD_AUDIO] == true) vm.talk() else vm.microphoneDenied()
    }
    val wanted = buildList {
        add(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
    }.toTypedArray()

    Column(
        Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        when (state.phase) {
            Phase.IDLE -> Button(onClick = { permissions.launch(wanted) }) { Text("Talk") }
            Phase.SEARCHING -> {
                CircularProgressIndicator()
                Text("Looking for someone...")
            }
            Phase.TALKING -> {
                state.me?.let { Person(it) }
                state.stranger?.let { Person(it) } ?: Text("Connecting to the stranger...")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = vm::toggleMute) { Text(if (state.mutedByMe) "Unmute" else "Mute") }
                    Button(onClick = vm::next) { Text("Next") }
                    OutlinedButton(onClick = vm::report) { Text("Report") }
                }
            }
        }
        if (state.phase != Phase.IDLE) TextButton(onClick = { vm.stop() }) { Text("Stop") }
        if (state.note.isNotEmpty()) Text(state.note, textAlign = TextAlign.Center)
    }
}

@Composable
private fun Person(voice: Voice) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp).background(Color(colourValue(voice.colour)), CircleShape), contentAlignment = Alignment.Center) {
            Text(voice.name.take(1), color = Color.White)
        }
        Spacer(Modifier.width(12.dp))
        Column {
            Text(voice.name, style = MaterialTheme.typography.titleMedium)
            Text(if (voice.muted) "(muted)" else if (voice.hearing) "On the call" else "Joining...")
        }
    }
}
