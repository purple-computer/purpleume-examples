import Foundation
import XCTest
@testable import MuteUnmuteCore

final class MuteStateTests: XCTestCase {
    func testATileShowsTheBadgeAndTheVideoFromTheMutedFlags() {
        let on = tileState(TileInput(identity: "user-1", name: "Ada Lovelace", microphoneMuted: false, cameraMuted: false))
        XCTAssertFalse(on.microphoneOff)
        XCTAssertTrue(on.showsVideo)
        XCTAssertEqual(on.accessibilityLabel, "Ada Lovelace, microphone on, camera on")

        let off = tileState(TileInput(identity: "user-1", name: "Ada Lovelace", microphoneMuted: true, cameraMuted: true))
        XCTAssertTrue(off.microphoneOff)
        XCTAssertFalse(off.showsVideo)
        XCTAssertEqual(off.initials, "AL")
    }

    func testNothingPublishedCountsAsOff() {
        let t = tileState(TileInput(identity: "user-2", isLocal: true))
        XCTAssertTrue(t.microphoneOff)
        XCTAssertFalse(t.showsVideo)
        XCTAssertEqual(t.name, "user-2")
        XCTAssertEqual(t.accessibilityLabel, "user-2 (you), microphone off, camera off")
    }

    func testYouComeFirstThenByName() {
        let order = tiles([
            TileInput(identity: "user-b", name: "bob"),
            TileInput(identity: "user-me", name: "Zoe", isLocal: true),
            TileInput(identity: "user-a", name: "Ann"),
        ]).map(\.name)
        XCTAssertEqual(order, ["Zoe", "Ann", "bob"])
    }

    func testButtons() {
        XCTAssertEqual(buttonState(.microphone, mutedByPublisher: false, mutedByServer: false), ButtonState(label: "Mute", muted: false, byHost: false))
        XCTAssertEqual(buttonState(.microphone, mutedByPublisher: true, mutedByServer: false), ButtonState(label: "Unmute", muted: true, byHost: false))
        XCTAssertEqual(buttonState(.camera, mutedByPublisher: true, mutedByServer: false).label, "Turn camera on")
        // The host's mute wins, whatever you did.
        for mine in [false, true] {
            let b = buttonState(.microphone, mutedByPublisher: mine, mutedByServer: true)
            XCTAssertTrue(b.byHost)
            XCTAssertEqual(b.label, "The host turned your microphone off")
        }
    }

    func testNoticesAndProblems() {
        XCTAssertNil(hostNotice(microphoneByServer: false, cameraByServer: false))
        XCTAssertEqual(hostNotice(microphoneByServer: true, cameraByServer: false), "The host muted your microphone.")
        XCTAssertEqual(muteProblem(code: "forbidden", source: .microphone), "The host muted your microphone. Only the host can allow it again.")
        XCTAssertEqual(muteProblem(code: "timeout", source: .camera), "That did not work (timeout).")
    }

    func testHostsMuteGuestsOnly() {
        XCTAssertTrue(hostCanMute(identity: "user-0123456789abcdef"))
        XCTAssertFalse(hostCanMute(identity: "host-0123456789abcdef"))
    }

    func testTheMuteRequest() throws {
        let body = try MuteRequest(room: "demo", identity: "user-1", source: .camera, muted: true).json()
        XCTAssertEqual(String(decoding: body, as: UTF8.self), #"{"identity":"user-1","muted":true,"room":"demo","source":"camera"}"#)
    }
}
