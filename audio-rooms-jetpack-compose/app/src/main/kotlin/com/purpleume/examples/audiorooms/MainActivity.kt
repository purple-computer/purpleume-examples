package com.purpleume.examples.audiorooms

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

/** Two screens: the live talks, and one talk. The talk's view model owns the room. */
class MainActivity : ComponentActivity() {
    private val api = TalksApi(BuildConfig.SERVER_URL)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface {
                    var talk by rememberSaveable(saver = TalkSaver) { mutableStateOf(null) }
                    val current = talk
                    if (current == null) {
                        HomeScreen(api, onOpen = { talk = it })
                    } else {
                        BackHandler { talk = null }
                        TalkScreen(api, current, onLeave = { talk = null })
                    }
                }
            }
        }
    }
}

/** Keeps the open talk across a rotation; the view model with the room survives it too. */
private val TalkSaver = listSaver<MutableState<TalkArgs?>, String>(
    save = { state -> state.value?.let { listOf(it.talkId, it.session, if (it.isHost) "host" else "listener", it.topic ?: "") } ?: emptyList() },
    restore = { l -> mutableStateOf(if (l.size < 4) null else TalkArgs(l[0], l[1], if (l[2] == "host") l[3] else null)) },
)
