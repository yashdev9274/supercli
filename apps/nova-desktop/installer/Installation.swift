import Foundation

enum InstallationError: LocalizedError {
  case invalidPayload
  case alreadyInstalled
  case invalidDestination

  var errorDescription: String? {
    switch self {
    case .invalidPayload: return "The Nova application is missing or damaged. Download the installer again."
    case .alreadyInstalled: return "Nova is already installed in this location."
    case .invalidDestination: return "Choose an Applications folder outside the installer."
    }
  }
}

enum Installation {
  static func validate(_ application: URL) throws {
    guard Bundle(url: application)?.bundleIdentifier == "ai.supercode.nova" else {
      throw InstallationError.invalidPayload
    }
    let verifier = Process()
    verifier.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
    verifier.arguments = ["--verify", "--deep", "--strict", application.path]
    verifier.standardOutput = FileHandle.nullDevice
    verifier.standardError = FileHandle.nullDevice
    try verifier.run()
    verifier.waitUntilExit()
    guard verifier.terminationStatus == 0 else { throw InstallationError.invalidPayload }
  }

  static func install(source: URL, directory: URL, replace: Bool) throws -> URL {
    let files = FileManager.default
    let folder = directory.resolvingSymlinksInPath().standardizedFileURL
    let payload = source.resolvingSymlinksInPath().standardizedFileURL
    guard !folder.path.hasPrefix("/Volumes/"),
      !folder.pathComponents.contains(where: { $0.hasSuffix(".app") }),
      folder != payload else { throw InstallationError.invalidDestination }
    var isDirectory: ObjCBool = false
    guard files.fileExists(atPath: folder.path, isDirectory: &isDirectory), isDirectory.boolValue else {
      throw InstallationError.invalidDestination
    }
    let destination = folder.appendingPathComponent("Nova.app")
    if files.fileExists(atPath: destination.path), !replace { throw InstallationError.alreadyInstalled }
    let nonce = UUID().uuidString
    let staged = folder.appendingPathComponent(".Nova-install-\(nonce).app")
    let backup = folder.appendingPathComponent(".Nova-backup-\(nonce).app")
    defer { try? files.removeItem(at: staged) }
    try validate(payload)
    try files.copyItem(at: payload, to: staged)
    try validate(staged)
    // Keep the previous app intact until the complete, verified copy is ready.
    let existing = files.fileExists(atPath: destination.path)
    if existing && !replace { throw InstallationError.alreadyInstalled }
    if existing { try files.moveItem(at: destination, to: backup) }
    do {
      try files.moveItem(at: staged, to: destination)
    } catch {
      if existing { try? files.moveItem(at: backup, to: destination) }
      throw error
    }
    if existing { try? files.removeItem(at: backup) }
    return destination
  }
}
