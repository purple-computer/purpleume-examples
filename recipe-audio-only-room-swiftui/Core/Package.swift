// swift-tools-version:5.9
// The app's logic without UIKit, SwiftUI or the SDK: it builds and tests on
// macOS and Linux with `swift test --package-path Core`.
import PackageDescription

let package = Package(
    name: "AudioOnlyRoomCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "AudioOnlyRoomCore", targets: ["AudioOnlyRoomCore"]),
    ],
    targets: [
        .target(name: "AudioOnlyRoomCore"),
        .testTarget(name: "AudioOnlyRoomCoreTests", dependencies: ["AudioOnlyRoomCore"]),
    ]
)
