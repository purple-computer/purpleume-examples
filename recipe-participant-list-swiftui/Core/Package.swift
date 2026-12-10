// swift-tools-version:5.9
// The logic of the app without SwiftUI or the SDK (Foundation only), so that
// `swift test --package-path Core` runs on a Mac and on Linux. The app uses it
// as a local package (App/project.yml).
import PackageDescription

let package = Package(
    name: "RosterCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "RosterCore", targets: ["RosterCore"]),
    ],
    targets: [
        .target(name: "RosterCore"),
        .testTarget(name: "RosterCoreTests", dependencies: ["RosterCore"]),
    ]
)
