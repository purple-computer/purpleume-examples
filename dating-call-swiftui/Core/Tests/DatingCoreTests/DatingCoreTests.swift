import DatingCore
import Foundation
import XCTest

/// Answers each request with the next canned result and records what was sent.
final class FakeHTTP: HTTPClient, @unchecked Sendable {
    struct Sent {
        let method: String
        let path: String
        let json: [String: String]?
        let bearer: String?
    }

    private let lock = NSLock()
    private var answers: [Result<HTTPResult, Error>]
    private(set) var sent: [Sent] = []

    init(_ answers: [Result<HTTPResult, Error>]) {
        self.answers = answers
    }

    func send(_ method: String, _ url: URL, json: Data?, bearer: String?) async throws -> HTTPResult {
        let body = json.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: String] }
        return try record(Sent(method: method, path: url.path, json: body, bearer: bearer)).get()
    }

    /// Synchronous, so the lock is never held across a suspension point.
    private func record(_ request: Sent) -> Result<HTTPResult, Error> {
        lock.lock()
        defer { lock.unlock() }
        sent.append(request)
        return answers.removeFirst()
    }
}

func answer(_ json: String, status: Int = 200) -> Result<HTTPResult, Error> {
    .success(HTTPResult(status: status, body: Data(json.utf8)))
}

struct Offline: Error {}

let base = URL(string: "http://127.0.0.1:3001")!
let signedIn = answer(#"{"session":"s.mac","user":{"id":"alex","name":"Alex"},"matches":[{"id":"sam","name":"Sam"}]}"#)
let ringing = #"{"call":{"id":"call-1","state":"ringing","reason":null,"direction":"incoming","peer":{"id":"sam","name":"Sam"},"endedByMe":false}}"#

final class DatingServerTests: XCTestCase {
    func testSignInThenEveryRequestCarriesTheSession() async throws {
        let http = FakeHTTP([signedIn, answer(ringing)])
        let server = DatingServer(base: base, http: http)
        let (me, matches) = try await server.signIn(user: "alex")
        XCTAssertEqual(me, User(id: "alex", name: "Alex"))
        XCTAssertEqual(matches, [User(id: "sam", name: "Sam")])
        let call = try await server.poll()
        XCTAssertEqual(http.sent[1].method, "GET")
        XCTAssertNil(http.sent[1].json)
        XCTAssertEqual(http.sent[1].bearer, "s.mac")
        XCTAssertEqual(call?.id, "call-1")
        XCTAssertEqual(call?.incoming, true)
        XCTAssertNil(call?.reason)
        XCTAssertEqual(screenFor(call), .incoming)
    }

    func testNoCallIsNil() async throws {
        let server = DatingServer(base: base, http: FakeHTTP([signedIn, answer(#"{"call":null}"#)]))
        _ = try await server.signIn(user: "alex")
        let call = try await server.poll()
        XCTAssertNil(call)
    }

    func testTheTokenAndTheReportSendOnlyTheCallId() async throws {
        let http = FakeHTTP([signedIn, answer(#"{"token":"ey.t"}"#), answer("", status: 204)])
        let server = DatingServer(base: base, http: http)
        _ = try await server.signIn(user: "alex")
        let token = try await server.token(id: "call-1")
        XCTAssertEqual(token, "ey.t")
        try await server.report(id: "call-1")
        XCTAssertEqual(http.sent[1].path, "/api/token")
        XCTAssertEqual(http.sent[2].path, "/api/report")
        for i in 1...2 { XCTAssertEqual(http.sent[i].json, ["id": "call-1"]) }
    }

    func testARefusalCarriesTheServersWords() async throws {
        let server = DatingServer(base: base, http: FakeHTTP([signedIn, answer(#"{"error":"busy"}"#, status: 409)]))
        _ = try await server.signIn(user: "alex")
        do {
            _ = try await server.call(to: "sam")
            XCTFail("expected an error")
        } catch let error as ServerError {
            XCTAssertEqual(error.status, 409)
            XCTAssertEqual(callError(error.message, name: "Sam"), "Sam is in another call, or you are.")
        }
    }

    func testAnUnreachableServerSaysWhereItTried() async {
        let server = DatingServer(base: base, http: FakeHTTP([.failure(Offline())]))
        do {
            _ = try await server.signIn(user: "alex")
            XCTFail("expected an error")
        } catch let error as ServerError {
            XCTAssertTrue(error.message.hasPrefix("Cannot reach the server at http://127.0.0.1:3001"), error.message)
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

final class ScreensTests: XCTestCase {
    let sam = User(id: "sam", name: "Sam")

    func call(_ state: String, incoming: Bool = false, reason: String? = nil, endedByMe: Bool = false) -> CallInfo {
        CallInfo(id: "call-1", state: state, reason: reason, incoming: incoming, peer: sam, endedByMe: endedByMe)
    }

    func testTheScreenFollowsTheCall() {
        XCTAssertEqual(screenFor(nil), .matches)
        XCTAssertEqual(screenFor(call("ringing")), .outgoing)
        XCTAssertEqual(screenFor(call("ringing", incoming: true)), .incoming)
        XCTAssertEqual(screenFor(call("active")), .inCall)
        XCTAssertEqual(screenFor(call("ended", reason: "hung_up")), .matches)
    }

    func testWhyItEndedFromEachSide() {
        XCTAssertEqual(endedMessage(call("ended", reason: "declined")), "Sam declined the call.")
        XCTAssertNil(endedMessage(call("ended", incoming: true, reason: "declined", endedByMe: true)))
        XCTAssertEqual(endedMessage(call("ended", incoming: true, reason: "missed")), "Missed call from Sam.")
        XCTAssertEqual(endedMessage(call("ended", reason: "missed")), "Sam did not answer.")
        XCTAssertEqual(endedMessage(call("ended", reason: "hung_up")), "Sam hung up.")
        XCTAssertNil(endedMessage(call("ended", reason: "hung_up", endedByMe: true)))
        XCTAssertEqual(endedMessage(call("ended", reason: "reported", endedByMe: true)), "You reported Sam. They cannot call you again.")
        XCTAssertEqual(endedMessage(call("ended", reason: "moderation")), "The call ended: moderation flagged a video.")
    }

    func testAnEndedCallIsAnnouncedOnce() {
        XCTAssertTrue(justEnded(before: call("active"), now: call("ended", reason: "hung_up")))
        XCTAssertFalse(justEnded(before: call("ended", reason: "hung_up"), now: call("ended", reason: "hung_up")))
        XCTAssertFalse(justEnded(before: nil, now: call("ended", reason: "hung_up")))
        XCTAssertFalse(justEnded(before: call("active"), now: call("active")))
    }

    func testCallErrorsAndModerationNotices() {
        XCTAssertEqual(callError("blocked", name: "Sam"), "You cannot call Sam.")
        XCTAssertEqual(callError("you can only call your matches", name: "Sam"), "you can only call your matches")
        XCTAssertEqual(moderationNotice("flagged"), "Video hidden by moderation")
        XCTAssertNil(moderationNotice("off"))
        XCTAssertNil(moderationNotice(nil))
    }
}
