package com.purpleume.examples.audiorooms

import android.Manifest
import android.app.Application
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory

/** One talk, for the host, a speaker or a listener. */
@Composable
fun TalkScreen(api: TalksApi, args: TalkArgs, onLeave: () -> Unit) {
    val app = LocalContext.current.applicationContext as Application
    val vm: TalkViewModel = viewModel(
        key = "${args.talkId}/${args.session}",
        factory = viewModelFactory { initializer { TalkViewModel(app, api, args) } },
    )
    val state by vm.state.collectAsStateWithLifecycle()
    val activity = LocalActivity.current
    // Leaving the screen leaves the talk; a rotation does not.
    DisposableEffect(vm) {
        onDispose { if (activity?.isChangingConfigurations != true) vm.leave() }
    }

    // Listeners are asked for the microphone only when they go on the stage.
    val microphone = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) vm.joinStage() else vm.micPermissionDenied()
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().safeDrawingPadding().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { Text(args.topic ?: "Talk", style = MaterialTheme.typography.headlineSmall) }
        if (state.connected) {
            item { Text(if (state.role == Role.HOST) "You are the host." else "You are a ${state.role.name.lowercase()}.") }
        }
        state.invite?.let {
            item {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        Text("The host invites you to the stage.")
                        Button(onClick = { microphone.launch(Manifest.permission.RECORD_AUDIO) }) { Text("Join the stage") }
                    }
                }
            }
        }
        item {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (state.connected && state.role != Role.LISTENER) {
                    OutlinedButton(onClick = vm::toggleMute) { Text(if (state.micMuted) "Unmute" else "Mute") }
                }
                if (state.connected && state.role == Role.LISTENER) {
                    OutlinedButton(enabled = state.canMessage, onClick = vm::toggleHand) {
                        Text(if (state.handUp) "Lower hand" else "Raise hand")
                    }
                }
                FilledTonalButton(onClick = onLeave) { Text("Leave") }
            }
        }
        if (state.micMutedByServer) item { Text("The host muted your microphone.") }
        if (state.status.isNotEmpty()) item { Text(state.status) }

        item { HorizontalDivider() }
        item { Text("On the stage", style = MaterialTheme.typography.titleMedium) }
        items(state.stage, key = { "s-" + it.identity }) { p ->
            ListItem(
                headlineContent = { Text(p.name) },
                supportingContent = { Text(if (p.micMuted) "Muted" else "Speaking") },
                trailingContent = if (args.isHost && !p.isLocal) {
                    {
                        FlowRow {
                            TextButton(onClick = { vm.hostAction("mute", p.identity, muted = !p.micMuted) }) {
                                Text(if (p.micMuted) "Unmute" else "Mute")
                            }
                            TextButton(onClick = { vm.hostAction("audience", p.identity) }) { Text("To audience") }
                        }
                    }
                } else null,
            )
        }

        item { Text("In the audience (${state.audience.size})", style = MaterialTheme.typography.titleMedium) }
        if (args.isHost && state.hands.isNotEmpty()) {
            item { Text("Raised hands: ${state.hands.size}") }
        }
        val raised = state.hands.map(Hand::identity)
        // The host sees the raised hands first, oldest first.
        items(state.audience.sortedBy { raised.indexOf(it.identity).let { i -> if (i < 0) Int.MAX_VALUE else i } }, key = { "a-" + it.identity }) { p ->
            ListItem(
                headlineContent = { Text(p.name) },
                supportingContent = if (p.identity in raised) { { Text("Hand raised") } } else null,
                trailingContent = if (args.isHost && !p.isLocal) {
                    {
                        FlowRow {
                            TextButton(onClick = { vm.hostAction("invite", p.identity) }) { Text("Invite") }
                            TextButton(onClick = { vm.hostAction("remove", p.identity, ban = false) }) { Text("Remove") }
                            TextButton(onClick = { vm.hostAction("remove", p.identity, ban = true) }) { Text("Ban") }
                        }
                    }
                } else null,
            )
        }
    }
}
