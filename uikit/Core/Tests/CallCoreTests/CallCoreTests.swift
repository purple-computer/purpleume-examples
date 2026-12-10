import CallCore
import Foundation
import XCTest

/// Answers each request with the next canned result and records what was sent.
final class FakeHTTP: HTTPClient, @unchecked Sendable {
    struct Sent {
        let url: URL
        let json: [String: String]
        let bearer: String?
    }

    private let lock = NSLock()
    private var answers: [Result<HTTPResult, Error>]
    private(set) var sent: [Sent] = []

    init(_ answers: [Result<HTTPResult, Error>]) {
        self.answers = answers
    }

    func post(_ url: URL, json: Data, bearer: String?) async throws -> HTTPResult {
        let body = (try? JSONSerialization.jsonObject(with: json)) as? [String: String] ?? [:]
        return try record(Sent(url: url, json: body, bearer: bearer)).get()
    }

    /// Synchronous, so the lock is never held across an await.
    private func record(_ request: Sent) -> Result<HTTPResult, Error> {
        lock.lock()
        defer { lock.unlock() }
        sent.append(request)
        return answers.removeFirst()
    }
}

func ok(_ json: String, status: Int = 200) -> Result<HTTPResult, Error> {
    .success(HTTPResult(status: status, body: Data(json.utf8)))
}

struct Offline: Error {}

final class TokenServerTests: XCTestCase {
    let base = URL(string: "http://127.0.0.1:3001")!

    func testSignsInThenSendsTheSessionForAToken() async throws {
        let http = FakeHTTP([ok(#"{"session":"s.mac","identity":"u-1"}"#), ok(#"{"token":"eyJ.t.k"}"#)])
        let server = TokenServer(base: base, http: http)
        try await server.signIn(passcode: "a passcode of twelve", name: "Ada")
        let token = try await server.token(room: "standup")
        XCTAssertEqual(token, "eyJ.t.k")
        XCTAssertEqual(http.sent[0].url.absoluteString, "http://127.0.0.1:3001/api/sign-in")
        XCTAssertEqual(http.sent[0].json, ["passcode": "a passcode of twelve", "name": "Ada"])
        XCTAssertNil(http.sent[0].bearer)
        XCTAssertEqual(http.sent[1].url.absoluteString, "http://127.0.0.1:3001/api/token")
        XCTAssertEqual(http.sent[1].json, ["room": "standup"])
        XCTAssertEqual(http.sent[1].bearer, "s.mac")
    }

    func testATokenBeforeSignInIsRefusedWithoutARequest() async {
        let http = FakeHTTP([])
        let server = TokenServer(base: base, http: http)
        do {
            _ = try await server.token(room: "standup")
            XCTFail("expected an error")
        } catch let error as TokenServerError {
            XCTAssertEqual(error.status, 401)
        } catch {
            XCTFail("unexpected \(error)")
        }
        XCTAssertTrue(http.sent.isEmpty)
    }

    func testTheServersErrorTextIsShown() async {
        let server = TokenServer(base: base, http: FakeHTTP([ok(#"{"error":"wrong passcode"}"#, status: 403)]))
        do {
            try await server.signIn(passcode: "nope", name: "Ada")
            XCTFail("expected an error")
        } catch let error as TokenServerError {
            XCTAssertEqual(error, TokenServerError("wrong passcode", status: 403))
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testAnAnswerWithoutJSONSaysTheStatus() async {
        let server = TokenServer(base: base, http: FakeHTTP([ok("<html>bad gateway</html>", status: 502)]))
        do {
            try await server.signIn(passcode: "x", name: "Ada")
            XCTFail("expected an error")
        } catch let error as TokenServerError {
            XCTAssertEqual(error.message, "The token server answered 502.")
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testAnUnreachableServerNamesTheAddress() async {
        let server = TokenServer(base: base, http: FakeHTTP([.failure(Offline())]))
        do {
            try await server.signIn(passcode: "x", name: "Ada")
            XCTFail("expected an error")
        } catch let error as TokenServerError {
            XCTAssertTrue(error.message.hasPrefix("Cannot reach the token server at http://127.0.0.1:3001"), error.message)
            XCTAssertNil(error.status)
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testA200WithoutATokenIsAnError() async throws {
        let server = TokenServer(base: base, http: FakeHTTP([ok(#"{"session":"s"}"#), ok("{}")]))
        try await server.signIn(passcode: "x", name: "Ada")
        do {
            _ = try await server.token(room: "r")
            XCTFail("expected an error")
        } catch let error as TokenServerError {
            XCTAssertEqual(error.message, "The server sent no token.")
        }
    }
}

final class CallLogicTests: XCTestCase {
    func testRoomNames() {
        XCTAssertTrue(isValidRoomName("standup"))
        XCTAssertTrue(isValidRoomName("team-a_2"))
        XCTAssertTrue(isValidRoomName(String(repeating: "a", count: 64)))
        XCTAssertFalse(isValidRoomName(""))
        XCTAssertFalse(isValidRoomName(String(repeating: "a", count: 65)))
        XCTAssertFalse(isValidRoomName("with space"))
        XCTAssertFalse(isValidRoomName("ルーム"))
        XCTAssertFalse(isValidRoomName("a/b"))
    }

    func testWhoeverWasThereFirstStaysFirst() {
        XCTAssertEqual(arrivalOrder(previous: [], present: ["c", "a"]), ["a", "c"])
        XCTAssertEqual(arrivalOrder(previous: ["c", "a"], present: ["a", "b", "c"]), ["c", "a", "b"])
        XCTAssertEqual(arrivalOrder(previous: ["c", "a", "b"], present: ["b", "c"]), ["c", "b"])
        XCTAssertEqual(arrivalOrder(previous: ["x"], present: [String]()), [])
    }

    func testColumns() {
        XCTAssertEqual(gridColumns(tiles: 1), 1)
        XCTAssertEqual(gridColumns(tiles: 2), 1)
        XCTAssertEqual(gridColumns(tiles: 3), 2)
        XCTAssertEqual(gridColumns(tiles: 9), 2)
    }

    func testEndedMessages() {
        XCTAssertNil(endedMessage(reason: "client_initiated", errorReason: nil))
        XCTAssertEqual(endedMessage(reason: "kicked", errorReason: "kicked"), "You were removed from the call.")
        XCTAssertEqual(endedMessage(reason: "room_closed", errorReason: nil), "The call was closed.")
        XCTAssertEqual(endedMessage(reason: "forbidden", errorReason: "spending_limit"), "The account reached its monthly spending limit.")
        XCTAssertEqual(endedMessage(reason: "reconnect_failed", errorReason: nil), "The call ended: reconnect_failed")
    }

    func testFailureMessages() {
        XCTAssertEqual(failureMessage(code: "device_permission_denied", message: "x"), "Allow the camera and the microphone for the app in Settings.")
        XCTAssertTrue(failureMessage(code: "device_not_found", message: nil).contains("Simulator"))
        XCTAssertEqual(failureMessage(code: "timeout", message: "join timed out"), "timeout: join timed out")
        XCTAssertEqual(failureMessage(code: "timeout", message: ""), "timeout")
    }
}
