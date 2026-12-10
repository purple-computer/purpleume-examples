package com.example.device_switch

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

// The audio route channel of lib/audio_route.dart: which outputs exist, which
// one plays the call, and a way to choose. The purpleUMe SDK keeps managing
// the call audio (mode, focus, echo canceller); this only picks the device.
class MainActivity : FlutterActivity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var audio: AudioManager

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val messenger = flutterEngine.dartExecutor.binaryMessenger

        MethodChannel(messenger, "example.purpleume/audio_route").setMethodCallHandler { call, result ->
            when (call.method) {
                "get" -> result.success(state())
                "set" -> {
                    choose(call.arguments as? String ?: "")
                    result.success(state())
                }
                else -> result.notImplemented()
            }
        }

        EventChannel(messenger, "example.purpleume/audio_route/changes").setStreamHandler(object : EventChannel.StreamHandler {
            private var callback: AudioDeviceCallback? = null

            override fun onListen(arguments: Any?, events: EventChannel.EventSink) {
                // The SDK routes again when a device comes or goes; report
                // after it has.
                val report = Runnable { events.success(state()) }
                val cb = object : AudioDeviceCallback() {
                    override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>?) = later(report)
                    override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>?) = later(report)
                }
                callback = cb
                audio.registerAudioDeviceCallback(cb, main)
            }

            override fun onCancel(arguments: Any?) {
                callback?.let { audio.unregisterAudioDeviceCallback(it) }
                callback = null
            }

            private fun later(r: Runnable) {
                main.removeCallbacks(r)
                main.postDelayed(r, 300)
            }
        })
    }

    private fun routeOf(type: Int): String? = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET -> "wired"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET -> "bluetooth"
        else -> null
    }

    private fun state(): Map<String, Any?> {
        if (Build.VERSION.SDK_INT >= 31) {
            val routes = audio.availableCommunicationDevices.mapNotNull { routeOf(it.type) }.distinct()
            return mapOf("routes" to routes, "current" to audio.communicationDevice?.let { routeOf(it.type) })
        }
        // Before Android 12 the choice is the speaker on or off; with the
        // speaker off, a wired headset takes the sound when one is plugged in.
        @Suppress("DEPRECATION")
        val current = if (audio.isSpeakerphoneOn) "speaker" else "earpiece"
        return mapOf("routes" to listOf("earpiece", "speaker"), "current" to current)
    }

    private fun choose(route: String) {
        if (Build.VERSION.SDK_INT >= 31) {
            audio.availableCommunicationDevices.firstOrNull { routeOf(it.type) == route }?.let { audio.setCommunicationDevice(it) }
            return
        }
        @Suppress("DEPRECATION")
        audio.isSpeakerphoneOn = route == "speaker"
    }
}
