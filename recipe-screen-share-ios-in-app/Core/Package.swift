// swift-tools-version:5.9
// The app's logic without UIKit, SwiftUI or the SDK: it builds and tests on
// macOS and Linux with `swift test --package-path Core`.
import PackageDescription

let package = Package(
    name: "ScreenShareCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "ScreenShareCore", targets: ["ScreenShareCore"]),
    ],
    targets: [
        .target(name: "ScreenShareCore"),
        .testTarget(name: "ScreenShareCoreTests", dependencies: ["ScreenShareCore"]),
    ]
)
