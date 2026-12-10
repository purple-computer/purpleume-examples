// swift-tools-version:5.9
// The app's logic without UIKit, SwiftUI or the SDK: it builds and tests on
// macOS and Linux with `swift test --package-path Core`.
import PackageDescription

let package = Package(
    name: "DeviceSwitchCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "DeviceSwitchCore", targets: ["DeviceSwitchCore"]),
    ],
    targets: [
        .target(name: "DeviceSwitchCore"),
        .testTarget(name: "DeviceSwitchCoreTests", dependencies: ["DeviceSwitchCore"]),
    ]
)
