import Foundation
import XCTest
@testable import StatsCore

final class StatsTests: XCTestCase {
    private func point(_ rtt: Double?, loss: Double? = nil, at ms: Double = 0) -> StatsPoint {
        StatsPoint(rttMs: rtt, packetLoss: loss, bitrateUp: 1_234_567, bitrateDown: 499, connectionType: "udp", timestamp: ms)
    }

    func testFormattingAndDashesBeforeTheFirstMeasurement() {
        XCTAssertEqual(formatRtt(41.6), "42 ms")
        XCTAssertEqual(formatRtt(nil), "-")
        XCTAssertEqual(formatLoss(0.0123), "1.2 %")
        XCTAssertEqual(formatLoss(nil), "-")
        XCTAssertEqual(formatKbps(1_234_567), "1235 kbit/s")
        XCTAssertEqual(formatKbps(499), "0 kbit/s")
        XCTAssertEqual(formatPath(nil), "-")
        XCTAssertEqual(formatPath("relay"), "relay")
    }

    func testThresholds() {
        XCTAssertTrue(rttHigh(301))
        XCTAssertFalse(rttHigh(300))
        XCTAssertFalse(rttHigh(nil))
        XCTAssertTrue(lossHigh(0.031))
        XCTAssertFalse(lossHigh(0.03))
        XCTAssertFalse(lossHigh(nil))
    }

    func testHistoryKeepsTheLastMinuteAndClears() {
        var history = StatsHistory(capacity: 3)
        for i in 0..<5 { history.add(point(Double(i), at: Double(i))) }
        XCTAssertEqual(history.points.map(\.rttMs), [2, 3, 4])
        history.add(point(nil, at: 5))
        XCTAssertEqual(history.rttSeries, [3, 4])
        XCTAssertNil(history.latest?.rttMs)
        history.clear()
        XCTAssertTrue(history.points.isEmpty)
    }

    func testDiagnosticsReport() throws {
        let text = diagnosticsReport(room: "demo", roomSid: "rm_1", via: "edge", url: "wss://x/rtc", quality: "good",
                                     points: [point(12, loss: nil, at: 1_000)])
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
        XCTAssertEqual(json["room"] as? String, "demo")
        XCTAssertEqual((json["connection"] as? [String: Any])?["via"] as? String, "edge")
        let sample = try XCTUnwrap((json["samples"] as? [[String: Any]])?.first)
        XCTAssertEqual(sample["timestamp"] as? String, "1970-01-01T00:00:01.000Z")
        XCTAssertEqual(sample["rttMs"] as? Double, 12)
        XCTAssertTrue(sample["packetLoss"] is NSNull)
    }
}
