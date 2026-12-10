// Random video chat in Jetpack Compose: strangers are paired one to one, with
// Next, Report and a text chat. The server in server/ does the matching, the
// tokens, the reports and the moderation webhook; purpleUMe checks every video
// and blurs or hides what it flags.
package com.example.randomchat

import android.Manifest
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel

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
fun ColumnScope.App(vm: ChatViewModel = viewModel()) {
    // The rules come first; saved, so a rotation does not ask again.
    var accepted by rememberSaveable { mutableStateOf(false) }
    if (!accepted) {
        RulesScreen(onContinue = { accepted = true })
        return
    }
    val state by vm.state.collectAsStateWithLifecycle()
    // The SDK never shows a permission dialog: ask before the first search.
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        vm.start(camera = granted[Manifest.permission.CAMERA] == true, microphone = granted[Manifest.permission.RECORD_AUDIO] == true)
    }
    ChatScreen(
        state = state,
        onStart = { permissions.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) },
        onNext = { vm.next() },
        onReport = vm::report,
        onStop = { vm.stop() },
        onSend = vm::send,
    )
}

/** A placeholder for your own terms and age check (see the README). */
@Composable
private fun RulesScreen(onContinue: () -> Unit) {
    var adult by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("Random chat", style = MaterialTheme.typography.headlineSmall)
        Text(
            "You will be paired with a stranger for a video call. Video is checked by moderation. " +
                "Press Report if someone breaks the rules: they are removed and kept out for a day.",
        )
        Row(Modifier.clickable { adult = !adult }, verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = adult, onCheckedChange = { adult = it })
            Text("I am an adult and I accept the rules")
        }
        Button(onClick = onContinue, enabled = adult) { Text("Continue") }
    }
}
