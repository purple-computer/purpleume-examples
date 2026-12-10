// The voice room's screen as plain values: the member list, the line under
// the title, and the output chips. The app reads the SDK into these inputs
// after every room event. Tested with `swift test`.

public struct MemberInput: Equatable, Sendable {
    public var identity: String
    public var name: String?
    public var isLocal: Bool
    /// nil: no microphone published (still joining, or listening only).
    public var microphoneMuted: Bool?

    public init(identity: String, name: String? = nil, isLocal: Bool = false, microphoneMuted: Bool? = nil) {
        self.identity = identity
        self.name = name
        self.isLocal = isLocal
        self.microphoneMuted = microphoneMuted
    }
}

public struct MemberRow: Equatable, Sendable {
    public let identity: String
    public let title: String
    public let status: String
    public let muted: Bool
}

/// You first, then by name; each with "Microphone on", "Muted" or "Listening".
public func memberRows(_ members: [MemberInput]) -> [MemberRow] {
    members.sorted { a, b in
        if a.isLocal != b.isLocal { return a.isLocal }
        return (a.name ?? a.identity).localizedCaseInsensitiveCompare(b.name ?? b.identity) == .orderedAscending
    }.map { m in
        let name = (m.name?.isEmpty == false ? m.name! : m.identity) + (m.isLocal ? " (you)" : "")
        let status: String
        switch m.microphoneMuted {
        case .some(false): status = "Microphone on"
        case .some(true): status = "Muted"
        case nil: status = "Listening"
        }
        return MemberRow(identity: m.identity, title: name, status: status, muted: m.microphoneMuted != false)
    }
}

/// The line under the title, from `room.state.rawValue` and the last
/// `audioInterruption` event.
public func statusLine(state: String, interrupted: Bool, count: Int) -> String {
    if interrupted { return "Paused by a phone call or another app. It resumes when that ends." }
    switch state {
    case "connecting": return "Joining..."
    case "reconnecting": return "Connection lost. Reconnecting..."
    case "disconnected": return "Left the room."
    default: return count == 1 ? "1 person in the room" : "\(count) people in the room"
    }
}

/// Where call audio can go (`room.audio.availableOutputs`) and where it is.
public enum Output: String, Equatable, Sendable { case speaker, receiver, bluetooth }

public struct Chip: Equatable, Sendable {
    public let output: Output
    public let title: String
    public let selected: Bool
}

/// `route` is the SDK's route as text: "speaker", "receiver", "headphones",
/// "bluetooth" or another port type.
public func outputChips(available: [Output], route: String) -> [Chip] {
    let order: [Output] = [.bluetooth, .speaker, .receiver]
    return order.filter(available.contains).map { output in
        switch output {
        case .bluetooth: return Chip(output: output, title: "AirPods / Bluetooth", selected: route == "bluetooth")
        case .speaker: return Chip(output: output, title: "Speaker", selected: route == "speaker")
        case .receiver: return Chip(output: output, title: route == "headphones" ? "Headphones" : "iPhone",
                                    selected: route == "receiver" || route == "headphones")
        }
    }
}

/// The room's class, from `room.limits.maxResolution`: this app expects "audio".
public func isVoiceRoom(maxResolution: String) -> Bool { maxResolution == "audio" }

/// A sentence for the end of the call, from the `disconnected` reason and,
/// when the server removed you, the error's reason.
public func endedLine(reason: String, serverReason: String?) -> String? {
    switch (reason, serverReason) {
    case ("client_initiated", _): return nil
    case (_, "free_allowance_exhausted"?): return "The project's free allowance is used up."
    case ("kicked", _): return "You were removed from the room."
    case ("room_closed", _): return "The room was closed."
    default: return "The call ended (\(reason))."
    }
}
