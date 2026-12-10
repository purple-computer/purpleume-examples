import Foundation
import MeetingCore
import XCTest

/// Answers each request with the next canned result and records what was sent.
final class FakeHTTP: HTTPClient, @unchecked Sendable {
    struct Sent {
        let url: String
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
        return try record(Sent(url: url.absoluteString, json: body, bearer: bearer)).get()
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

struct Refused: Error {}

final class MeetingAPITests: XCTestCase {
    func api(_ http: FakeHTTP, base: String = "http://127.0.0.1:3001") -> MeetingAPI {
        MeetingAPI(base: URL(string: base)!, http: http)
    }

    func testJoinTidiesTheTypedIdAndKeepsTheSession() async throws {
        let http = FakeHTTP([answer(#"{"session":"s.mac","identity":"u-1"}"#)])
        let a = try await api(http).join(meetingId: "  ABCDEFGHIJ-xyz ", name: "Ada")
        XCTAssertEqual(a, Attendee(meetingId: "abcdefghij-xyz", session: "s.mac", identity: "u-1"))
        XCTAssertEqual(http.sent.single.url, "http://127.0.0.1:3001/api/meetings/abcdefghij-xyz/join")
        XCTAssertEqual(http.sent.single.json, ["name": "Ada"])
        XCTAssertNil(http.sent.single.bearer)
    }

    func testTheTokenRouteGetsTheSessionAsBearer() async throws {
        let http = FakeHTTP([answer(#"{"token":"jwt"}"#)])
        let token = try await api(http, base: "http://x/").token(Attendee(meetingId: "m", session: "s.mac", identity: "u-1"))
        XCTAssertEqual(token, "jwt")
        XCTAssertEqual(http.sent.single.url, "http://x/api/meetings/m/token")
        XCTAssertEqual(http.sent.single.bearer, "s.mac")
    }

    func testANewMeetingSendsThePasscode() async throws {
        let http = FakeHTTP([answer(#"{"id":"abcdefghij-0123456789ab"}"#)])
        let id = try await api(http).newMeeting(passcode: "host passcode 12")
        XCTAssertEqual(id, "abcdefghij-0123456789ab")
        XCTAssertEqual(http.sent.single.url, "http://127.0.0.1:3001/api/meetings")
        XCTAssertEqual(http.sent.single.json, ["passcode": "host passcode 12"])
    }

    func testTheServersErrorIsTheMessage() async {
        do {
            _ = try await api(FakeHTTP([answer(#"{"error":"no such meeting"}"#, status: 404)])).join(meetingId: "nope", name: "Ada")
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e, APIError(status: 404, message: "no such meeting"))
        } catch {
            XCTFail("unexpected \(error)")
        }
        do {
            _ = try await api(FakeHTTP([answer("<html>", status: 502)])).newMeeting(passcode: "x")
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e.message, "The server answered 502")
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testAnUnreachableServerSaysWhere() async {
        do {
            _ = try await api(FakeHTTP([.failure(Refused())])).newMeeting(passcode: "pass")
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e.status, 0)
            XCTAssertTrue(e.message.hasPrefix("Cannot reach the server at http://127.0.0.1:3001"), e.message)
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

final class LayoutTests: XCTestCase {
    func testColumnsGrowWithTheSquareRoot() {
        XCTAssertEqual((0...10).map(columnsFor), [1, 1, 2, 2, 2, 3, 3, 3, 3, 3, 4])
    }

    func testScreenSharesComeFirstThenYou() {
        struct T { let id: String; let kind: TileKind; let local: Bool }
        let tiles = [T(id: "bo", kind: .camera, local: false), T(id: "me", kind: .camera, local: true),
                     T(id: "cy", kind: .camera, local: false), T(id: "bo-screen", kind: .screen, local: false)]
        XCTAssertEqual(orderTiles(tiles, kind: \.kind, isLocal: \.local).map(\.id), ["bo-screen", "me", "bo", "cy"])
    }

    func testASecondTapGoesBackToTheGrid() {
        XCTAssertEqual(toggleSpotlight(nil, tapped: "a/camera"), "a/camera")
        XCTAssertNil(toggleSpotlight("a/camera", tapped: "a/camera"))
        XCTAssertEqual(toggleSpotlight("a/camera", tapped: "b/camera"), "b/camera")
    }

    func testTheSpotlightFollowsWhoIsThereAndANewShareTakesIt() {
        let present = [tileKey("a", .camera), tileKey("b", .screen)]
        XCTAssertEqual(nextSpotlight("a/camera", present: present), "a/camera")
        XCTAssertNil(nextSpotlight("gone/camera", present: present))
        // Nothing in the spotlight: a share that just started takes it.
        XCTAssertEqual(nextSpotlight(nil, present: present, newShare: "b/screen"), "b/screen")
        // Something you chose stays.
        XCTAssertEqual(nextSpotlight("a/camera", present: present, newShare: "b/screen"), "a/camera")
    }

    func testWhoeverWasThereFirstStaysFirst() {
        XCTAssertEqual(arrivalOrder(previous: ["c", "a"], present: ["a", "b", "c"]), ["c", "a", "b"])
        XCTAssertEqual(arrivalOrder(previous: ["c", "a", "b"], present: ["b", "c"]), ["c", "b"])
    }

    func testLeftMessages() {
        XCTAssertEqual(leftMessage(reason: "client_initiated"), "You left the meeting.")
        XCTAssertEqual(leftMessage(reason: "kicked"), "You were removed from the meeting.")
        XCTAssertEqual(leftMessage(reason: "room_closed"), "The meeting was closed.")
        XCTAssertEqual(leftMessage(reason: "reconnect_failed"), "The call ended: reconnect_failed")
    }
}

extension Array {
    var single: Element {
        precondition(count == 1, "expected one element, got \(count)")
        return self[0]
    }
}
