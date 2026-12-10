package com.example.cameramicpermissions

// Camera and microphone permissions in Jetpack Compose, before a purpleUMe call.
//
// The gate screen asks for CAMERA and RECORD_AUDIO, explains after a refusal,
// offers the microphone only when the camera is refused, sends the person to
// the system settings when Android will not ask again, and checks again when
// they come back (LifecycleResumeEffect). The token allows only what was
// allowed. The decisions are in PermissionGate.kt.

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    val call: CallViewModel = viewModel()
                    if (call.inCall) CallScreen(call) else GateScreen(call)
                }
            }
        }
    }
}

private val PERMISSIONS = mapOf(CAMERA to Manifest.permission.CAMERA, MICROPHONE to Manifest.permission.RECORD_AUDIO)

/** The system's answer for one permission, with what the app remembers of earlier refusals. */
private fun Activity.answer(permission: String): Answer = answerOf(
    granted = ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED,
    showRationale = ActivityCompat.shouldShowRequestPermissionRationale(this, permission),
    refusedForGood = getSharedPreferences("permissions", Context.MODE_PRIVATE).getBoolean(permission, false),
)

@Composable
private fun GateScreen(call: CallViewModel) {
    val activity = LocalActivity.current ?: return
    val context = LocalContext.current
    val hasCamera = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    val form = call.form
    // Bumped to read the answers again (after a dialog, and on every resume).
    var reads by remember { mutableIntStateOf(0) }

    // purpleume:excerpt start
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        // Refused with no rationale to show: Android will not ask again. Remember it.
        val prefs = activity.getSharedPreferences("permissions", Context.MODE_PRIVATE).edit()
        for ((permission, granted) in result) {
            val blocked = !granted && !ActivityCompat.shouldShowRequestPermissionRationale(activity, permission)
            prefs.putBoolean(permission, blocked)
        }
        prefs.apply()
        reads++
    }
    // Back from the settings: read the answers again, without a dialog.
    LifecycleResumeEffect(Unit) {
        reads++
        onPauseOrDispose { }
    }
    val decision = remember(reads) {
        decide(activity.answer(PERMISSIONS.getValue(CAMERA)), activity.answer(PERMISSIONS.getValue(MICROPHONE)), hasCamera)
    }
    fun ask(vararg sources: String) = launcher.launch(sources.map(PERMISSIONS::getValue).toTypedArray())
    fun openSettings() = activity.startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.packageName, null)),
    )
    fun join() = call.join(BuildConfig.TOKEN_SERVER, form.passcode, form.room.trim().lowercase(), form.name.trim(), decision.sources)
    // purpleume:excerpt end

    Column(
        Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Camera and microphone", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(
            form.passcode, { form.passcode = it }, label = { Text("Passcode") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth().testTag("passcode"),
        )
        OutlinedTextField(form.room, { form.room = it }, label = { Text("Room") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("room"))
        OutlinedTextField(form.name, { form.name = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())

        Text(gateLine(decision), modifier = Modifier.testTag("gate-line"))
        val sendable = form.passcode.isNotBlank() && !call.busy
        when (decision.gate) {
            Gate.ASK -> Button({ if (decision.noCamera) ask(MICROPHONE) else ask(CAMERA, MICROPHONE) }) {
                Text(if (decision.noCamera) "Allow microphone" else "Allow camera and microphone")
            }
            Gate.ASK_AGAIN -> Button({ if (decision.noCamera) ask(MICROPHONE) else ask(CAMERA, MICROPHONE) }) { Text("Ask again") }
            Gate.OPEN_SETTINGS -> Button(::openSettings) { Text("Open settings") }
            Gate.MICROPHONE_ONLY -> {
                Button(::join, enabled = sendable) { Text("Join without camera") }
                if (decision.cameraBlocked) OutlinedButton(::openSettings) { Text("Open settings") }
                else OutlinedButton({ ask(CAMERA) }) { Text("Allow camera") }
            }
            Gate.READY -> Button(::join, enabled = sendable, modifier = Modifier.testTag("join")) { Text("Join") }
        }
        call.notice?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}

/** One line per state, in the words the person reads. */
private fun gateLine(d: Decision): String = when (d.gate) {
    Gate.ASK -> if (d.noCamera) "This device has no camera. The call needs the microphone." else "The call needs the camera and the microphone. Android will ask you."
    Gate.ASK_AGAIN -> "Without the microphone the others cannot hear you. Allow it to join."
    Gate.OPEN_SETTINGS -> "Android will not ask again. Turn on the microphone in the settings, then come back."
    Gate.MICROPHONE_ONLY -> if (d.cameraBlocked) "The camera is off for this app. You can join with the microphone, or turn the camera on in the settings."
        else "The camera was not allowed. You can join with the microphone only."
    Gate.READY -> if (d.noCamera) "Ready, with the microphone (this device has no camera)." else "Ready: camera and microphone allowed."
}

@Composable
private fun CallScreen(call: CallViewModel) {
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        val remote = call.remoteVideo
        if (remote != null) VideoView(remote, Modifier.fillMaxSize())
        else Text("Waiting for someone with a camera", color = Color.White, modifier = Modifier.align(Alignment.Center).testTag("waiting"))
        call.localVideo?.let { VideoView(it, Modifier.align(Alignment.TopEnd).safeDrawingPadding().padding(12.dp).size(120.dp, 160.dp), mirror = true) }
        Column(Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            call.notice?.let { Text(it, color = Color.White, modifier = Modifier.padding(bottom = 8.dp).testTag("notice")) }
            Button(call::leave) { Text("Leave") }
        }
    }
}
