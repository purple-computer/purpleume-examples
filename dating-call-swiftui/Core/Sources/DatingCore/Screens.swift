// Which screen the phone shows for a call, what it says when a call ends, and
// the words over a video that moderation acts on. The SDK's moderation state
// comes in as its raw string (`TrackModerationState.rawValue`), so this file
// needs no SDK and the tests run anywhere.
import Foundation

public enum Screen: Equatable, Sendable {
    case matches, incoming, outgoing, inCall
}

/// The screen for the latest call. An ended call goes back to the matches, with `endedMessage` on top.
public func screenFor(_ call: CallInfo?) -> Screen {
    guard let call, call.state != "ended" else { return .matches }
    if call.state == "active" { return .inCall }
    return call.incoming ? .incoming : .outgoing
}

/// Why a call ended, from your side. Nil when there is nothing to say (you ended it yourself).
public func endedMessage(_ call: CallInfo) -> String? {
    let name = call.peer.name
    if call.endedByMe && call.reason != "reported" { return nil }
    switch call.reason {
    case "canceled": return call.incoming ? "Missed call from \(name)." : nil
    case "declined": return call.incoming ? nil : "\(name) declined the call."
    case "missed": return call.incoming ? "Missed call from \(name)." : "\(name) did not answer."
    case "hung_up": return "\(name) hung up."
    case "lost": return "The call with \(name) was lost."
    case "reported": return call.endedByMe ? "You reported \(name). They cannot call you again." : "The call ended."
    case "moderation": return "The call ended: moderation flagged a video."
    default: return "The call ended."
    }
}

/// A call that was going on before and is over now: say why, once.
public func justEnded(before: CallInfo?, now: CallInfo?) -> Bool {
    guard let before, let now else { return false }
    return now.state == "ended" && before.id == now.id && before.state != "ended"
}

/// What the server said when a call could not start.
public func callError(_ serverError: String, name: String) -> String {
    switch serverError {
    case "busy": return "\(name) is in another call, or you are."
    case "blocked": return "You cannot call \(name)."
    default: return serverError
    }
}

/// Words over a video, or nil. The SDK blurs or covers a flagged video by itself, your own preview included.
/// - Parameter state: `TrackModerationState.rawValue` of the publication.
public func moderationNotice(_ state: String?) -> String? {
    switch state {
    case "flagged": return "Video hidden by moderation"
    case "paused": return "Video is not being checked right now"
    default: return nil
    }
}
