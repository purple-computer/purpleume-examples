// The Share button as a small state machine. The app feeds it what the user
// and the SDK do; the screen draws from the state. Tested with `swift test`.

public enum ShareState: Equatable, Sendable {
    case idle
    /// `publishScreen()` is running: the system prompt is up, or capture is starting.
    case starting
    case sharing
    case stopping
}

public enum ShareEvent: Equatable, Sendable {
    case tapShare
    /// `publishScreen()` returned.
    case started
    /// `publishScreen()` threw, with `PurpleumeError.code.rawValue`.
    case failed(String)
    case tapStop
    /// Our own screen publication went away: after Stop, or because iOS ended
    /// the capture (the status bar, Control Center, a phone call).
    case unpublished
}

public func next(_ state: ShareState, _ event: ShareEvent) -> ShareState {
    switch (state, event) {
    case (.idle, .tapShare): return .starting
    case (.starting, .started): return .sharing
    case (.starting, .failed): return .idle
    case (.sharing, .tapStop): return .stopping
    case (.sharing, .unpublished), (.stopping, .unpublished), (.starting, .unpublished): return .idle
    case (.stopping, .failed): return .sharing
    default: return state // a second tap while busy changes nothing
    }
}

/// The button's title, or nil while it should be disabled.
public func shareButtonTitle(_ state: ShareState) -> (title: String, enabled: Bool) {
    switch state {
    case .idle: return ("Share this app's screen", true)
    case .starting: return ("Starting...", false)
    case .sharing: return ("Stop sharing", true)
    case .stopping: return ("Stopping...", false)
    }
}

/// The banner that stays on screen while the others can see it.
public func sharingBanner(_ state: ShareState) -> String? {
    state == .sharing ? "Everyone in the call sees this app's screen" : nil
}

/// A sentence for a share that did not start.
public func shareProblem(code: String) -> String {
    switch code {
    case "device_permission_denied": return "Screen recording was not allowed."
    case "unsupported_browser": return "Screen recording is not available on this device."
    case "forbidden": return "This call does not allow screen sharing."
    case "limit_exceeded": return "The room takes no more tracks from you."
    default: return "The screen share did not start (\(code))."
    }
}
