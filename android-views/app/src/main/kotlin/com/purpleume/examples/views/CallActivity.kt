package com.purpleume.examples.views

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.recyclerview.widget.GridLayoutManager
import com.purpleume.examples.views.databinding.ActivityCallBinding
import com.purpleume.rtc.TrackSource
import kotlinx.coroutines.launch

/** The call. The view model owns the room; this Activity draws its state. */
class CallActivity : AppCompatActivity() {
    private lateinit var binding: ActivityCallBinding
    private val adapter = TileAdapter()
    private val vm: CallViewModel by viewModels {
        val attendee = Attendee(
            intent.getStringExtra(EXTRA_MEETING)!!,
            intent.getStringExtra(EXTRA_SESSION)!!,
            intent.getStringExtra(EXTRA_IDENTITY)!!,
        )
        viewModelFactory { initializer { CallViewModel(application, MeetingApi(BuildConfig.SERVER_URL), attendee) } }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityCallBinding.inflate(layoutInflater)
        setContentView(binding.root)

        val layout = GridLayoutManager(this, 1)
        binding.grid.layoutManager = layout
        binding.grid.adapter = adapter
        binding.mute.setOnClickListener { vm.toggle(TrackSource.MICROPHONE) }
        binding.camera.setOnClickListener { vm.toggle(TrackSource.CAMERA) }
        binding.switchCamera.setOnClickListener { vm.switchCamera() }
        binding.leave.setOnClickListener { finish() }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                vm.state.collect { state ->
                    val n = state.tiles.size
                    layout.spanCount = spanCount(n)
                    adapter.tileHeight = tileHeight(binding.grid.width, binding.grid.height, n).takeIf { binding.grid.height > 0 } ?: 600
                    adapter.submitList(state.tiles) { adapter.notifyItemRangeChanged(0, n) }
                    binding.status.text = when {
                        state.reconnecting -> getString(R.string.reconnecting)
                        !state.connected && !state.ended -> getString(R.string.connecting)
                        else -> state.status
                    }
                    binding.mute.setText(if (state.micMuted) R.string.unmute else R.string.mute)
                    binding.camera.setText(if (state.cameraOff) R.string.camera_on else R.string.camera_off)
                    listOf(binding.mute, binding.camera, binding.switchCamera).forEach { it.isEnabled = state.connected }
                }
            }
        }
    }

    override fun onDestroy() {
        // The call outlives this Activity on a rotation: let go of the
        // renderers before the views go away.
        adapter.releaseAll()
        super.onDestroy()
    }

    companion object {
        private const val EXTRA_MEETING = "meeting"
        private const val EXTRA_SESSION = "session"
        private const val EXTRA_IDENTITY = "identity"

        fun intent(context: Context, attendee: Attendee): Intent = Intent(context, CallActivity::class.java)
            .putExtra(EXTRA_MEETING, attendee.meetingId)
            .putExtra(EXTRA_SESSION, attendee.session)
            .putExtra(EXTRA_IDENTITY, attendee.identity)
    }
}
