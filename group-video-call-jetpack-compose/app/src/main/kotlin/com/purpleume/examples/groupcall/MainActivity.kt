package com.purpleume.examples.groupcall

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue

/** Two screens: the meeting id and your name, and the meeting. The meeting's view model owns the room. */
class MainActivity : ComponentActivity() {
    private val api = MeetingApi(BuildConfig.SERVER_URL)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface {
                    var attendee by rememberSaveable(saver = AttendeeSaver) { mutableStateOf(null) }
                    val current = attendee
                    if (current == null) {
                        HomeScreen(api, onJoined = { attendee = it })
                    } else {
                        BackHandler { attendee = null }
                        CallScreen(api, current, onLeave = { attendee = null })
                    }
                }
            }
        }
    }
}

/** Keeps the open meeting across a rotation; the view model with the room survives it too. */
private val AttendeeSaver = listSaver<MutableState<Attendee?>, String>(
    save = { s -> s.value?.let { listOf(it.meetingId, it.session, it.identity) } ?: emptyList() },
    restore = { l -> mutableStateOf(if (l.size < 3) null else Attendee(l[0], l[1], l[2])) },
)
