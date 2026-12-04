import Foundation

let files = FileManager.default
let root = files.temporaryDirectory.appendingPathComponent("nova-install-test-\(UUID().uuidString)")
try files.createDirectory(at: root, withIntermediateDirectories: true)
defer { try? files.removeItem(at: root) }
let source = root.appendingPathComponent("Payload.app")
let destination = root.appendingPathComponent("Applications")
try files.createDirectory(at: source.appendingPathComponent("Contents/Resources"), withIntermediateDirectories: true)
try files.createDirectory(at: source.appendingPathComponent("Contents/MacOS"), withIntermediateDirectories: true)
try files.createDirectory(at: destination, withIntermediateDirectories: true)
try files.copyItem(at: URL(fileURLWithPath: "/usr/bin/true"), to: source.appendingPathComponent("Contents/MacOS/Nova"))
let plist: [String: Any] = ["CFBundleIdentifier": "ai.supercode.nova", "CFBundleExecutable": "Nova", "CFBundlePackageType": "APPL"]
try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0).write(to: source.appendingPathComponent("Contents/Info.plist"))

func sign() throws {
  let process = Process()
  process.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
  process.arguments = ["--force", "--sign", "-", source.path]
  try process.run()
  process.waitUntilExit()
  precondition(process.terminationStatus == 0, "Could not sign fixture")
}
func assertMarker(_ app: URL, _ expected: String) throws {
  let actual = try String(contentsOf: app.appendingPathComponent("Contents/Resources/marker"), encoding: .utf8)
  precondition(actual == expected)
}
func expectFailure(_ operation: () throws -> Void) {
  do { try operation(); fatalError("Expected operation to fail") } catch {}
}

try Data("first".utf8).write(to: source.appendingPathComponent("Contents/Resources/marker"))
try sign()
let installed = try Installation.install(source: source, directory: destination, replace: false)
try assertMarker(installed, "first")
print("PASS: signed app installs into selected folder")
expectFailure { _ = try Installation.install(source: source, directory: destination, replace: false) }
try assertMarker(installed, "first")
print("PASS: existing app is preserved without replacement approval")

try Data("second".utf8).write(to: source.appendingPathComponent("Contents/Resources/marker"))
try sign()
_ = try Installation.install(source: source, directory: destination, replace: true)
try assertMarker(installed, "second")
print("PASS: replacement installs verified new payload")

try Data("tampered".utf8).write(to: source.appendingPathComponent("Contents/Resources/marker"))
expectFailure { _ = try Installation.install(source: source, directory: destination, replace: true) }
try assertMarker(installed, "second")
print("PASS: damaged payload cannot replace an existing app")
expectFailure { _ = try Installation.install(source: source, directory: source, replace: true) }
expectFailure { _ = try Installation.install(source: source, directory: root.appendingPathComponent("Missing"), replace: true) }
let leftovers = try files.contentsOfDirectory(atPath: destination.path).filter { $0.hasPrefix(".Nova-") }
precondition(leftovers.isEmpty)
print("PASS: invalid destinations rejected and staging files cleaned")

if let payloadPath = CommandLine.arguments.dropFirst().first {
  let realDestination = root.appendingPathComponent("Real Applications")
  try files.createDirectory(at: realDestination, withIntermediateDirectories: true)
  let result = try Installation.install(source: URL(fileURLWithPath: payloadPath), directory: realDestination, replace: false)
  try Installation.validate(result)
  print("PASS: complete release payload installs and validates in a temporary folder")
}
