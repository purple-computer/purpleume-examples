import Foundation
import StageCore
import XCTest

/// Answers every request with one canned result and records what was sent.
final class FakeHTTP: HTTPClient, @unchecked Sendable {
    struct Sent {
        let method: String
        let url: String
        let body: String?
        let bearer: String?
    }

    private let lock = NSLock()
    private let answer: Result<HTTPResult, Error>
    private var log: [Sent] = []

    init(_ status: Int, _ body: String) {
        answer = .success(HTTPResult(status: status, body: Data(body.utf8)))
    }

    init(failing error: Error) {
        answer = .failure(error)
    }

    var sent: [Sent] {
        lock.lock()
        defer { lock.unlock() }
        return log
    }

    func send(_ method: String, _ url: URL, json: Data?, bearer: String?) async throws -> HTTPResult {
        record(Sent(method: method, url: url.absoluteString, body: json.map { String(decoding: $0, as: UTF8.self) }, bearer: bearer))
        return try answer.get()
    }

    /// Synchronous, so the lock is never held across a suspension point.
    private func record(_ request: Sent) {
        lock.lock()
        defer { lock.unlock() }
        log.append(request)
    }
}

struct Refused: Error {}

final class TalksAPITests: XCTestCase {
    func api(_ http: FakeHTTP) -> TalksAPI {
        TalksAPI(base: URL(string: "http://127.0.0.1:3001/")!, http: http)
    }

    func testTokenSendsTheSessionAndTheInvitation() async throws {
        let http = FakeHTTP(200, #"{"token":"jwt","role":"speaker"}"#)
        let t = try await api(http).token(talkId: "t1", session: "sess", invite: "inv")
        XCTAssertEqual(t, TalkToken(token: "jwt", role: "speaker"))
        let r = try XCTUnwrap(http.sent.first)
        XCTAssertEqual(http.sent.count, 1)
        XCTAssertEqual(r.method, "POST")
        XCTAssertEqual(r.url, "http://127.0.0.1:3001/api/talks/t1/token")
        XCTAssertEqual(r.bearer, "sess")
        XCTAssertEqual(r.body, #"{"invite":"inv"}"#)
    }

    func testHostActionsCarryTheIdentity() async throws {
        let http = FakeHTTP(200, #"{"ok":true}"#)
        try await api(http).act(talkId: "t1", hostSession: "host", action: "remove", identity: "l-1", ban: true)
        XCTAssertEqual(http.sent.first?.url, "http://127.0.0.1:3001/api/talks/t1/remove")
        XCTAssertEqual(http.sent.first?.body, #"{"ban":true,"identity":"l-1"}"#)
        XCTAssertEqual(http.sent.first?.bearer, "host")
    }

    func testLiveTalksAreRead() async throws {
        let http = FakeHTTP(200, #"{"talks":[{"id":"a-b","topic":"Jazz","speakers":["Host","Ada"],"listeners":3}]}"#)
        let talks = try await api(http).liveTalks()
        XCTAssertEqual(talks, [LiveTalk(id: "a-b", topic: "Jazz", speakers: ["Host", "Ada"], listeners: 3)])
        XCTAssertEqual(http.sent.first?.method, "GET")
        XCTAssertNil(http.sent.first?.body)
    }

    func testTheServersErrorIsTheMessage() async {
        do {
            _ = try await api(FakeHTTP(403, #"{"error":"wrong passcode"}"#)).hostSignIn(passcode: "nope")
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e, APIError(status: 403, message: "wrong passcode"))
        } catch {
            XCTFail("unexpected \(error)")
        }
        do {
            _ = try await api(FakeHTTP(502, "<html>")).liveTalks()
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e.message, "The server answered 502")
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testAnUnreachableServerSaysWhere() async {
        do {
            _ = try await api(FakeHTTP(failing: Refused())).liveTalks()
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e.status, 0)
            XCTAssertTrue(e.message.hasPrefix("Cannot reach the server at http://127.0.0.1:3001"), e.message)
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

final class StageTests: XCTestCase {
    func testRoleAndTopicComeFromTheMetadata() {
        XCTAssertEqual(roleOf(#"{"role":"host","topic":"Jazz"}"#), .host)
        XCTAssertEqual(roleOf(#"{"role":"speaker"}"#), .speaker)
        XCTAssertEqual(roleOf(#"{"role":"admin"}"#), .listener)
        XCTAssertEqual(roleOf("not json"), .listener)
        XCTAssertEqual(roleOf(nil), .listener)
        XCTAssertEqual(topicOf(#"{"role":"host","topic":"Jazz"}"#), "Jazz")
        XCTAssertEqual(topicOf(nil), "")
    }

    func testTheHostComesFirstOnTheStage() {
        func p(_ id: String, _ role: Role) -> Person { Person(identity: id, name: id, role: role, isLocal: false, micMuted: false) }
        let (stage, audience) = splitStage([p("a", .speaker), p("l", .listener), p("host", .host)])
        XCTAssertEqual(stage.map(\.identity), ["host", "a"])
        XCTAssertEqual(audience.map(\.identity), ["l"])
    }

    func testHandsQueueInTheOrderTheyWereRaised() {
        let t = { (s: Double) in Date(timeIntervalSince1970: s) }
        var hands: [Hand] = []
        hands = afterHandMessage(hands, from: "ada", payload: handPayload(raised: true), sentAt: t(10))
        hands = afterHandMessage(hands, from: "bo", payload: handPayload(raised: true), sentAt: t(20))
        // Raised again: keeps its place.
        hands = afterHandMessage(hands, from: "ada", payload: handPayload(raised: true), sentAt: t(30))
        XCTAssertEqual(hands, [Hand(identity: "ada", at: t(10)), Hand(identity: "bo", at: t(20))])
        hands = afterHandMessage(hands, from: "ada", payload: handPayload(raised: false), sentAt: t(40))
        XCTAssertEqual(hands.map(\.identity), ["bo"])
        // Anything else lowers it; a message without a sender changes nothing.
        XCTAssertEqual(afterHandMessage(hands, from: "bo", payload: "{oops", sentAt: t(50)), [])
        XCTAssertEqual(afterHandMessage(hands, from: nil, payload: handPayload(raised: true), sentAt: t(60)), hands)
    }

    func testSomeoneWhoLeftTakesTheirHandAlong() {
        let hands = [Hand(identity: "ada", at: Date(timeIntervalSince1970: 1)), Hand(identity: "bo", at: Date(timeIntervalSince1970: 2))]
        XCTAssertEqual(onlyAudience(hands, audience: ["bo", "cy"]).map(\.identity), ["bo"])
    }

    func testStageMessagesCountOnlyFromTheServer() {
        XCTAssertEqual(parseStage(from: nil, payload: #"{"invite":"123.abc"}"#), .invite("123.abc"))
        XCTAssertEqual(parseStage(from: nil, payload: #"{"audience":true}"#), .audience)
        // From another participant: ignored, whatever it says.
        XCTAssertNil(parseStage(from: "l-1", payload: #"{"invite":"123.abc"}"#))
        XCTAssertNil(parseStage(from: nil, payload: "{}"))
        XCTAssertNil(parseStage(from: nil, payload: "not json"))
    }

    func testEndedMessages() {
        XCTAssertEqual(endedMessage(reason: "kicked"), "The host removed you from this talk.")
        XCTAssertEqual(endedMessage(reason: "room_closed"), "The talk has ended.")
        XCTAssertEqual(endedMessage(reason: "reconnect_failed"), "Left the talk: reconnect_failed")
    }
}
