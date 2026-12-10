// swift-tools-version:5.9
// The parts of the meeting app that need neither a screen nor the purpleUMe
// SDK: the server's three routes, the grid's columns, the order of the tiles
// and the spotlight. Foundation only, so `swift test` runs on macOS and on
// Linux. The Xcode project (App/) uses it as a local package.
import PackageDescription

let package = Package(
    name: "MeetingCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "MeetingCore", targets: ["MeetingCore"]),
    ],
    targets: [
        .target(name: "MeetingCore"),
        .testTarget(name: "MeetingCoreTests", dependencies: ["MeetingCore"]),
    ]
)
