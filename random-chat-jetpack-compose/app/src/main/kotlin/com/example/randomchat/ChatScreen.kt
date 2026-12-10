// The call: the other person large, you in a corner, the chat under the
// video, and the buttons. Each video embeds the SDK's renderer with
// AndroidView.
package com.example.randomchat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.purpleume.rtc.TextureViewRenderer
import com.purpleume.rtc.Track

@Composable
fun ColumnScope.ChatScreen(
    state: ChatUiState,
    onStart: () -> Unit,
    onNext: () -> Unit,
    onReport: () -> Unit,
    onStop: () -> Unit,
    onSend: (String) -> Unit,
) {
    val inRoom = state.phase == Phase.CONNECTING || state.phase == Phase.TALKING
    Box(Modifier.weight(1f).fillMaxWidth().background(Color.Black)) {
        if (inRoom) {
            Video(state.peerVideo, mirror = false, Modifier.fillMaxSize())
            state.peerNotice?.let { Notice(it, Modifier.align(Alignment.TopCenter)) }
            Box(Modifier.align(Alignment.BottomEnd).padding(12.dp).size(110.dp, 150.dp).background(Color.DarkGray)) {
                Video(state.myVideo, mirror = true, Modifier.fillMaxSize())
                state.myNotice?.let { Notice(it, Modifier.align(Alignment.TopCenter)) }
            }
        } else if (state.phase == Phase.SEARCHING) {
            CircularProgressIndicator(Modifier.align(Alignment.Center))
        }
    }
    Text(state.status, Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
    if (inRoom) Chat(state.lines, state.canSend, onSend)
    Row(
        Modifier.fillMaxWidth().padding(8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        when (state.phase) {
            Phase.IDLE -> Button(onClick = onStart) { Text("Start") }
            Phase.SEARCHING -> OutlinedButton(onClick = onStop) { Text("Stop") }
            Phase.CONNECTING, Phase.TALKING -> {
                Button(onClick = onNext) { Text("Next") }
                OutlinedButton(onClick = onReport, enabled = state.phase == Phase.TALKING) { Text("Report") }
                OutlinedButton(onClick = onStop) { Text("Stop") }
            }
            Phase.BANNED -> Unit
        }
    }
}

/** One video. A new track means a new renderer; onRelease detaches the old one. */
@Composable
private fun Video(track: Track?, mirror: Boolean, modifier: Modifier) {
    if (track == null) return
    key(track) {
        AndroidView(
            factory = { context ->
                TextureViewRenderer(context).also { renderer ->
                    renderer.setMirror(mirror)
                    track.attach(renderer)
                }
            },
            onRelease = { renderer ->
                track.detach(renderer)
                renderer.release()
            },
            modifier = modifier,
        )
    }
}

@Composable
private fun Notice(text: String, modifier: Modifier) {
    Text(text, color = Color.White, modifier = modifier.padding(8.dp).background(Color(0xDD000000)).padding(6.dp))
}

@Composable
private fun Chat(lines: List<ChatLine>, canSend: Boolean, onSend: (String) -> Unit) {
    val list = rememberLazyListState()
    LaunchedEffect(lines.size) { if (lines.isNotEmpty()) list.animateScrollToItem(lines.size - 1) }
    LazyColumn(Modifier.fillMaxWidth().height(96.dp).padding(horizontal = 12.dp), state = list) {
        items(lines) { line -> Text((if (line.mine) "You: " else "Them: ") + line.text) }
    }
    var typed by rememberSaveable { mutableStateOf("") }
    val send = {
        onSend(typed)
        typed = ""
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = typed,
            onValueChange = { typed = it.take(MAX_LINE) },
            placeholder = { Text("Type a message") },
            singleLine = true,
            enabled = canSend,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
            keyboardActions = KeyboardActions(onSend = { send() }),
            modifier = Modifier.weight(1f),
        )
        TextButton(onClick = send, enabled = canSend && typed.isNotBlank()) { Text("Send") }
    }
}
