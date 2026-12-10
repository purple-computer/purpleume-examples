import XCTest
@testable import ReconnectCore

final class ConnectionTests: XCTestCase {
    func testBannerAndBackLines() {
        XCTAssertEqual(reconnectingText(attempt: 2, delayMs: 480), "Connection lost. Reconnecting, attempt 2 (after 480 ms)...")
        XCTAssertEqual(reconnectedText(resumed: true), "Back in the call. The others did not notice.")
        XCTAssertTrue(reconnectedText(resumed: false).hasPrefix("Back in the call as a new session."))
    }

    func testRejoinOnlyWhereItCanWork() {
        let failed = endScreen(reason: "reconnect_failed")
        XCTAssertTrue(failed.canRejoin)
        XCTAssertTrue(failed.networkTest)
        XCTAssertTrue(endScreen(reason: "client_initiated").canRejoin)
        XCTAssertTrue(endScreen(reason: "region_at_capacity").canRejoin)
        for final in ["unauthorized", "kicked", "room_closed", "replaced"] {
            XCTAssertFalse(endScreen(reason: final).canRejoin, final)
        }
        // A reason a newer SDK may add: say it, and let the person try again.
        XCTAssertEqual(endScreen(reason: "something_new"), EndScreen("The call ended", "Reason: something_new.", canRejoin: true))
    }

    func testTheServersFinerReasonWins() {
        XCTAssertEqual(endScreen(reason: "forbidden", errorReason: "spending_limit").body, "The account reached its monthly spending limit.")
        XCTAssertFalse(endScreen(reason: "forbidden", errorReason: "free_allowance_exhausted").canRejoin)
        XCTAssertEqual(endScreen(reason: "kicked", errorReason: "banned").body, "You cannot join this room again.")
        XCTAssertEqual(endScreen(reason: "kicked", errorReason: "kicked").title, "You were removed from the call")
    }
}
