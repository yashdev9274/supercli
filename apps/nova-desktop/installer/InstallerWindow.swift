import AppKit
import AVFoundation

@MainActor
final class InstallerBackground: NSView {
  private let poster = CALayer()
  private let playerLayer = AVPlayerLayer()
  private let shade = CAGradientLayer()
  private let player = AVQueuePlayer()
  private var looper: AVPlayerLooper?
  private var observer: NSObjectProtocol?

  init(resources: URL) {
    super.init(frame: .zero)
    wantsLayer = true
    layer?.backgroundColor = NSColor.black.cgColor
    poster.contents = NSImage(contentsOf: resources.appendingPathComponent("site-bg-poster.jpg"))?.cgImage(forProposedRect: nil, context: nil, hints: nil)
    poster.contentsGravity = .resizeAspectFill
    poster.masksToBounds = true
    layer?.addSublayer(poster)
    playerLayer.player = player
    playerLayer.videoGravity = .resizeAspectFill
    playerLayer.masksToBounds = true
    layer?.addSublayer(playerLayer)
    shade.colors = [NSColor.black.withAlphaComponent(0.4).cgColor, NSColor.black.withAlphaComponent(0.75).cgColor]
    layer?.addSublayer(shade)
    player.isMuted = true
    let item = AVPlayerItem(url: resources.appendingPathComponent("site-bg.mp4"))
    looper = AVPlayerLooper(player: player, templateItem: item)
    observer = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.updatePlayback() }
    }
    updatePlayback()
  }

  required init?(coder: NSCoder) { nil }

  func updatePlayback(visible: Bool = true) {
    let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    playerLayer.isHidden = reduced
    if reduced || !visible { player.pause() } else { player.play() }
  }

  override func layout() {
    super.layout()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    poster.frame = bounds
    playerLayer.frame = bounds
    shade.frame = bounds
    CATransaction.commit()
  }
}

@MainActor
final class InstallerWindow: NSObject, NSWindowDelegate {
  let window: NSWindow
  private let resources: URL
  private let background: InstallerBackground
  private let status = NSTextField(wrappingLabelWithString: "Install Nova to your Applications folder.")
  private let progress = NSProgressIndicator()
  private let installButton = NSButton(title: "Install Nova", target: nil, action: nil)
  private let locationButton = NSButton(title: "Choose location…", target: nil, action: nil)
  private var directory = URL(fileURLWithPath: "/Applications", isDirectory: true)
  private var installed: URL?
  private var installing = false
  var canQuit: Bool { !installing }

  init(resources: URL) {
    self.resources = resources
    background = InstallerBackground(resources: resources)
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 820, height: 540), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    super.init()
    window.title = "Install Nova"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.backgroundColor = .black
    window.minSize = NSSize(width: 640, height: 460)
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentView = background

    let icon = NSImageView()
    icon.image = NSImage(contentsOf: resources.appendingPathComponent("Nova.icns"))
    icon.imageScaling = .scaleProportionallyUpOrDown
    icon.setAccessibilityLabel("Nova")
    icon.widthAnchor.constraint(equalToConstant: 80).isActive = true
    icon.heightAnchor.constraint(equalToConstant: 80).isActive = true
    let title = NSTextField(labelWithString: "Welcome to Nova")
    title.font = .systemFont(ofSize: 34, weight: .medium)
    title.textColor = .white
    title.alignment = .center
    status.font = .systemFont(ofSize: 15)
    status.textColor = NSColor.white.withAlphaComponent(0.85)
    status.alignment = .center
    progress.style = .spinning
    progress.controlSize = .small
    progress.isDisplayedWhenStopped = false
    installButton.target = self
    installButton.action = #selector(install)
    installButton.bezelStyle = .rounded
    installButton.controlSize = .large
    installButton.keyEquivalent = "\r"
    installButton.contentTintColor = .white
    locationButton.target = self
    locationButton.action = #selector(chooseLocation)
    locationButton.bezelStyle = .inline
    locationButton.contentTintColor = NSColor.white.withAlphaComponent(0.85)
    let stack = NSStackView(views: [icon, title, status, progress, installButton, locationButton])
    stack.orientation = .vertical
    stack.alignment = .centerX
    stack.spacing = 18
    stack.translatesAutoresizingMaskIntoConstraints = false
    background.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: background.centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: background.centerYAnchor, constant: 8),
      stack.widthAnchor.constraint(equalTo: background.widthAnchor, multiplier: 0.8),
      status.widthAnchor.constraint(equalTo: stack.widthAnchor),
      installButton.widthAnchor.constraint(greaterThanOrEqualToConstant: 190),
    ])
    window.center()
  }

  @objc private func chooseLocation() {
    let panel = NSOpenPanel()
    panel.title = "Choose where to install Nova"
    panel.prompt = "Choose folder"
    panel.canChooseDirectories = true
    panel.canChooseFiles = false
    panel.allowsMultipleSelection = false
    panel.canCreateDirectories = true
    panel.directoryURL = directory
    panel.beginSheetModal(for: window) { [weak self] response in
      guard response == .OK, let url = panel.url, let self else { return }
      self.directory = url
      self.status.stringValue = "Install Nova in \(url.path)."
    }
  }

  @objc private func install() {
    if let installed {
      NSWorkspace.shared.openApplication(at: installed, configuration: NSWorkspace.OpenConfiguration()) { [weak self] _, error in
        DispatchQueue.main.async {
          if let error { self?.status.stringValue = "Nova couldn’t open: \(error.localizedDescription)" }
          else { NSApp.terminate(nil) }
        }
      }
      return
    }
    guard !installing else { return }
    let destination = directory.appendingPathComponent("Nova.app")
    if NSRunningApplication.runningApplications(withBundleIdentifier: "ai.supercode.nova").contains(where: { $0.bundleURL?.standardizedFileURL == destination.standardizedFileURL }) {
      showError("Quit Nova before replacing the installed app, then try again.")
      return
    }
    let exists = FileManager.default.fileExists(atPath: destination.path)
    if exists {
      let alert = NSAlert()
      alert.messageText = "Replace the existing Nova app?"
      alert.informativeText = "This replaces only Nova.app in \(directory.path). Your conversations and settings are kept."
      alert.addButton(withTitle: "Replace Nova")
      alert.addButton(withTitle: "Cancel")
      guard alert.runModal() == .alertFirstButtonReturn else { return }
    }
    installing = true
    installButton.isEnabled = false
    locationButton.isEnabled = false
    status.stringValue = "Installing Nova…"
    progress.startAnimation(nil)
    let source = resources.appendingPathComponent("Nova.app")
    let folder = directory
    Task {
      do {
        let result = try await Task.detached(priority: .userInitiated) {
          try Installation.install(source: source, directory: folder, replace: exists)
        }.value
        installed = result
        status.stringValue = "Nova is installed and ready to open."
        installButton.title = "Open Nova"
        locationButton.isHidden = true
      } catch {
        status.stringValue = "Installation couldn’t finish. Try another location or check folder permissions."
        showError(error.localizedDescription)
        locationButton.isEnabled = true
      }
      installing = false
      progress.stopAnimation(nil)
      installButton.isEnabled = true
    }
  }

  private func showError(_ message: String) {
    let alert = NSAlert()
    alert.messageText = "Nova couldn’t be installed"
    alert.informativeText = message
    alert.addButton(withTitle: "OK")
    alert.beginSheetModal(for: window)
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool { !installing }
  func windowDidMiniaturize(_ notification: Notification) { background.updatePlayback(visible: false) }
  func windowDidDeminiaturize(_ notification: Notification) { background.updatePlayback() }
}
