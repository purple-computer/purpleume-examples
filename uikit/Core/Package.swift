// swift-tools-version:5.9
// The parts of the app that need neither a screen nor the purpleUMe SDK: the
// requests to the token server, room names, the order of the tiles and the
// words for a call that ended. Foundation only, so `swift test` runs on macOS
// and on Linux. The Xcode project (App/) uses it as a local package.
import PackageDescription

let package = Package(
    name: "CallCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "CallCore", targets: ["CallCore"]),
    ],
    targets: [
        .target(name: "CallCore"),
        .testTarget(name: "CallCoreTests", dependencies: ["CallCore"]),
    ]
)
