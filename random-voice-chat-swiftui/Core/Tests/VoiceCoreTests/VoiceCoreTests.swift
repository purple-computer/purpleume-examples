import Foundation
import VoiceCore
import XCTest

/// Canned answers, and the bearer each request carried.
final class FakeTransport: Transport, @unchecked Sendable {
    private let lock = NSLock()
    private var answers: [Result<(status: Int, body: Data), Error>]
    private var seen: [String?] = []

    init(_ answers: [Result<(status: Int, body: Data), Error>]) {
        self.answers = answers
    }

    var bearers: [String?] {
        lock.lock()
        defer { lock.unlock() }
        return seen
    }

    func post(_ url: URL, bearer: String?) async throws -> (status: Int, body: Data) {
        try record(bearer).get()
    }

    /// Synchronous, so the lock is never held across an await.
    private func record(_ bearer: String?) -> Result<(status: Int, body: Data), Error> {
        lock.lock()
        defer { lock.unlock() }
        seen.append(bearer)
        return answers.removeFirst()
    }
}

final class MemoryDevices: DeviceStore, @unchecked Sendable {
    private let lock = NSLock()
    private var value: String?

    var device: String? { read() }

    func read() -> String? {
        lock.lock()
        defer { lock.unlock() }
        return value
    }

    func write(_ device: String) {
        lock.lock()
        defer { lock.unlock() }
        value = device
    }
}

func answer(_ status: Int, _ json: String = "") -> Result<(status: Int, body: Data), Error> {
    .success((status: status, body: Data(json.utf8)))
}

struct Refused: Error, LocalizedError {
    var errorDescription: String? { "Connection refused" }
}

let base = URL(string: "http://127.0.0.1:3001")!

final class VoiceAPITests: XCTestCase {
    func testKeepsTheDeviceIdFromTheFirstAnswerAndSendsItFromThenOn() async throws {
        let transport = FakeTransport([answer(200, #"{"status":"waiting","device":"d-1"}"#), answer(200, #"{"status":"waiting"}"#)])
        let store = MemoryDevices()
        let api = VoiceAPI(base: base, devices: store, transport: transport)
        let first = try await api.match()
        _ = try await api.match()
        XCTAssertEqual(first.status, "waiting")
        XCTAssertEqual(store.device, "d-1")
        XCTAssertEqual(transport.bearers, [nil, "d-1"])
    }

    func testABanIsAnAnswerNotAnError() async throws {
        let api = VoiceAPI(base: base, devices: MemoryDevices(), transport: FakeTransport([answer(403, #"{"status":"banned"}"#)]))
        let result = try await api.match()
        XCTAssertEqual(result.status, "banned")
    }

    func testTheServersErrorsAndAnEmpty204ForReport() async throws {
        let api = VoiceAPI(base: base, devices: MemoryDevices(), transport: FakeTransport([
            answer(429, #"{"error":"too many requests, slow down"}"#), answer(404, #"{"error":"no match"}"#), answer(204),
        ]))
        do {
            _ = try await api.match()
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e.message, "too many requests, slow down")
        }
        do {
            try await api.report()
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e.status, 404)
        }
        try await api.report()
    }

    func testAnUnreachableServerIsStatus0() async {
        let api = VoiceAPI(base: base, devices: MemoryDevices(), transport: FakeTransport([.failure(Refused())]))
        do {
            _ = try await api.match()
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e.status, 0)
            XCTAssertTrue(e.message.hasPrefix("Cannot reach the voice chat server at http://127.0.0.1:3001"), e.message)
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

final class VoiceTests: XCTestCase {
    func testAMatchNeedsAToken() {
        XCTAssertTrue(parseMatch(["status": "matched", "token": "jwt", "nickname": "Calm Otter", "colour": "#d9480f"]).matched)
        XCTAssertFalse(parseMatch(["status": "matched"]).matched)
        XCTAssertFalse(parseMatch(["status": "waiting"]).matched)
        XCTAssertEqual(parseMatch([:]).status, "waiting")
    }

    func testColours() {
        XCTAssertEqual(colourOfMetadata(##"{"colour":"#d9480f"}"##), "#d9480f")
        XCTAssertNil(colourOfMetadata(nil))
        XCTAssertNil(colourOfMetadata("not json"))
        XCTAssertEqual(colourValue("#d9480f"), 0xd9480f)
        XCTAssertEqual(colourValue("red"), 0x868e96)
        XCTAssertEqual(colourValue("#zzzzzz"), 0x868e96)
    }

    func testWaitsOnlyForADroppedStranger() {
        XCTAssertEqual(afterLeft("timeout"), .waitForReturn)
        XCTAssertEqual(afterLeft("left"), .searchAgain)
        XCTAssertEqual(afterLeft("kicked"), .searchAgain)
        XCTAssertEqual(afterLeft(nil), .searchAgain)
    }
}
