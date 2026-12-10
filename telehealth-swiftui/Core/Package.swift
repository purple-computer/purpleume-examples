// swift-tools-version:5.9
// The parts of the app that need neither a screen nor the purpleUMe SDK: the
// clinic server's routes, the waiting room's rules and the words of the
// visit. Foundation only, so `swift test` runs on macOS and on Linux. The
// Xcode project (App/) uses it as a local package.
import PackageDescription

let package = Package(
    name: "ClinicCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "ClinicCore", targets: ["ClinicCore"]),
    ],
    targets: [
        .target(name: "ClinicCore"),
        .testTarget(name: "ClinicCoreTests", dependencies: ["ClinicCore"]),
    ]
)
