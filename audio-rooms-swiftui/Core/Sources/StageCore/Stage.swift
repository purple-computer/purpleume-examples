// Who is on the stage and what the room messages mean, kept apart from the
// SDK and the screens so that `swift test` can check them.
import Foundation

public enum Role: String, Sendable {
    case host, speaker, listener
}

/// The host's identity in every talk (the server gives it).
public let hostIdentity = "host"

/// Topics of the room messages of this app.
public enum Topics {
    /// A listener to the host: `{"raised":true|false}`.
    public static let hand = "hand"
    /// The host to everyone, when its messages open: listeners with a hand up send it again.
    public static let handAsk = "hand.ask"
    /// The server to one participant: `{"invite":"..."}` or `{"audience":true}`.
    public static let stage = "stage"
}

private func object(_ json: String?) -> [String: Any] {
    guard let data = (json ?? "{}").data(using: .utf8) else { return [:] }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
}

/// The role a participant joined with, from the metadata of their token.
public func roleOf(_ metadata: String?) -> Role {
    switch object(metadata)["role"] as? String {
    case "host": return .host
    case "speaker": return .speaker
    default: return .listener
    }
}

/// The topic of the talk, in the host's metadata.
public func topicOf(_ metadata: String?) -> String {
    object(metadata)["topic"] as? String ?? ""
}

/// One person in the talk, as the screen shows them.
public struct Person: Equatable, Identifiable, Sendable {
    public let identity: String
    public let name: String
    public let role: Role
    public let isLocal: Bool
    public let micMuted: Bool

    public var id: String { identity }

    public init(identity: String, name: String, role: Role, isLocal: Bool, micMuted: Bool) {
        self.identity = identity
        self.name = name
        self.role = role
        self.isLocal = isLocal
        self.micMuted = micMuted
    }
}

/// The stage (the host first, then in the order given) and the audience.
public func splitStage(_ people: [Person]) -> (stage: [Person], audience: [Person]) {
    let host = people.filter { $0.role == .host }
    let speakers = people.filter { $0.role == .speaker }
    return (host + speakers, people.filter { $0.role == .listener })
}

/// A raised hand the host sees, with when the server accepted the message.
public struct Hand: Equatable, Sendable {
    public let identity: String
    public let at: Date

    public init(identity: String, at: Date) {
        self.identity = identity
        self.at = at
    }
}

/// The host's queue of raised hands after a `hand` message: added once at the
/// time of the first raise, removed when lowered. Only messages with a sender
/// count; the payload is somebody else's text, so anything but
/// `{"raised":true}` lowers the hand.
public func afterHandMessage(_ hands: [Hand], from: String?, payload: String, sentAt: Date) -> [Hand] {
    guard let from else { return hands }
    let raised = object(payload)["raised"] as? Bool ?? false
    if !raised { return hands.filter { $0.identity != from } }
    return hands.contains { $0.identity == from } ? hands : hands + [Hand(identity: from, at: sentAt)]
}

/// The hands of people still in the audience: someone who left or went on the stage takes their hand along.
public func onlyAudience(_ hands: [Hand], audience: Set<String>) -> [Hand] {
    hands.filter { audience.contains($0.identity) }
}

public func handPayload(raised: Bool) -> String {
    raised ? #"{"raised":true}"# : #"{"raised":false}"#
}

/// What the server said about the stage.
public enum StageMessage: Equatable, Sendable {
    case invite(String)
    case audience
}

/// A `stage` message. Only the server sends them: a message with a sender
/// (another participant) is ignored, whatever it says.
public func parseStage(from: String?, payload: String) -> StageMessage? {
    guard from == nil else { return nil }
    let json = object(payload)
    if let invite = json["invite"] as? String, !invite.isEmpty { return .invite(invite) }
    if json["audience"] as? Bool == true { return .audience }
    return nil
}

/// What to say when the talk ends for you, from `DisconnectReason.rawValue`.
public func endedMessage(reason: String) -> String {
    switch reason {
    case "kicked": return "The host removed you from this talk."
    case "room_closed": return "The talk has ended."
    default: return "Left the talk: \(reason)"
    }
}
