package com.purpleume.examples.audiorooms

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/** The live talks with a name to listen with; for the host, a topic and the passcode. */
@Composable
fun HomeScreen(api: TalksApi, onOpen: (TalkArgs) -> Unit) {
    val scope = rememberCoroutineScope()
    var talks by remember { mutableStateOf<List<LiveTalk>>(emptyList()) }
    var name by rememberSaveable { mutableStateOf("") }
    var topic by rememberSaveable { mutableStateOf("") }
    var passcode by rememberSaveable { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var pending by remember { mutableStateOf<(suspend () -> TalkArgs)?>(null) }

    fun load() = scope.launch {
        status = ""
        talks = try { api.liveTalks() } catch (e: ApiException) { status = e.message ?: ""; emptyList() }
    }
    LaunchedEffect(Unit) { load() }

    // The SDK never asks for permissions. The host needs the microphone to
    // speak; the notification of a running talk needs POST_NOTIFICATIONS on 13+.
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val open = pending ?: return@rememberLauncherForActivityResult
        pending = null
        if (granted[Manifest.permission.RECORD_AUDIO] == false) {
            status = "Allow the microphone to host a talk."
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            try { onOpen(open()) } catch (e: ApiException) { status = e.message ?: "" }
        }
    }
    fun ask(withMicrophone: Boolean, open: suspend () -> TalkArgs) {
        pending = open
        val wanted = buildList {
            if (withMicrophone) add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (wanted.isEmpty()) permissions.launch(arrayOf()) else permissions.launch(wanted.toTypedArray())
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().safeDrawingPadding().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { Text("Live talks", style = MaterialTheme.typography.headlineSmall) }
        item {
            OutlinedTextField(name, { name = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        }
        item { OutlinedButton(onClick = { load() }) { Text("Refresh") } }
        if (talks.isEmpty()) item { Text("No live talks right now.") }
        items(talks, key = { it.id }) { talk ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp)) {
                    Text(talk.topic, style = MaterialTheme.typography.titleMedium)
                    Text("On the stage: ${talk.speakers.joinToString()}")
                    Text("${talk.listeners} listening")
                    Button(
                        enabled = name.isNotBlank(),
                        onClick = { ask(withMicrophone = false) { TalkArgs(talk.id, api.listen(talk.id, name.trim())) } },
                    ) { Text("Listen") }
                }
            }
        }
        item { HorizontalDivider(Modifier.padding(vertical = 8.dp)) }
        item { Text("Host a talk", style = MaterialTheme.typography.titleMedium) }
        item { OutlinedTextField(topic, { topic = it }, label = { Text("Topic") }, singleLine = true, modifier = Modifier.fillMaxWidth()) }
        item {
            OutlinedTextField(
                passcode, { passcode = it }, label = { Text("Host passcode") }, singleLine = true,
                visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth(),
            )
        }
        item {
            Row {
                Button(
                    enabled = topic.isNotBlank() && passcode.isNotEmpty(),
                    onClick = {
                        ask(withMicrophone = true) {
                            val host = api.hostSignIn(passcode)
                            TalkArgs(api.newTalk(host), host, topic.trim())
                        }
                    },
                ) { Text("Start a talk") }
            }
        }
        if (status.isNotEmpty()) item { Text(status, color = MaterialTheme.colorScheme.error) }
    }
}
