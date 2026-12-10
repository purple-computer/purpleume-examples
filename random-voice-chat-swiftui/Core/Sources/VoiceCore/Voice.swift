// What the app reads from the voice chat server, and what to do when the
// stranger goes. Foundation only, no SDK and no SwiftUI, so the tests check
// it without a device.
import Foundation

/// One answer of POST /api/match.
public struct MatchResult: Equatable, Sendable {
    /// `waiting`, `matched` or `banned`.
    public let status: String
    public let token: String?
    /// Your own nickname in this call: the stranger sees it.
    public let nickname: String?
    public let colour: String?

    public init(status: String, token: String? = nil, nickname: String? = nil, colour: String? = nil) {
        self.status = status
        self.token = token
        self.nickname = nickname
        self.colour = colour
    }

    public var matched: Bool { status == "matched" && token != nil }
}

/// The answer's JSON object as a MatchResult. Missing fields are nil; no status is `waiting`.
public func parseMatch(_ json: [String: Any]) -> MatchResult {
    func text(_ key: String) -> String? {
        guard let value = json[key] as? String, !value.isEmpty else { return nil }
        return value
    }
    return MatchResult(status: text("status") ?? "waiting", token: text("token"), nickname: text("nickname"), colour: text("colour"))
}

/// `#d9480f` as 0xd9480f. Grey (0x868e96) for anything else.
public func colourValue(_ hex: String?) -> UInt32 {
    guard let hex, hex.count == 7, hex.hasPrefix("#"), let value = UInt32(hex.dropFirst(), radix: 16) else { return 0x868e96 }
    return value
}

/// The stranger's colour, from the token's metadata the server wrote (`{"colour":"#d9480f"}`).
public func colourOfMetadata(_ metadata: String?) -> String? {
    guard let data = metadata?.data(using: .utf8),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let colour = object["colour"] as? String, !colour.isEmpty else { return nil }
    return colour
}

/// What the app does when the stranger leaves the room.
public enum AfterLeft: Equatable, Sendable {
    case searchAgain
    case waitForReturn
}

/// `timeout`: their network dropped, they may come back within seconds.
/// Anything else (`left`, `kicked`, ...): look for someone new.
public func afterLeft(_ reason: String?) -> AfterLeft {
    reason == "timeout" ? .waitForReturn : .searchAgain
}

/// How long the app waits for a stranger whose network dropped.
public let returnWindow: Duration = .seconds(20)

/// How often the app asks to be paired while it waits.
public let searchEvery: Duration = .seconds(1)
