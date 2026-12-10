// What the app says when the other person leaves, when the call ends, over a
// video that moderation acts on, and which chat lines it sends. The SDK's
// values come in as their raw strings (`DisconnectReason.rawValue`,
// `TrackModerationState.rawValue`), so the tests run without a room.
import Foundation

/// The longest chat line the app sends. A message may be up to 4096 bytes.
public let maxLine = 500

/// The other person left the room. `reason` is the server's; nil when the SDK found them gone itself.
public func peerLeftMessage(_ reason: String?) -> String {
    switch reason {
    case "kicked", "banned": return "The other person was removed. Looking for someone new..."
    case "moderation": return "The other person was removed by moderation. Looking for someone new..."
    default: return "The other person left. Looking for someone new..."
    }
}

/// The room ended for you, or nil when you left it yourself (Next, Stop).
public func endedMessage(reason: String, errorReason: String?) -> String? {
    if errorReason == "spending_limit" { return "This app reached its monthly spending limit. Try again later." }
    switch reason {
    case "client_initiated": return nil
    case "kicked": return "You were removed from the call."
    case "room_closed": return "The call ended."
    default: return "The call ended: \(reason)"
    }
}

/// Ending for good (Stop): removed from the call, or out of minutes. Otherwise the app looks for the next person.
public func endsSearching(reason: String, errorReason: String?) -> Bool {
    reason == "kicked" || errorReason == "spending_limit"
}

/// Words over a video tile, or nil. The SDK blurs or covers a flagged video by itself; this says why.
public func moderationNotice(_ state: String?) -> String? {
    switch state {
    case "flagged": return "Hidden by moderation"
    case "paused": return "Video is not being checked right now"
    case "unavailable": return "Moderation is unavailable"
    default: return nil
    }
}

/// The line to send for what was typed, or nil when there is nothing to send.
public func chatLine(_ typed: String) -> String? {
    let line = String(typed.trimmingCharacters(in: .whitespacesAndNewlines).prefix(maxLine))
    return line.isEmpty ? nil : line
}
