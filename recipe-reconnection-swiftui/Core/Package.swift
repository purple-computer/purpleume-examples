// swift-tools-version:5.9
// The logic of the app without SwiftUI or the SDK (Foundation only), so that
// `swift test --package-path Core` runs on a Mac and on Linux. The app uses it
// as a local package (App/project.yml).
import PackageDescription

let package = Package(
    name: "ReconnectCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "ReconnectCore", targets: ["ReconnectCore"]),
    ],
    targets: [
        .target(name: "ReconnectCore"),
        .testTarget(name: "ReconnectCoreTests", dependencies: ["ReconnectCore"]),
    ]
)
