import XCTest
@testable import RosterCore

final class RosterTests: XCTestCase {
    private func m(_ id: String, local: Bool = false, mic: Media = .on) -> Member {
        Member(identity: id, name: id.uppercased(), isLocal: local, microphone: mic, camera: .off, quality: "good")
    }

    func testMedia() {
        XCTAssertEqual(mediaOf(published: false, muted: true), .off)
        XCTAssertEqual(mediaOf(published: true, muted: true), .muted)
        XCTAssertEqual(mediaOf(published: true, muted: false), .on)
    }

    func testYouFirstThenTheOrderOfArrival() {
        var list = orderRoster(previous: [], current: [m("b"), m("me", local: true), m("a")])
        XCTAssertEqual(list.map(\.identity), ["me", "b", "a"])
        // The dictionary comes back in another order: places stay, the newcomer goes last.
        list = orderRoster(previous: list, current: [m("c"), m("a"), m("me", local: true), m("b", mic: .muted)])
        XCTAssertEqual(list.map(\.identity), ["me", "b", "a", "c"])
        XCTAssertEqual(list[1].microphone, .muted)
    }

    func testDroppedWhileReconnecting() {
        let before = [m("me", local: true), m("a"), m("b")]
        XCTAssertEqual(droppedFrom(previous: before, current: [m("me", local: true), m("b")]).map(\.identity), ["a"])
    }

    func testLeftLines() {
        XCTAssertEqual(leftLine(name: "Ada", reason: "left"), "Ada left")
        XCTAssertEqual(leftLine(name: "Ada", reason: "timeout"), "Ada lost their connection")
        XCTAssertEqual(leftLine(name: "Ada", reason: nil), "Ada left while you were reconnecting")
        XCTAssertEqual(leftLine(name: "Ada", reason: "something_new"), "Ada left (something_new)")
    }

    func testRowLabel() {
        XCTAssertEqual(rowLabel(m("me", local: true, mic: .muted)), "ME (you), microphone muted, camera off, connection good")
    }
}
