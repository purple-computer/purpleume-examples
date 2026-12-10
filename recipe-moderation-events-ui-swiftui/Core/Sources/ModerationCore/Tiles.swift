// What a video tile shows for each moderation state, apart from SwiftUI and
// the SDK so it can be tested with `swift test`, on Linux too. The SDK's
// values come in by their raw strings (`publication.moderation.rawValue`, ...).
import Foundation

/// The verdict of a `moderation` event while a track is flagged. nil fields: flagged before you joined.
public struct Flag: Equatable, Sendable {
    public let category: String?
    public let action: String?

    public init(category: String?, action: String?) {
        self.category = category
        self.action = action
    }
}

/// What a tile draws over (or under) its video.
public enum TileOverlay: Equatable, Sendable {
    case none
    /// The SDK already blurs the video; the tile adds words.
    case caption(String)
    /// The server withholds the video and the SDK shows its placeholder: a card says why.
    case card(title: String, detail: String)
    /// The video plays; a small badge says what moderation knows.
    case badge(String)
}

public func categoryWord(_ category: String?) -> String {
    switch category {
    case "sexual": return "sexual content"
    case "violence": return "violence"
    case "dangerous": return "dangerous content"
    default: return "content"
    }
}

/// The overlay of one tile, from the publication's moderation state
/// (`off`, `clear`, `flagged`, `unavailable`, `paused`), the last flag seen for
/// it, and the room's fail mode (`closed`: video that is not analysed is withheld).
public func overlayFor(state: String, flag: Flag?, failMode: String, name: String) -> TileOverlay {
    switch state {
    case "flagged":
        switch flag?.action {
        case "blur": return .caption("Blurred: \(categoryWord(flag?.category))")
        case "notify": return .badge("Flagged: \(categoryWord(flag?.category))")
        case "block", "disconnect": return .card(title: "Hidden by moderation", detail: "\(name): \(categoryWord(flag?.category))")
        default: return .card(title: "Hidden by moderation", detail: name)
        }
    case "unavailable":
        return failMode == "closed"
            ? .card(title: "Held back", detail: "\(name)'s video is not checked right now")
            : .badge("Not checked by moderation right now")
    case "paused": return .badge("Not checked by moderation (paused)")
    case "clear": return .badge("Checked")
    default: return .none
    }
}

/// The flags after one `moderation` event (`flagged`, `clear`, `paused`, `resumed`):
/// flagged sets the publication's flag, the rest clear it.
public func applyModeration(_ flags: [String: Flag], publicationSid: String, state: String, flag: Flag) -> [String: Flag] {
    var next = flags
    next[publicationSid] = state == "flagged" ? flag : nil
    return next
}

/// One line of the event list.
public func moderationLine(name: String, state: String, flag: Flag, reason: String?) -> String {
    switch state {
    case "flagged": return "\(name) flagged: \(categoryWord(flag.category)), action \(flag.action ?? "unknown")"
    case "clear": return "\(name) cleared"
    case "paused": return "Moderation paused for \(name)'s video" + (reason.map { " (\($0))" } ?? "")
    case "resumed": return "Moderation resumed for \(name)'s video"
    default: return "\(name): \(state)" // states a newer SDK may add
    }
}

/// The status line under the tiles: whether your own video is analysed.
public func statusLine(available: Bool, videoModerated: Bool, unmoderatedReason: String?) -> String {
    if !available { return "Moderation is down for this room" }
    if videoModerated { return "Your video is checked by moderation" }
    if let reason = unmoderatedReason { return "Your video is not checked (\(reason))" }
    return "Your video is not checked by moderation"
}
