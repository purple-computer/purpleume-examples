import Foundation
import XCTest
@testable import ModerationCore

/// Records what the client sent and answers from a list.
final class FakeServer: @unchecked Sendable {
    private let lock = NSLock()
    private var answers: [(Int, String)]
    private(set) var requests: [(url: URL, passcode: String, body: [String: Any])] = []

    init(_ answers: [(Int, String)]) { self.answers = answers }

    var post: TokenClient.Post {
        { url, passcode, body in
            self.lock.lock()
            defer { self.lock.unlock() }
            let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
            self.requests.append((url, passcode, json))
            let (status, text) = self.answers.removeFirst()
            return (status, Data(text.utf8))
        }
    }
}

final class TokenClientTests: XCTestCase {
    func testSendsThePasscodeAndKeepsTheSeatForAFreshToken() async throws {
        let server = FakeServer([(200, #"{"token":"t1","seat":"s1"}"#), (200, #"{"token":"t2","seat":"s1"}"#)])
        let client = TokenClient(server: "http://127.0.0.1:3001/", passcode: "correct horse battery", room: "demo", name: "Ada", post: server.post)

        let first = try await client.fetch()
        let second = try await client.fetch()

        XCTAssertEqual(first, "t1")
        XCTAssertEqual(second, "t2")
        XCTAssertEqual(server.requests[0].url.absoluteString, "http://127.0.0.1:3001/api/token")
        XCTAssertEqual(server.requests[0].passcode, "correct horse battery")
        XCTAssertEqual(server.requests[0].body["room"] as? String, "demo")
        XCTAssertEqual(server.requests[0].body["name"] as? String, "Ada")
        XCTAssertNil(server.requests[0].body["seat"])
        XCTAssertEqual(server.requests[1].body["seat"] as? String, "s1")
    }

    func testTheServersWordsOnAnError() async {
        let server = FakeServer([(401, #"{"error":"wrong passcode"}"#)])
        let client = TokenClient(server: "http://127.0.0.1:3001", passcode: "x", room: "demo", name: "Ada", post: server.post)
        do {
            _ = try await client.fetch()
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? TokenError, TokenError("Token server: wrong passcode"))
        }
    }

    func testUnreachableServer() async {
        let client = TokenClient(server: "http://127.0.0.1:1", passcode: "x", room: "demo", name: "Ada") { _, _, _ in
            throw URLError(.cannotConnectToHost)
        }
        do {
            _ = try await client.fetch()
            XCTFail("expected an error")
        } catch {
            XCTAssertTrue("\(error)".hasPrefix("Cannot reach the token server at http://127.0.0.1:1"))
        }
    }

    func testReadTokenAnswer() throws {
        XCTAssertEqual(try readTokenAnswer(status: 200, body: Data(#"{"token":"t","seat":"s"}"#.utf8)).token, "t")
        XCTAssertThrowsError(try readTokenAnswer(status: 200, body: Data(#"{"token":"t"}"#.utf8))) {
            XCTAssertEqual($0 as? TokenError, TokenError("Token server: unexpected answer"))
        }
        XCTAssertThrowsError(try readTokenAnswer(status: 502, body: Data("<html>".utf8))) {
            XCTAssertEqual($0 as? TokenError, TokenError("Token server: HTTP 502"))
        }
    }
}
