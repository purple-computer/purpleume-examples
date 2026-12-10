// swift-tools-version:5.9
// The parts of the app that need neither a screen nor the purpleUMe SDK: the
// requests to the random chat server and the words the app shows. Foundation
// only, so `swift test` runs on macOS and on Linux. The Xcode project (App/)
// uses it as a local package.
import PackageDescription

let package = Package(
    name: "RandomChatCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "RandomChatCore", targets: ["RandomChatCore"]),
    ],
    targets: [
        .target(name: "RandomChatCore"),
        .testTarget(name: "RandomChatCoreTests", dependencies: ["RandomChatCore"]),
    ]
)
