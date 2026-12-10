import Foundation
import RandomChatCore
import XCTest

/// Answers each request with the next canned result and records what was sent.
final class FakeHTTP: HTTPClient, @unchecked Sendable {
    struct Sent {
        let path: String
        let bearer: String?
    }

    private let lock = NSLock()
    private var answers: [Result<HTTPResult, Error>]
    private var log: [Sent] = []

    init(_ answers: [Result<HTTPResult, Error>]) {
        self.answers = answers
    }

    var sent: [Sent] {
        lock.lock()
        defer { lock.unlock() }
        return log
    }

    func post(_ url: URL, bearer: String?) async throws -> HTTPResult {
        try record(Sent(path: url.path, bearer: bearer)).get()
    }

    /// Synchronous, so the lock is never held across an await.
    private func record(_ request: Sent) -> Result<HTTPResult, Error> {
        lock.lock()
        defer { lock.unlock() }
        log.append(request)
        return answers.removeFirst()
    }
}

func answer(_ status: Int, _ json: String = "{}") -> Result<HTTPResult, Error> {
    .success(HTTPResult(status: status, body: Data(json.utf8)))
}

struct Refused: Error, LocalizedError {
    var errorDescription: String? { "Connection refused" }
}

let key = #"{"key":"u-00000000-0000-0000-0000-000000000000"}"#
let base = URL(string: "http://127.0.0.1:3001")!

final class ChatServerTests: XCTestCase {
    func testGetsAKeyOnceThenSendsItWithEveryRequest() async throws {
        let http = FakeHTTP([answer(200, key), answer(200, #"{"status":"waiting"}"#), answer(200, #"{"status":"waiting"}"#)])
        let s = ChatServer(base: base, http: http)
        let first = try await s.match()
        let second = try await s.match()
        XCTAssertEqual(first, .waiting)
        XCTAssertEqual(second, .waiting)
        XCTAssertEqual(http.sent.map(\.path), ["/api/visitor", "/api/match", "/api/match"])
        XCTAssertNil(http.sent[0].bearer)
        XCTAssertEqual(http.sent[2].bearer, "u-00000000-0000-0000-0000-000000000000")
    }

    func testAMatchCarriesTheTokenForTheNewRoom() async throws {
        let s = ChatServer(base: base, http: FakeHTTP([answer(200, key), answer(200, #"{"status":"matched","token":"ey.abc"}"#)]))
        let result = try await s.match()
        XCTAssertEqual(result, .matched(token: "ey.abc"))
    }

    func test403IsBanned429IsSlowDown() async throws {
        let s = ChatServer(base: base, http: FakeHTTP([answer(200, key), answer(403), answer(429)]))
        let first = try await s.match()
        let second = try await s.match()
        XCTAssertEqual(first, .banned)
        XCTAssertEqual(second, .slow)
    }

    func testLeaveBeforeHavingAKeySendsNothing() async throws {
        let http = FakeHTTP([])
        try await ChatServer(base: base, http: http).leave()
        XCTAssertTrue(http.sent.isEmpty)
    }

    func testReportIsTrueOnlyFor204() async throws {
        let s = ChatServer(base: base, http: FakeHTTP([answer(204, ""), answer(404, #"{"error":"no match"}"#)]))
        let first = try await s.report()
        let second = try await s.report()
        XCTAssertTrue(first)
        XCTAssertFalse(second)
    }

    func testTokenErrorsCarryTheServersWords() async {
        let s = ChatServer(base: base, http: FakeHTTP([answer(404, #"{"error":"no match"}"#)]))
        do {
            _ = try await s.token()
            XCTFail("expected an error")
        } catch let e as ServerError {
            XCTAssertEqual(e, ServerError("no match", status: 404))
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testAnUnreachableServerSaysWhereItTried() async {
        let s = ChatServer(base: base, http: FakeHTTP([.failure(Refused())]))
        do {
            _ = try await s.match()
            XCTFail("expected an error")
        } catch let e as ServerError {
            XCTAssertEqual(e.message, "Cannot reach the server at http://127.0.0.1:3001 (Connection refused)")
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

final class WordsTests: XCTestCase {
    func testWhyTheOtherPersonLeft() {
        XCTAssertTrue(peerLeftMessage("left").hasPrefix("The other person left."))
        XCTAssertTrue(peerLeftMessage(nil).hasPrefix("The other person left."))
        XCTAssertTrue(peerLeftMessage("banned").hasPrefix("The other person was removed."))
        XCTAssertTrue(peerLeftMessage("moderation").contains("by moderation"))
    }

    func testLeavingYourselfSaysNothingBeingRemovedOrOutOfMinutesStopsTheSearch() {
        XCTAssertNil(endedMessage(reason: "client_initiated", errorReason: nil))
        XCTAssertEqual(endedMessage(reason: "kicked", errorReason: "banned"), "You were removed from the call.")
        XCTAssertTrue(endsSearching(reason: "kicked", errorReason: "moderation"))
        XCTAssertTrue(endsSearching(reason: "forbidden", errorReason: "spending_limit"))
        XCTAssertTrue(endedMessage(reason: "forbidden", errorReason: "spending_limit")!.contains("spending limit"))
        XCTAssertFalse(endsSearching(reason: "room_closed", errorReason: nil))
        XCTAssertFalse(endsSearching(reason: "reconnect_failed", errorReason: nil))
    }

    func testModerationNotices() {
        XCTAssertEqual(moderationNotice("flagged"), "Hidden by moderation")
        XCTAssertEqual(moderationNotice("paused"), "Video is not being checked right now")
        XCTAssertNil(moderationNotice("clear"))
        XCTAssertNil(moderationNotice(nil))
    }

    func testChatLinesAreTrimmedAndCapped() {
        XCTAssertNil(chatLine("   "))
        XCTAssertEqual(chatLine("  hi \n"), "hi")
        XCTAssertEqual(chatLine(String(repeating: "x", count: maxLine + 50))?.count, maxLine)
    }
}
