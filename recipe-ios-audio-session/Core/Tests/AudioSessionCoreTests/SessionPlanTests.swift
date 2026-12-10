import XCTest
@testable import AudioSessionCore

final class SessionPlanTests: XCTestCase {
    func testAVideoCallPlaysOnTheSpeaker() {
        XCTAssertEqual(sessionPlan(.video), SessionPlan(category: "playAndRecord", mode: "videoChat",
                                                        options: ["allowBluetoothHFP", "allowBluetoothA2DP", "defaultToSpeaker"]))
    }

    func testAVoiceCallUsesTheEarpieceAndVoiceProcessing() {
        let plan = sessionPlan(.voice)
        XCTAssertEqual(plan.mode, "voiceChat")
        XCTAssertFalse(plan.options.contains("defaultToSpeaker"))
    }

    func testBluetoothCanBeLeftOut() {
        XCTAssertEqual(sessionPlan(.voice, bluetooth: false).options, [])
        XCTAssertEqual(sessionPlan(.video, bluetooth: false).options, ["defaultToSpeaker"])
    }

    func testEveryStyleRecordsAndPlays() {
        for style in CallStyle.allCases { XCTAssertEqual(sessionPlan(style).category, "playAndRecord") }
    }

    func testInterruptions() {
        XCTAssertEqual(interruptionAction(began: true, shouldResume: false), .showPaused)
        XCTAssertEqual(interruptionAction(began: false, shouldResume: true), .reactivate)
        XCTAssertEqual(interruptionAction(began: false, shouldResume: false), .offerResume)
    }

    func testRouteChanges() {
        XCTAssertEqual(routeAction(reason: "oldDeviceUnavailable"), .headsetRemoved)
        XCTAssertEqual(routeAction(reason: "newDeviceAvailable"), .relabel)
        XCTAssertEqual(routeAction(reason: "override"), .relabel)
    }

    func testOutputLabels() {
        XCTAssertEqual(outputLabel(portType: "Speaker"), "Speaker")
        XCTAssertEqual(outputLabel(portType: "Receiver"), "iPhone")
        XCTAssertEqual(outputLabel(portType: "BluetoothHFP"), "Bluetooth")
        XCTAssertEqual(outputLabel(portType: nil), "No output")
        XCTAssertEqual(outputLabel(portType: "AirPlay"), "AirPlay")
    }
}
