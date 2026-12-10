package com.purpleume.examples.views

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.os.Bundle
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.purpleume.examples.views.databinding.ActivityMainBinding
import kotlinx.coroutines.launch

/** The meeting id and your name; for the host, the passcode and New meeting. */
class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private val api = MeetingApi(BuildConfig.SERVER_URL)

    // The SDK never asks for permissions: the app asks before the call starts.
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        lifecycleScope.launch {
            try {
                val attendee = api.join(binding.meetingId.text.toString(), binding.name.text.toString().trim())
                startActivity(CallActivity.intent(this@MainActivity, attendee))
            } catch (e: ApiException) {
                binding.status.text = e.message
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.join.setOnClickListener {
            binding.status.text = ""
            if (binding.meetingId.text.isBlank() || binding.name.text.isBlank()) {
                binding.status.text = "Enter the meeting id and your name."
                return@setOnClickListener
            }
            permissions.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO))
        }
        binding.newMeeting.setOnClickListener {
            lifecycleScope.launch {
                try {
                    val id = api.newMeeting(binding.passcode.text.toString())
                    binding.meetingId.setText(id)
                    getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("meeting id", id))
                    binding.status.text = "New meeting. The id is copied: send it around, then join."
                } catch (e: ApiException) {
                    binding.status.text = e.message
                }
            }
        }
    }
}
