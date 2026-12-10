// The connection quality logic, apart from SwiftUI and the SDK so it can be
// tested with `swift test`, on Linux too: bars, symbol values and words for
// each quality, the watch on your own quality that suggests turning the camera
// off, and a log of changes for a support ticket.
import Foundation

/// The SDK's `ConnectionQuality`, by its raw value. `lost` means no media is flowing.
public enum Quality: String, CaseIterable, Sendable {
    case excellent, good, poor, lost

    /// Signal bars out of three.
    public var bars: Int {
        switch self {
        case .excellent: return 3
        case .good: return 2
        case .poor: return 1
        case .lost: return 0
        }
    }

    /// The `variableValue` of `Image(systemName: "cellularbars", variableValue:)`: 0 to 1.
    public var symbolValue: Double { Double(bars) / 3 }

    public var isWeak: Bool { self == .poor || self == .lost }

    /// What VoiceOver reads for the bars: the state in words, not a colour.
    public var accessibilityLabel: String {
        switch self {
        case .excellent: return "Connection: excellent"
        case .good: return "Connection: good"
        case .poor: return "Connection: poor"
        case .lost: return "Connection: lost"
        }
    }

    /// Whose link it is. Someone else's weak bars say the problem is on their
    /// side; your own name the usual causes.
    public func describe(isYou: Bool) -> String {
        switch self {
        case .excellent, .good: return isYou ? "Your connection is fine" : "Their connection is fine"
        case .poor: return isYou ? "Your connection is weak: weak Wi-Fi, a busy upload or a VPN" : "Their connection is weak, not yours"
        case .lost: return isYou ? "No media is getting through from you" : "No media is getting through from them"
        }
    }
}

/// Watches your own quality and says, once per weak spell, when it has been
/// `poor` or `lost` for `after` seconds. Quality events arrive only on a
/// change, so call `check` from a timer as well.
public struct PoorWatch: Sendable {
    public let after: TimeInterval
    private var since: Date?
    private var told = false

    public init(after: TimeInterval = 20) { self.after = after }

    /// Record a new quality. True when the suggestion should show now.
    public mutating func update(_ quality: Quality, now: Date) -> Bool {
        guard quality.isWeak else {
            since = nil
            told = false
            return false
        }
        if since == nil { since = now }
        return check(now: now)
    }

    /// True once, when the weak spell has lasted `after` seconds.
    public mutating func check(now: Date) -> Bool {
        guard let start = since, !told, now.timeIntervalSince(start) >= after else { return false }
        told = true
        return true
    }
}

/// The last `capacity` quality changes, oldest first: what to paste into a support ticket.
public struct QualityLog: Sendable {
    public struct Entry: Equatable, Sendable {
        public let at: Date
        public let who: String
        public let quality: Quality
    }

    public let capacity: Int
    public private(set) var entries: [Entry] = []

    public init(capacity: Int = 50) { self.capacity = capacity }

    public mutating func add(at: Date, who: String, quality: Quality) {
        entries.append(Entry(at: at, who: who, quality: quality))
        if entries.count > capacity { entries.removeFirst(entries.count - capacity) }
    }

    /// One line per change, UTC times. Identities only, no names.
    public func report(room: String) -> String {
        let utc = ISO8601DateFormatter()
        utc.timeZone = TimeZone(identifier: "UTC")
        return (["room \(room)"] + entries.map { "\(utc.string(from: $0.at)) \($0.who) \($0.quality.rawValue)" }).joined(separator: "\n")
    }
}
