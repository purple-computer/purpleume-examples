// The stats logic, apart from SwiftUI and the SDK so it can be tested with
// `swift test`, on Linux too: formatting, the thresholds that turn a number
// red, the last minute of samples, and the report Copy diagnostics writes.
import Foundation

/// One `room.stats()` result as plain values (the SDK's `RoomStats`, without the SDK).
public struct StatsPoint: Equatable, Sendable {
    public let rttMs: Double?
    /// Fraction 0 to 1, the worse of sending and receiving.
    public let packetLoss: Double?
    /// Bits per second.
    public let bitrateUp: Int
    public let bitrateDown: Int
    /// "udp", "tcp" or "relay".
    public let connectionType: String?
    /// Milliseconds since the Unix epoch.
    public let timestamp: Double

    public init(rttMs: Double?, packetLoss: Double?, bitrateUp: Int, bitrateDown: Int, connectionType: String?, timestamp: Double) {
        self.rttMs = rttMs
        self.packetLoss = packetLoss
        self.bitrateUp = bitrateUp
        self.bitrateDown = bitrateDown
        self.connectionType = connectionType
        self.timestamp = timestamp
    }
}

/// Round trip above this is shown in red.
public let rttLimitMs = 300.0
/// Packet loss above this fraction (3 %) is shown in red.
public let lossLimit = 0.03

// nil means not measured yet: the first values come a second or two after joining.
public func formatRtt(_ ms: Double?) -> String { ms.map { "\(Int($0.rounded())) ms" } ?? "-" }
public func formatLoss(_ fraction: Double?) -> String { fraction.map { String(format: "%.1f %%", $0 * 100) } ?? "-" }
public func formatKbps(_ bitsPerSecond: Int) -> String { "\(Int((Double(bitsPerSecond) / 1000).rounded())) kbit/s" }
public func formatPath(_ type: String?) -> String { type ?? "-" }

public func rttHigh(_ ms: Double?) -> Bool { (ms ?? 0) > rttLimitMs }
public func lossHigh(_ fraction: Double?) -> Bool { (fraction ?? 0) > lossLimit }

/// The last `capacity` samples, oldest first. At one sample every two seconds, 30 are the last minute.
public struct StatsHistory: Sendable {
    public let capacity: Int
    public private(set) var points: [StatsPoint] = []

    public init(capacity: Int = 30) { self.capacity = capacity }

    public var latest: StatsPoint? { points.last }

    public mutating func add(_ point: StatsPoint) {
        points.append(point)
        if points.count > capacity { points.removeFirst(points.count - capacity) }
    }

    /// After a reconnect: rates from before it would mislead.
    public mutating func clear() { points.removeAll() }

    /// The round trips for the sparkline, skipping samples not measured yet.
    public var rttSeries: [Double] { points.compactMap(\.rttMs) }
}

/// The JSON for a support ticket: room, node, your quality and the samples. No media and no participant names.
public func diagnosticsReport(room: String, roomSid: String, via: String, url: String, quality: String, points: [StatsPoint]) -> String {
    let utc = ISO8601DateFormatter()
    utc.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    utc.timeZone = TimeZone(identifier: "UTC")
    let samples: [[String: Any]] = points.map { p in
        [
            "timestamp": utc.string(from: Date(timeIntervalSince1970: p.timestamp / 1000)),
            "rttMs": p.rttMs ?? NSNull(),
            "packetLoss": p.packetLoss ?? NSNull(),
            "bitrateUp": p.bitrateUp,
            "bitrateDown": p.bitrateDown,
            "connectionType": p.connectionType ?? NSNull(),
        ]
    }
    let report: [String: Any] = [
        "room": room,
        "roomSid": roomSid,
        "connection": ["via": via, "url": url],
        "quality": quality,
        "samples": samples,
    ]
    let data = (try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])) ?? Data()
    return String(decoding: data, as: UTF8.self)
}
