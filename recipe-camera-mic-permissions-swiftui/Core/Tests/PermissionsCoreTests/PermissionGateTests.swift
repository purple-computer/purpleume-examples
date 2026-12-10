import XCTest
@testable import PermissionsCore

final class PermissionGateTests: XCTestCase {
    func testBeforeAnyQuestionItAsks() {
        XCTAssertEqual(decide(camera: .notDetermined, microphone: .notDetermined), .ask)
    }

    func testBothAllowedIsReadyWithBothSources() {
        let gate = decide(camera: .authorized, microphone: .authorized)
        XCTAssertEqual(gate, .ready)
        XCTAssertTrue(gate.canJoin)
        XCTAssertEqual(gate.sources, ["camera", "microphone"])
    }

    func testCameraRefusedJoinsWithTheMicrophoneOnly() {
        let gate = decide(camera: .denied, microphone: .authorized)
        XCTAssertEqual(gate, .cameraDenied)
        XCTAssertTrue(gate.canJoin)
        XCTAssertTrue(gate.offersSettings)
        XCTAssertEqual(gate.sources, ["microphone"])
    }

    func testCameraRestrictedJoinsWithTheMicrophoneButOffersNoSettings() {
        let gate = decide(camera: .restricted, microphone: .authorized)
        XCTAssertEqual(gate, .cameraRestricted)
        XCTAssertTrue(gate.canJoin)
        XCTAssertFalse(gate.offersSettings)
        XCTAssertEqual(gate.sources, ["microphone"])
    }

    func testMicrophoneRefusedOrRestrictedCannotJoinWhateverTheCamera() {
        for camera in Access.allCases {
            let denied = decide(camera: camera, microphone: .denied)
            XCTAssertEqual(denied, .microphoneDenied, "\(camera)")
            XCTAssertFalse(denied.canJoin)
            XCTAssertTrue(denied.offersSettings)
            XCTAssertEqual(denied.sources, [])

            let restricted = decide(camera: camera, microphone: .restricted)
            XCTAssertEqual(restricted, .microphoneRestricted, "\(camera)")
            XCTAssertFalse(restricted.canJoin)
            XCTAssertFalse(restricted.offersSettings)
        }
    }

    func testAnUndecidedDeviceAsksAgain() {
        // The microphone was allowed earlier, the camera never asked: Continue asks for the camera.
        XCTAssertEqual(decide(camera: .notDetermined, microphone: .authorized), .ask)
        // The camera was answered, the microphone not yet.
        XCTAssertEqual(decide(camera: .denied, microphone: .notDetermined), .ask)
        XCTAssertFalse(Gate.ask.canJoin)
    }

    func testEveryStateHasAMessage() {
        for camera in Access.allCases {
            for microphone in Access.allCases {
                XCTAssertFalse(decide(camera: camera, microphone: microphone).message.isEmpty)
            }
        }
    }

    func testCameraProblemsAfterJoining() {
        XCTAssertEqual(cameraProblem(code: "device_not_found"), "No camera found on this device. You are in the call with the microphone.")
        XCTAssertNotNil(cameraProblem(code: "device_in_use"))
        XCTAssertNotNil(cameraProblem(code: "device_permission_denied"))
        XCTAssertNil(cameraProblem(code: "timeout"))
    }
}
