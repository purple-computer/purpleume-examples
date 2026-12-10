import XCTest
@testable import DeviceSwitchCore

final class DeviceSwitchTests: XCTestCase {
    func testTheCameraButtonNamesTheOtherLens() {
        XCTAssertEqual(cameraButtonTitle(.front), "Back camera")
        XCTAssertEqual(cameraButtonTitle(.back), "Front camera")
        XCTAssertNil(cameraButtonTitle(nil))
    }

    func testRouteLabels() {
        XCTAssertEqual(routeLabel(.speaker), "Speaker")
        XCTAssertEqual(routeLabel(.receiver), "iPhone")
        XCTAssertEqual(routeLabel(.bluetooth), "Bluetooth")
        XCTAssertEqual(routeLabel(.other("CarPlay")), "CarPlay")
    }

    func testWithoutAHeadsetTheMenuHasSpeakerEarpieceAndAutomatic() {
        let menu = audioMenu(route: .speaker, available: [.speaker, .receiver])
        XCTAssertEqual(menu.map(\.output), [.speaker, .receiver, .automatic])
        XCTAssertEqual(menu.filter(\.checked).map(\.output), [.speaker])
        XCTAssertEqual(menu[1].title, "iPhone (earpiece)")
    }

    func testAirPodsComeFirstAndAreCheckedWhileTheyPlay() {
        let menu = audioMenu(route: .bluetooth, available: [.speaker, .receiver, .bluetooth])
        XCTAssertEqual(menu.map(\.output), [.bluetooth, .speaker, .receiver, .automatic])
        XCTAssertEqual(menu.filter(\.checked).map(\.output), [.bluetooth])
    }

    func testWiredHeadphonesTakeTheEarpieceLine() {
        let menu = audioMenu(route: .headphones, available: [.speaker, .receiver])
        XCTAssertEqual(menu[1].title, "Headphones")
        XCTAssertTrue(menu[1].checked)
    }

    func testAnUnknownRouteChecksNothing() {
        XCTAssertTrue(audioMenu(route: .other("AirPlay"), available: [.speaker, .receiver]).allSatisfy { !$0.checked })
    }

    func testProblems() {
        XCTAssertEqual(switchProblem(code: "device_not_found", camera: true), "This device has no other camera.")
        XCTAssertEqual(switchProblem(code: "device_not_found", camera: false), "No Bluetooth headset is connected.")
        XCTAssertEqual(switchProblem(code: "timeout", camera: false), "The switch did not work (timeout).")
    }
}
