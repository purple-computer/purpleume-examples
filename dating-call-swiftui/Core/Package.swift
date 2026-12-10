// swift-tools-version:5.9
// The parts of the app that need neither a screen nor the purpleUMe SDK: the
// server's routes, which screen a call means, and what to say when it ends.
// Foundation only, so `swift test` runs on macOS and on Linux. The Xcode
// project (App/) uses it as a local package.
import PackageDescription

let package = Package(
    name: "DatingCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "DatingCore", targets: ["DatingCore"]),
    ],
    targets: [
        .target(name: "DatingCore"),
        .testTarget(name: "DatingCoreTests", dependencies: ["DatingCore"]),
    ]
)
