import Foundation

// What the tiles and the two buttons show, from the publications' muted
// flags. The app reads the SDK's participants into TileInput after every
// room event; everything below is plain values, tested with `swift test`.

public enum Source: String, Sendable { case microphone, camera }

/// One participant, as read from the SDK.
public struct TileInput: Equatable, Sendable {
    public var identity: String
    public var name: String?
    public var isLocal: Bool
    /// nil: not published.
    public var microphoneMuted: Bool?
    public var cameraMuted: Bool?

    public init(identity: String, name: String? = nil, isLocal: Bool = false, microphoneMuted: Bool? = nil, cameraMuted: Bool? = nil) {
        self.identity = identity
        self.name = name
        self.isLocal = isLocal
        self.microphoneMuted = microphoneMuted
        self.cameraMuted = cameraMuted
    }
}

public struct TileState: Equatable, Sendable {
    public let identity: String
    public let name: String
    public let isLocal: Bool
    /// The "mic off" badge.
    public let microphoneOff: Bool
    /// Video while the camera is published and not muted; initials otherwise.
    public let showsVideo: Bool
    public let initials: String
    /// What VoiceOver reads.
    public let accessibilityLabel: String
}

public func tileState(_ p: TileInput) -> TileState {
    let name = (p.name?.trimmingCharacters(in: .whitespaces)).flatMap { $0.isEmpty ? nil : $0 } ?? p.identity
    let microphoneOff = p.microphoneMuted ?? true
    let showsVideo = p.cameraMuted == false
    let label = "\(name)\(p.isLocal ? " (you)" : ""), microphone \(microphoneOff ? "off" : "on"), camera \(showsVideo ? "on" : "off")"
    return TileState(identity: p.identity, name: name, isLocal: p.isLocal, microphoneOff: microphoneOff,
                     showsVideo: showsVideo, initials: initials(name), accessibilityLabel: label)
}

/// You first, then everyone else by name.
public func tiles(_ people: [TileInput]) -> [TileState] {
    people.map(tileState).sorted { a, b in
        if a.isLocal != b.isLocal { return a.isLocal }
        return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }
}

/// Up to two initials for a tile without video.
public func initials(_ name: String) -> String {
    let parts = name.split(whereSeparator: { $0 == " " || $0 == "-" }).prefix(2)
    let letters = parts.compactMap(\.first).map { String($0).uppercased() }.joined()
    return letters.isEmpty ? "?" : letters
}

/// Your own microphone or camera button.
public struct ButtonState: Equatable, Sendable {
    public let label: String
    public let muted: Bool
    /// The host holds the mute: the button cannot lift it.
    public let byHost: Bool
}

/// `mutedByPublisher`: you muted it. `mutedByServer`: the host did, through
/// the REST API; while it lasts only the server can lift it.
public func buttonState(_ source: Source, mutedByPublisher: Bool, mutedByServer: Bool) -> ButtonState {
    let camera = source == .camera
    if mutedByServer { return ButtonState(label: "The host turned your \(source.rawValue) off", muted: true, byHost: true) }
    if mutedByPublisher { return ButtonState(label: camera ? "Turn camera on" : "Unmute", muted: true, byHost: false) }
    return ButtonState(label: camera ? "Turn camera off" : "Mute", muted: false, byHost: false)
}

/// The line at the top of your call while the host mutes you, or nil.
public func hostNotice(microphoneByServer: Bool, cameraByServer: Bool) -> String? {
    switch (microphoneByServer, cameraByServer) {
    case (true, true): return "The host muted your microphone and camera."
    case (true, false): return "The host muted your microphone."
    case (false, true): return "The host turned your camera off."
    case (false, false): return nil
    }
}

/// What to say when your own `setMuted` fails (`PurpleumeError.code.rawValue`).
public func muteProblem(code: String, source: Source) -> String {
    code == "forbidden"
        ? "The host muted your \(source.rawValue). Only the host can allow it again."
        : "That did not work (\(code))."
}

/// Hosts mute guests, never other hosts (the server refuses that too).
public func hostCanMute(identity: String) -> Bool { identity.hasPrefix("user-") }

/// The body of `POST /api/mute`.
public struct MuteRequest: Encodable, Equatable, Sendable {
    public let room: String
    public let identity: String
    public let source: String
    public let muted: Bool

    public init(room: String, identity: String, source: Source, muted: Bool) {
        self.room = room
        self.identity = identity
        self.source = source.rawValue
        self.muted = muted
    }

    public func json() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return try encoder.encode(self)
    }
}
