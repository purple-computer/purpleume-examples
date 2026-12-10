// swift-tools-version:5.9
// The logic of the app without SwiftUI or the SDK (Foundation only), so that
// `swift test --package-path Core` runs on a Mac and on Linux. The app uses it
// as a local package (App/project.yml).
import PackageDescription

let package = Package(
    name: "ChatCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "ChatCore", targets: ["ChatCore"]),
    ],
    targets: [
        .target(name: "ChatCore"),
        .testTarget(name: "ChatCoreTests", dependencies: ["ChatCore"]),
    ]
)
