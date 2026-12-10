import XCTest
@testable import AudioOnlyRoomCore

final class VoiceRoomTests: XCTestCase {
    func testMembers() {
        let rows = memberRows([
            MemberInput(identity: "user-b", name: "bob", microphoneMuted: true),
            MemberInput(identity: "user-me", name: "Zoe", isLocal: true, microphoneMuted: false),
            MemberInput(identity: "user-a", name: "Ann"),
        ])
        XCTAssertEqual(rows.map(\.title), ["Zoe (you)", "Ann", "bob"])
        XCTAssertEqual(rows.map(\.status), ["Microphone on", "Listening", "Muted"])
        XCTAssertEqual(rows.map(\.muted), [false, true, true])
    }

    func testAMemberWithoutANameShowsTheIdentity() {
        XCTAssertEqual(memberRows([MemberInput(identity: "user-1", name: "")])[0].title, "user-1")
    }

    func testStatusLine() {
        XCTAssertEqual(statusLine(state: "connected", interrupted: false, count: 1), "1 person in the room")
        XCTAssertEqual(statusLine(state: "connected", interrupted: false, count: 3), "3 people in the room")
        XCTAssertEqual(statusLine(state: "reconnecting", interrupted: false, count: 3), "Connection lost. Reconnecting...")
        // An interruption is said first: the person hears nothing and wonders why.
        XCTAssertTrue(statusLine(state: "connected", interrupted: true, count: 2).hasPrefix("Paused"))
    }

    func testChips() {
        let plain = outputChips(available: [.speaker, .receiver], route: "speaker")
        XCTAssertEqual(plain.map(\.output), [.speaker, .receiver])
        XCTAssertEqual(plain.filter(\.selected).map(\.output), [.speaker])

        let airpods = outputChips(available: [.speaker, .receiver, .bluetooth], route: "bluetooth")
        XCTAssertEqual(airpods.first, Chip(output: .bluetooth, title: "AirPods / Bluetooth", selected: true))

        let wired = outputChips(available: [.speaker, .receiver], route: "headphones")
        XCTAssertEqual(wired[1], Chip(output: .receiver, title: "Headphones", selected: true))
    }

    func testTheRoomClass() {
        XCTAssertTrue(isVoiceRoom(maxResolution: "audio"))
        XCTAssertFalse(isVoiceRoom(maxResolution: "720p"))
    }

    func testEndings() {
        XCTAssertNil(endedLine(reason: "client_initiated", serverReason: nil))
        XCTAssertEqual(endedLine(reason: "kicked", serverReason: "free_allowance_exhausted"), "The project's free allowance is used up.")
        XCTAssertEqual(endedLine(reason: "kicked", serverReason: "kicked"), "You were removed from the room.")
        XCTAssertEqual(endedLine(reason: "server_restart", serverReason: nil), "The call ended (server_restart).")
    }
}
