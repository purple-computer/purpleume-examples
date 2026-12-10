import ClinicCore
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
let id = "0123456789abcdef01234567"

final class ClinicAPITests: XCTestCase {
    func testCheckInKeepsTheSessionForTheSameVisitOnly() async throws {
        let http = FakeHTTP([
            answer(#"{"status":"waiting","session":"p1"}"#),
            answer(#"{"status":"waiting","session":"p2"}"#),
            answer(#"{"status":"waiting","session":"p3"}"#),
        ])
        let api = ClinicAPI(base: base, http: http)
        let first = try await api.checkIn(visitId: id, name: "Ada", before: nil)
        XCTAssertEqual(first, PatientSession(visitId: id, session: "p1"))
        XCTAssertNil(http.sent[0].bearer)
        XCTAssertEqual(http.sent[0].json?["name"], "Ada")
        _ = try await api.checkIn(visitId: id, name: "Ada", before: first)
        XCTAssertEqual(http.sent[1].bearer, "p1")
        _ = try await api.checkIn(visitId: "ffffffffffffffffffffffff", name: "Ada", before: first)
        XCTAssertNil(http.sent[2].bearer, "a session of another visit is not sent")
    }

    func testStatusAndThePatientsTokenUseThePatientsSession() async throws {
        let me = PatientSession(visitId: id, session: "p1")
        let http = FakeHTTP([answer(#"{"status":"admitted"}"#), answer(#"{"token":"ey.t"}"#)])
        let api = ClinicAPI(base: base, http: http)
        let status = try await api.status(me)
        XCTAssertEqual(status, .admitted)
        let token = try await api.patientToken(me)
        XCTAssertEqual(token, "ey.t")
        XCTAssertEqual(http.sent[0].method, "GET")
        XCTAssertEqual(http.sent[0].path, "/api/visits/\(id)/status")
        XCTAssertEqual(http.sent[1].path, "/api/visits/\(id)/token")
        XCTAssertEqual(http.sent[1].bearer, "p1")
    }

    func testBeforeAdmitTheTokenRouteRefusesWithTheServersWords() async {
        let api = ClinicAPI(base: base, http: FakeHTTP([answer(#"{"error":"please wait: the clinician has not admitted you yet"}"#, status: 403)]))
        do {
            _ = try await api.patientToken(PatientSession(visitId: id, session: "p1"))
            XCTFail("expected an error")
        } catch let error as APIError {
            XCTAssertEqual(error, APIError(status: 403, "please wait: the clinician has not admitted you yet"))
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testTheCliniciansList() async throws {
        let http = FakeHTTP([answer(#"{"visits":[{"id":"\#(id)","status":"waiting","createdAt":1,"name":"Ada","waitingSince":1000},{"id":"\#(id)","status":"open","createdAt":2}],"now":5}"#)])
        let visits = try await ClinicAPI(base: base, http: http).visits(clinician: "c1")
        XCTAssertEqual(visits[0], Visit(id: id, status: .waiting, name: "Ada", waitingSince: 1000))
        XCTAssertEqual(visits[1], Visit(id: id, status: .open, name: nil, waitingSince: nil))
        XCTAssertEqual(http.sent[0].bearer, "c1")
    }

    func testAnUnreachableServerSaysWhereItTried() async {
        let api = ClinicAPI(base: base, http: FakeHTTP([.failure(Offline())]))
        do {
            _ = try await api.signIn(passcode: "passcode")
            XCTFail("expected an error")
        } catch let error as APIError {
            XCTAssertEqual(error.status, 0)
            XCTAssertTrue(error.message.hasPrefix("Cannot reach the clinic server at http://127.0.0.1:3001"), error.message)
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

final class WaitingTests: XCTestCase {
    func testTheVisitIdInAPastedText() {
        XCTAssertEqual(visitIdIn(id), id)
        XCTAssertEqual(visitIdIn("Your visit: \(id.uppercased()) see you soon"), id)
        XCTAssertEqual(visitIdIn("https://clinic.example.com/visit/\(id)"), id)
        XCTAssertNil(visitIdIn("0123456789abcdef0123456"))
        XCTAssertNil(visitIdIn("0123456789abcdef012345678"))
    }

    func testTheWaitingRoomStopsAskingAfterAnHour() {
        XCTAssertTrue(keepPolling(waited: 0))
        XCTAssertTrue(keepPolling(waited: giveUpAfterSeconds - 1))
        XCTAssertFalse(keepPolling(waited: giveUpAfterSeconds))
    }

    func testHowLongSomeoneHasWaited() {
        XCTAssertEqual(waitedFor(milliseconds: 59_000), "just now")
        XCTAssertEqual(waitedFor(milliseconds: 60_000), "1 min")
        XCTAssertEqual(waitedFor(milliseconds: 59 * 60_000), "59 min")
        XCTAssertEqual(waitedFor(milliseconds: 60 * 60_000), "1 h")
        XCTAssertEqual(waitedFor(milliseconds: 65 * 60_000), "1 h 5 min")
        XCTAssertEqual(visitLine(Visit(id: "x", status: .waiting, name: "Ada", waitingSince: 0), now: 120_000), "Waiting 2 min")
        XCTAssertEqual(visitLine(Visit(id: "x", status: .open, name: nil, waitingSince: nil), now: 0), "Nobody yet")
    }

    func testWhyTheVisitEndedAndErrors() {
        XCTAssertEqual(describeLeft(reason: "room_closed", errorReason: nil), "The visit has ended.")
        XCTAssertTrue(describeLeft(reason: "forbidden", errorReason: "spending_limit").contains("spending limit"))
        XCTAssertEqual(describeLeft(reason: "kicked", errorReason: "kicked"), "Left the visit: kicked")
        XCTAssertTrue(describeError(code: "device_not_found", message: nil).hasPrefix("No camera"))
        XCTAssertEqual(describeError(code: "timeout", message: "slow"), "timeout: slow")
    }
}
