// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "MicrocodeCore",
  platforms: [
    .macOS(.v14),
    .iOS(.v18),
  ],
  products: [
    .library(name: "MicrocodeCore", targets: ["MicrocodeCore"]),
    .library(name: "MicrocodeUI", targets: ["MicrocodeUI"]),
  ],
  targets: [
    .target(
      name: "MicrocodeCore",
      path: "Sources/MicrocodeCore"
    ),
    .target(
      name: "MicrocodeUI",
      dependencies: ["MicrocodeCore"],
      path: "Sources/MicrocodeUI"
    ),
    .testTarget(
      name: "MicrocodeCoreTests",
      dependencies: ["MicrocodeCore"],
      path: "Tests/MicrocodeCoreTests"
    ),
  ]
)
