// The decisions of an app that runs AVAudioSession itself, as plain values:
// which category, mode and options to set, what to do when an interruption
// ends or the route changes. The app applies them with AVFoundation; these
// functions are tested with `swift test` (Linux has no AVFoundation).

/// How the app wants the call to sound.
public enum CallStyle: String, Sendable, CaseIterable {
    /// Face to face: loudspeaker unless a headset is connected, video-call processing.
    case video
    /// Held to the ear like a phone: earpiece unless a headset is connected, voice processing.
    case voice
}

/// What to pass to `AVAudioSession.setCategory(_:mode:options:)`.
public struct SessionPlan: Equatable, Sendable {
    /// Always "playAndRecord": a call records and plays at once.
    public let category: String
    /// "videoChat" or "voiceChat". Both turn on Apple's echo cancellation.
    public let mode: String
    /// Names of `AVAudioSession.CategoryOptions`.
    public let options: [String]
}

public func sessionPlan(_ style: CallStyle, bluetooth: Bool = true) -> SessionPlan {
    var options: [String] = []
    if bluetooth { options += ["allowBluetoothHFP", "allowBluetoothA2DP"] }
    switch style {
    case .video:
        options.append("defaultToSpeaker")
        return SessionPlan(category: "playAndRecord", mode: "videoChat", options: options)
    case .voice:
        return SessionPlan(category: "playAndRecord", mode: "voiceChat", options: options)
    }
}

/// What to do with an `AVAudioSession.interruptionNotification`.
public enum InterruptionAction: Equatable, Sendable {
    /// It began: the system already stopped our audio. Show it, keep the room.
    case showPaused
    /// It ended and iOS says to resume: activate the session again.
    case reactivate
    /// It ended without `shouldResume` (another app kept the audio): wait for the person.
    case offerResume
}

/// `began`: the type was `.began`. `shouldResume`: `.shouldResume` was in the options of `.ended`.
public func interruptionAction(began: Bool, shouldResume: Bool) -> InterruptionAction {
    if began { return .showPaused }
    return shouldResume ? .reactivate : .offerResume
}

/// What to do with an `AVAudioSession.routeChangeNotification`, from its reason
/// (`AVAudioSession.RouteChangeReason`, as the name of the case).
public enum RouteAction: Equatable, Sendable {
    /// Nothing to change; refresh the label.
    case relabel
    /// Headphones or AirPods went away. In the voice style the call falls back
    /// to the earpiece; with the speaker override set, put it back on the speaker.
    case headsetRemoved
}

public func routeAction(reason: String) -> RouteAction {
    reason == "oldDeviceUnavailable" ? .headsetRemoved : .relabel
}

/// The output label for the screen, from the first output port's type
/// (`AVAudioSession.Port`, its raw value).
public func outputLabel(portType: String?) -> String {
    switch portType {
    case "Speaker": return "Speaker"
    case "Receiver": return "iPhone"
    case "Headphones": return "Headphones"
    case "BluetoothHFP", "BluetoothA2DPOutput", "BluetoothLE": return "Bluetooth"
    case "CarAudio": return "CarPlay"
    case nil: return "No output"
    case let other?: return other
    }
}
