import Foundation
import XCTest
@testable import MuteUnmuteCore

final class TokenReplyTests: XCTestCase {
    func testEndpointFromTheSetting() {
        XCTAssertEqual(TokenServer.endpoint(nil)?.absoluteString, "http://127.0.0.1:3001/api/token")
        XCTAssertEqual(TokenServer.endpoint("  ")?.absoluteString, "http://127.0.0.1:3001/api/token")
        XCTAssertEqual(TokenServer.endpoint("https://tokens.example.com/")?.absoluteString, "https://tokens.example.com/api/token")
        XCTAssertNil(TokenServer.endpoint("ftp://example.com"))
        XCTAssertNil(TokenServer.endpoint("not a url"))
    }

    func testRoomNames() {
        XCTAssertEqual(RoomName.normalize(" Demo-1 "), "demo-1")
        XCTAssertNil(RoomName.normalize("ab"))
        XCTAssertNil(RoomName.normalize("-abc"))
        XCTAssertNil(RoomName.normalize("../x"))
        XCTAssertNil(RoomName.normalize("caf\u{e9}"))
    }

    func testTheRequestCarriesTheSourcesAndLeavesOutAMissingSeat() throws {
        let body = try TokenRequest(room: "demo", name: "Ada", sources: ["microphone"]).json()
        XCTAssertEqual(String(decoding: body, as: UTF8.self), #"{"name":"Ada","room":"demo","sources":["microphone"]}"#)
        let again = try TokenRequest(room: "demo", name: "Ada", sources: ["microphone"], seat: "user-1.x").json()
        XCTAssertTrue(String(decoding: again, as: UTF8.self).contains(#""seat":"user-1.x""#))
    }

    func testAnswers() {
        let ok = TokenReply.parse(status: 200, body: Data(#"{"token":"t","seat":"s"}"#.utf8))
        XCTAssertEqual(try ok.get(), TokenGrant(token: "t", seat: "s"))
        let host = TokenReply.parse(status: 200, body: Data(#"{"token":"t","seat":"s","host":true}"#.utf8))
        XCTAssertEqual(try host.get().host, true)
        XCTAssertEqual(TokenReply.parse(status: 401, body: Data()), .failure(.wrongPasscode))
        XCTAssertEqual(TokenReply.parse(status: 400, body: Data(#"{"error":"room: 3 to 64"}"#.utf8)), .failure(.rejected("room: 3 to 64")))
        XCTAssertEqual(TokenReply.parse(status: 500, body: Data()), .failure(.serverError(500)))
        XCTAssertEqual(TokenReply.parse(status: 200, body: Data("<html>".utf8)), .failure(.badReply))
        XCTAssertEqual(TokenReply.parse(status: 200, body: Data(#"{"token":""}"#.utf8)), .failure(.badReply))
    }
}
