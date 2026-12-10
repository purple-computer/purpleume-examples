// swift-tools-version:5.9
// The parts of the app that need neither a screen nor the purpleUMe SDK: the
// requests to the voice chat server, the match, the colours, and what to do
// when the stranger leaves. Foundation only, so the tests run on macOS and
// on Linux. The Xcode project (App/) uses it as a local package.
import PackageDescription

let package = Package(
    name: "VoiceCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "VoiceCore", targets: ["VoiceCore"]),
    ],
    targets: [
        .target(name: "VoiceCore"),
        .testTarget(name: "VoiceCoreTests", dependencies: ["VoiceCore"]),
    ]
)
