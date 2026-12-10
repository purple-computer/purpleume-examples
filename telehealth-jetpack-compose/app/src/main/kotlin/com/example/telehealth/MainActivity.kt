// Online clinic visits in Jetpack Compose. A clinician creates a visit and
// admits the patient from the waiting room; then both are in a two-person
// video call. The waiting room is the app's own state on the server in
// server/, which makes the patient's token only after Admit.
package com.example.telehealth

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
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
fun ColumnScope.App(vm: ClinicViewModel = viewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val visit = state.visit
    if (visit != null) {
        BackHandler { vm.leaveVisit() }
        VisitScreen(visit, onToggle = vm::toggle, onEndVisit = vm::endVisit, onLeave = vm::leaveVisit)
        return
    }
    when (state.role) {
        Role.NONE -> RoleScreen(vm::choose)
        Role.PATIENT -> PatientScreen(state, onReady = vm::checkIn, onKeepWaiting = vm::startWaiting)
        Role.CLINICIAN -> ClinicianScreen(state, vm)
    }
}

@Composable
private fun RoleScreen(onChoose: (Role) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Clinic", style = MaterialTheme.typography.headlineSmall)
        Button(onClick = { onChoose(Role.PATIENT) }, modifier = Modifier.fillMaxWidth()) { Text("I am a patient") }
        OutlinedButton(onClick = { onChoose(Role.CLINICIAN) }, modifier = Modifier.fillMaxWidth()) { Text("I am a clinician") }
    }
}

/** The patient: the visit id from the clinician, a name, the permissions, then the waiting room. */
@Composable
private fun PatientScreen(state: ClinicUiState, onReady: (String, String) -> Unit, onKeepWaiting: () -> Unit) {
    var visitId by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var devices by rememberSaveable { mutableStateOf("") }
    // The pre-visit check: the app may use the camera and the microphone.
    // The SDK never asks by itself.
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val missing = listOfNotNull(
            "camera".takeIf { granted[Manifest.permission.CAMERA] != true },
            "microphone".takeIf { granted[Manifest.permission.RECORD_AUDIO] != true },
        )
        devices = if (missing.isEmpty()) "Camera and microphone: allowed." else "Allow the ${missing.joinToString(" and ")} for this app in the system settings, then come back."
    }
    LaunchedEffect(Unit) { permissions.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) }

    Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Patient", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(
            value = visitId,
            onValueChange = { visitId = it },
            label = { Text("Visit id (from your clinician)") },
            enabled = !state.patientWaiting,
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            label = { Text("Your name") },
            enabled = !state.patientWaiting,
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Text(devices)
        when {
            state.patientWaiting -> LinearProgressIndicator(Modifier.fillMaxWidth())
            state.gaveUp -> Button(onClick = onKeepWaiting) { Text("Keep waiting") }
            else -> Button(onClick = { onReady(visitId, name) }, enabled = name.isNotBlank()) { Text("I am ready") }
        }
        Text(state.status)
    }
}

/** The clinician: passcode, New visit (the id is copied), who is waiting and since when, Admit and Join. */
@Composable
private fun ClinicianScreen(state: ClinicUiState, vm: ClinicViewModel) {
    if (!state.clinicianSignedIn) {
        var passcode by rememberSaveable { mutableStateOf("") }
        Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Clinic", style = MaterialTheme.typography.headlineSmall)
            OutlinedTextField(
                value = passcode,
                onValueChange = { passcode = it },
                label = { Text("Clinician passcode") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                modifier = Modifier.fillMaxWidth(),
            )
            Button(onClick = { vm.signIn(passcode) }) { Text("Sign in") }
            Text(state.status)
        }
        return
    }
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text("Visits", style = MaterialTheme.typography.headlineSmall)
        Button(onClick = { vm.newVisit { id -> copy(context, id) } }) { Text("New visit") }
    }
    if (state.status.isNotEmpty()) Text(state.status, Modifier.padding(horizontal = 12.dp))
    LazyColumn(Modifier.fillMaxSize()) {
        items(state.visits, key = { it.id }) { v ->
            ListItem(
                headlineContent = { Text(v.name ?: v.id) },
                supportingContent = { Text(visitLine(v, state.now)) },
                trailingContent = {
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (v.status == VisitStatus.WAITING) Button(onClick = { vm.admit(v) }) { Text("Admit") }
                        if (v.status != VisitStatus.ENDED) OutlinedButton(onClick = { vm.joinAsClinician(v) }) { Text("Join") }
                    }
                },
            )
        }
    }
}

private fun copy(context: Context, text: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(ClipData.newPlainText("Visit id", text))
}
