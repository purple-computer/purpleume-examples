import AVFoundation
import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    // The audio route channel of this app (below).
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "AudioRoutePlugin") {
      AudioRoutePlugin.register(with: registrar)
    }
  }
}

// The audio route channel of lib/audio_route.dart on iOS, in this file so
// the Xcode project needs no new entry. The purpleUMe SDK
// keeps managing the audio session; this only moves the sound between the
// receiver (earpiece) and the speaker, or to a connected headset.
final class AudioRoutePlugin: NSObject, FlutterPlugin, FlutterStreamHandler {
  private var sink: FlutterEventSink?
  private var observer: NSObjectProtocol?

  static func register(with registrar: FlutterPluginRegistrar) {
    let plugin = AudioRoutePlugin()
    let methods = FlutterMethodChannel(name: "example.purpleume/audio_route", binaryMessenger: registrar.messenger())
    registrar.addMethodCallDelegate(plugin, channel: methods)
    let changes = FlutterEventChannel(name: "example.purpleume/audio_route/changes", binaryMessenger: registrar.messenger())
    changes.setStreamHandler(plugin)
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "get":
      result(state())
    case "set":
      choose(call.arguments as? String ?? "")
      result(state())
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  func onListen(withArguments arguments: Any?, eventSink events: @escaping FlutterEventSink) -> FlutterError? {
    sink = events
    observer = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      self.sink?(self.state())
    }
    return nil
  }

  func onCancel(withArguments arguments: Any?) -> FlutterError? {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    sink = nil
    return nil
  }

  private func route(of port: AVAudioSession.Port) -> String? {
    switch port {
    case .builtInReceiver: return "earpiece"
    case .builtInSpeaker: return "speaker"
    case .headphones, .headsetMic, .usbAudio: return "wired"
    case .bluetoothHFP, .bluetoothA2DP, .bluetoothLE: return "bluetooth"
    default: return nil
    }
  }

  private func state() -> [String: Any?] {
    let session = AVAudioSession.sharedInstance()
    var routes = ["earpiece", "speaker"]
    for input in session.availableInputs ?? [] {
      if let r = route(of: input.portType), !routes.contains(r) { routes.append(r) }
    }
    let current = session.currentRoute.outputs.first.flatMap { route(of: $0.portType) }
    if let current, !routes.contains(current) { routes.append(current) }
    return ["routes": routes, "current": current]
  }

  private func choose(_ name: String) {
    let session = AVAudioSession.sharedInstance()
    do {
      if name == "speaker" {
        try session.overrideOutputAudioPort(.speaker)
        return
      }
      try session.overrideOutputAudioPort(.none)
      // A headset is chosen through its microphone; the sound follows.
      let input = (session.availableInputs ?? []).first { input in
        switch name {
        case "wired": return input.portType == .headsetMic
        case "bluetooth": return input.portType == .bluetoothHFP
        default: return input.portType == .builtInMic
        }
      }
      if let input { try session.setPreferredInput(input) }
    } catch {
      NSLog("audio route: \(error)")
    }
  }
}
