package com.purpleume.examples.voicechat

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue

/** The rules first (a placeholder for your terms), then the voice chat. */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface {
                    var accepted by rememberSaveable { mutableStateOf(false) }
                    if (accepted) VoiceScreen() else RulesScreen(onAccept = { accepted = true })
                }
            }
        }
    }
}
