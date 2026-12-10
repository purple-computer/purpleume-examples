import Foundation
import XCTest
@testable import ChatCore

final class ChatTests: XCTestCase {
    private func line(_ id: Int, mine: Bool = false) -> ChatLine {
        ChatLine(id: id, from: "Ada", text: "hi \(id)", at: Date(timeIntervalSince1970: 0), mine: mine, status: mine ? .sending : .received)
    }

    func testDraftCheck() {
        XCTAssertEqual(draftError("  \n"), "Type a message")
        XCTAssertNil(draftError("hello"))
        XCTAssertNil(draftError(String(repeating: "a", count: 4096)))
        // Bytes, not characters: 1366 three-byte characters are 4098 bytes.
        XCTAssertEqual(draftError(String(repeating: "あ", count: 1366)), "At most 4096 bytes")
    }

    func testNewestLinesAndStatus() {
        var lines: [ChatLine] = []
        for i in 0..<5 { lines = appendLine(lines, line(i), max: 3) }
        XCTAssertEqual(lines.map(\.id), [2, 3, 4])
        lines = appendLine(lines, line(9, mine: true), max: 3)
        lines = markLine(lines, id: 9, .sent)
        XCTAssertEqual(lines.last?.status, .sent)
        XCTAssertEqual(lines.first?.status, .received)
    }

    func testComposerFollowsTheMessageConnection() {
        XCTAssertTrue(canSend(.open, allowed: true))
        XCTAssertFalse(canSend(.connecting, allowed: true))
        XCTAssertFalse(canSend(.open, allowed: false))
        XCTAssertEqual(composerHint(.connecting, allowed: true), "Connecting the chat...")
        XCTAssertEqual(composerHint(.open, allowed: false), "Your token does not allow sending messages")
        XCTAssertEqual(composerHint(.unavailable, allowed: true), "Chat is not offered in this room")
        XCTAssertEqual(ChatState(rawValue: "open"), .open)
    }

    func testTimeOf() {
        let utc = TimeZone(identifier: "UTC")!
        XCTAssertEqual(timeOf(Date(timeIntervalSince1970: 14 * 3600 + 5 * 60), zone: utc), "14:05")
    }
}
