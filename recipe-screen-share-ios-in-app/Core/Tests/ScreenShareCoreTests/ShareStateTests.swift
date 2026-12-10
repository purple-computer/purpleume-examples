import XCTest
@testable import ScreenShareCore

final class ShareStateTests: XCTestCase {
    func testShareAndStop() {
        var s = ShareState.idle
        s = next(s, .tapShare); XCTAssertEqual(s, .starting)
        s = next(s, .started); XCTAssertEqual(s, .sharing)
        XCTAssertNotNil(sharingBanner(s))
        s = next(s, .tapStop); XCTAssertEqual(s, .stopping)
        s = next(s, .unpublished); XCTAssertEqual(s, .idle)
        XCTAssertNil(sharingBanner(s))
    }

    func testTheSystemEndsTheCapture() {
        XCTAssertEqual(next(.sharing, .unpublished), .idle)
    }

    func testARefusalGoesBackToIdle() {
        XCTAssertEqual(next(.starting, .failed("device_permission_denied")), .idle)
        XCTAssertEqual(shareProblem(code: "device_permission_denied"), "Screen recording was not allowed.")
        XCTAssertEqual(shareProblem(code: "forbidden"), "This call does not allow screen sharing.")
        XCTAssertEqual(shareProblem(code: "timeout"), "The screen share did not start (timeout).")
    }

    func testTapsWhileBusyChangeNothing() {
        XCTAssertEqual(next(.starting, .tapShare), .starting)
        XCTAssertEqual(next(.stopping, .tapStop), .stopping)
        XCTAssertEqual(next(.idle, .tapStop), .idle)
        XCTAssertFalse(shareButtonTitle(.starting).enabled)
        XCTAssertEqual(shareButtonTitle(.sharing).title, "Stop sharing")
    }

    func testAStopThatFailsKeepsSharing() {
        XCTAssertEqual(next(.stopping, .failed("not_connected")), .sharing)
    }
}
