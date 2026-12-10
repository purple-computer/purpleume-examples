import Foundation
import XCTest
@testable import QualityCore

final class QualityTests: XCTestCase {
    func testBarsSymbolValuesAndLabels() {
        XCTAssertEqual(Quality.allCases.map(\.bars), [3, 2, 1, 0])
        XCTAssertEqual(Quality.excellent.symbolValue, 1)
        XCTAssertEqual(Quality.lost.symbolValue, 0)
        XCTAssertEqual(Quality.poor.accessibilityLabel, "Connection: poor")
        XCTAssertEqual(Quality(rawValue: "good"), .good)
        XCTAssertEqual(Quality.allCases.filter(\.isWeak), [.poor, .lost])
    }

    func testWhoseLinkIsWeak() {
        XCTAssertEqual(Quality.poor.describe(isYou: false), "Their connection is weak, not yours")
        XCTAssertTrue(Quality.poor.describe(isYou: true).hasPrefix("Your connection is weak"))
        XCTAssertEqual(Quality.good.describe(isYou: true), "Your connection is fine")
    }

    func testPoorWatchTellsOncePerWeakSpell() {
        var watch = PoorWatch(after: 20)
        let t0 = Date(timeIntervalSince1970: 1_000)
        XCTAssertFalse(watch.update(.poor, now: t0))
        XCTAssertFalse(watch.check(now: t0.addingTimeInterval(19)))
        // Still weak, but lost instead of poor: the same spell.
        XCTAssertFalse(watch.update(.lost, now: t0.addingTimeInterval(19.5)))
        XCTAssertTrue(watch.check(now: t0.addingTimeInterval(20)))
        XCTAssertFalse(watch.check(now: t0.addingTimeInterval(40)))
        // Good again: a new spell starts the count over.
        XCTAssertFalse(watch.update(.good, now: t0.addingTimeInterval(41)))
        XCTAssertFalse(watch.update(.poor, now: t0.addingTimeInterval(50)))
        XCTAssertTrue(watch.check(now: t0.addingTimeInterval(70)))
    }

    func testLogKeepsTheNewestAndReportsInUTC() {
        var log = QualityLog(capacity: 2)
        log.add(at: Date(timeIntervalSince1970: 0), who: "user-a", quality: .good)
        log.add(at: Date(timeIntervalSince1970: 60), who: "user-b", quality: .poor)
        log.add(at: Date(timeIntervalSince1970: 120), who: "user-a", quality: .lost)
        XCTAssertEqual(log.entries.map(\.who), ["user-b", "user-a"])
        XCTAssertEqual(log.report(room: "demo"), "room demo\n1970-01-01T00:01:00Z user-b poor\n1970-01-01T00:02:00Z user-a lost")
    }
}
