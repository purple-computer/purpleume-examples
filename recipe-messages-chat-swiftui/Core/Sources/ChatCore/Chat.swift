// The chat logic, apart from SwiftUI and the SDK so it can be tested with
// `swift test`, on Linux too: the lines, the draft check, and when the
// composer is enabled.
import Foundation

/// Every line of this chat goes on one topic, so other kinds of messages can share the room.
public let chatTopic = "chat"
/// Lines kept on screen. The room keeps no history, so neither does the app.
public let maxLines = 200
/// A message is 1 to 4096 bytes of UTF-8.
public let maxBytes = 4096

/// The SDK's `MessagesState`, by its raw value.
public enum ChatState: String, Sendable {
    case off, connecting, open, unavailable
}

public enum LineStatus: Sendable { case received, sending, sent, failed }

/// One line of the chat. A value type, so SwiftUI redraws only the rows that changed.
public struct ChatLine: Identifiable, Equatable, Sendable {
    public let id: Int
    public let from: String
    public let text: String
    public let at: Date
    public let mine: Bool
    public var status: LineStatus

    public init(id: Int, from: String, text: String, at: Date, mine: Bool, status: LineStatus) {
        self.id = id
        self.from = from
        self.text = text
        self.at = at
        self.mine = mine
        self.status = status
    }
}

/// Why a draft cannot be sent, or nil when it can.
public func draftError(_ text: String) -> String? {
    if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Type a message" }
    if text.utf8.count > maxBytes { return "At most \(maxBytes) bytes" }
    return nil
}

/// Adds a line at the end and keeps the newest `max`.
public func appendLine(_ lines: [ChatLine], _ line: ChatLine, max: Int = maxLines) -> [ChatLine] {
    Array((lines + [line]).suffix(max))
}

/// The same lines with one line's status changed.
public func markLine(_ lines: [ChatLine], id: Int, _ status: LineStatus) -> [ChatLine] {
    lines.map { line in
        var line = line
        if line.id == id { line.status = status }
        return line
    }
}

/// Whether the composer is enabled. `sendMessage` throws `notConnected` unless the
/// message connection is open, and the token must carry the message grant.
public func canSend(_ state: ChatState, allowed: Bool) -> Bool { allowed && state == .open }

/// The composer's placeholder for each state of the message connection.
public func composerHint(_ state: ChatState, allowed: Bool) -> String {
    switch state {
    case .open: return allowed ? "Message everyone in the call" : "Your token does not allow sending messages"
    case .connecting: return "Connecting the chat..."
    case .unavailable: return "Chat is not offered in this room"
    case .off: return "Chat is off"
    }
}

/// "14:05" in the given time zone.
public func timeOf(_ date: Date, zone: TimeZone = .current) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let c = calendar.dateComponents([.hour, .minute], from: date)
    return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
}
