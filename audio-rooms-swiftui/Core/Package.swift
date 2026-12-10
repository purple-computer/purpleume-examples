// swift-tools-version:5.9
// The parts of the audio rooms app that need neither a screen nor the
// purpleUMe SDK: the server's routes, roles from the token's metadata, the
// stage and the audience, the queue of raised hands and what a `stage`
// message means. Foundation only, so `swift test` runs on macOS and on Linux.
// The Xcode project (App/) uses it as a local package.
import PackageDescription

let package = Package(
    name: "StageCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "StageCore", targets: ["StageCore"]),
    ],
    targets: [
        .target(name: "StageCore"),
        .testTarget(name: "StageCoreTests", dependencies: ["StageCore"]),
    ]
)
