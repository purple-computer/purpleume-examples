// The whole recipe in one function: two answers from iOS in, one state for
// the screen out. Kept free of AVFoundation so it is tested with `swift test`.

/// What `AVCaptureDevice.authorizationStatus(for:)` reports for one device.
public enum Access: String, Sendable, CaseIterable {
    /// Not asked yet: requesting shows the system prompt (once per install).
    case notDetermined
    case authorized
    /// The person said no. Only the Settings app can change it now.
    case denied
    /// A device policy (Screen Time, a managed device) blocks it. The person
    /// cannot change it either.
    case restricted
}

/// What the gate shows.
public enum Gate: Equatable, Sendable {
    /// Something is still undecided: explain, then ask on Continue.
    case ask
    /// Both allowed: join with camera and microphone.
    case ready
    /// The camera was refused; join with the microphone, or turn it on in Settings.
    case cameraDenied
    /// The camera is blocked by a policy; join with the microphone.
    case cameraRestricted
    /// The microphone was refused: a call needs it, so only Settings helps.
    case microphoneDenied
    /// The microphone is blocked by a policy: this device cannot join.
    case microphoneRestricted

    /// Whether the Join button is shown.
    public var canJoin: Bool {
        switch self {
        case .ready, .cameraDenied, .cameraRestricted: return true
        default: return false
        }
    }

    /// What the token may publish: what the person allowed, nothing more.
    public var sources: [String] {
        switch self {
        case .ready: return ["camera", "microphone"]
        case .cameraDenied, .cameraRestricted: return ["microphone"]
        default: return []
        }
    }

    /// Whether an Open Settings button helps.
    public var offersSettings: Bool { self == .cameraDenied || self == .microphoneDenied }

    /// One line for the screen.
    public var message: String {
        switch self {
        case .ask: return "The call uses your camera and microphone. iOS asks once for each."
        case .ready: return "Camera and microphone are on."
        case .cameraDenied: return "Camera access is off. Join with the microphone only, or turn the camera on in Settings."
        case .cameraRestricted: return "The camera is blocked on this device (Screen Time or a device policy). You can join with the microphone."
        case .microphoneDenied: return "Microphone access is off. Turn it on in Settings to join the call."
        case .microphoneRestricted: return "The microphone is blocked on this device (Screen Time or a device policy), so it cannot join calls."
        }
    }
}

/// Maps the two answers to one gate state.
public func decide(camera: Access, microphone: Access) -> Gate {
    switch microphone {
    case .restricted: return .microphoneRestricted
    case .denied: return .microphoneDenied
    case .notDetermined: return .ask
    case .authorized: break
    }
    switch camera {
    case .notDetermined: return .ask
    case .authorized: return .ready
    case .denied: return .cameraDenied
    case .restricted: return .cameraRestricted
    }
}

/// A sentence for a camera that could not be published after joining, from
/// `PurpleumeError.code.rawValue`; nil for codes the call screen does not explain.
public func cameraProblem(code: String) -> String? {
    switch code {
    case "device_not_found": return "No camera found on this device. You are in the call with the microphone."
    case "device_in_use": return "Another app is using the camera. You are in the call with the microphone."
    case "device_permission_denied": return "Camera access is off. You are in the call with the microphone."
    case "forbidden": return "This token does not allow the camera. You are in the call with the microphone."
    default: return nil
    }
}
