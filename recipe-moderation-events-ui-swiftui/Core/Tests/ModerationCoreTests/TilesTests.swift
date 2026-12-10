import XCTest
@testable import ModerationCore

final class TilesTests: XCTestCase {
    func testOverlayPerStateAndAction() {
        let blur = Flag(category: "violence", action: "blur")
        XCTAssertEqual(overlayFor(state: "flagged", flag: blur, failMode: "open", name: "Ada"), .caption("Blurred: violence"))
        XCTAssertEqual(overlayFor(state: "flagged", flag: Flag(category: "sexual", action: "block"), failMode: "open", name: "Ada"),
                       .card(title: "Hidden by moderation", detail: "Ada: sexual content"))
        XCTAssertEqual(overlayFor(state: "flagged", flag: Flag(category: "dangerous", action: "notify"), failMode: "open", name: "Ada"),
                       .badge("Flagged: dangerous content"))
        // Flagged before you joined: no event, so no category.
        XCTAssertEqual(overlayFor(state: "flagged", flag: nil, failMode: "open", name: "Ada"), .card(title: "Hidden by moderation", detail: "Ada"))
        XCTAssertEqual(overlayFor(state: "unavailable", flag: nil, failMode: "open", name: "Ada"), .badge("Not checked by moderation right now"))
        XCTAssertEqual(overlayFor(state: "unavailable", flag: nil, failMode: "closed", name: "Ada"),
                       .card(title: "Held back", detail: "Ada's video is not checked right now"))
        XCTAssertEqual(overlayFor(state: "paused", flag: nil, failMode: "open", name: "Ada"), .badge("Not checked by moderation (paused)"))
        XCTAssertEqual(overlayFor(state: "clear", flag: nil, failMode: "open", name: "Ada"), .badge("Checked"))
        XCTAssertEqual(overlayFor(state: "off", flag: nil, failMode: "open", name: "Ada"), .none)
    }

    func testFlagsFollowTheEvents() {
        let flag = Flag(category: "violence", action: "blur")
        var flags = applyModeration([:], publicationSid: "TR_1", state: "flagged", flag: flag)
        XCTAssertEqual(flags["TR_1"], flag)
        flags = applyModeration(flags, publicationSid: "TR_2", state: "flagged", flag: flag)
        flags = applyModeration(flags, publicationSid: "TR_1", state: "clear", flag: Flag(category: nil, action: nil))
        XCTAssertNil(flags["TR_1"])
        flags = applyModeration(flags, publicationSid: "TR_2", state: "paused", flag: Flag(category: nil, action: nil))
        XCTAssertTrue(flags.isEmpty)
    }

    func testLines() {
        XCTAssertEqual(moderationLine(name: "Ada", state: "flagged", flag: Flag(category: "violence", action: "blur"), reason: nil),
                       "Ada flagged: violence, action blur")
        XCTAssertEqual(moderationLine(name: "Ada", state: "paused", flag: Flag(category: nil, action: nil), reason: "quota"),
                       "Moderation paused for Ada's video (quota)")
        XCTAssertEqual(statusLine(available: true, videoModerated: false, unmoderatedReason: "region_none"), "Your video is not checked (region_none)")
        XCTAssertEqual(statusLine(available: false, videoModerated: true, unmoderatedReason: nil), "Moderation is down for this room")
    }
}
