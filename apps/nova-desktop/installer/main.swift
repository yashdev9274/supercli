import AppKit

@MainActor
final class InstallerDelegate: NSObject, NSApplicationDelegate {
  private var controller: InstallerWindow?

  func applicationDidFinishLaunching(_ notification: Notification) {
    guard let resources = Bundle.main.resourceURL else { NSApp.terminate(nil); return }
    let menu = NSMenu()
    let appItem = NSMenuItem()
    let appMenu = NSMenu()
    appMenu.addItem(withTitle: "Quit Install Nova", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appItem.submenu = appMenu
    menu.addItem(appItem)
    NSApp.mainMenu = menu
    controller = InstallerWindow(resources: resources)
    controller?.window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    controller?.canQuit == false ? .terminateCancel : .terminateNow
  }
}

MainActor.assumeIsolated {
  let application = NSApplication.shared
  let delegate = InstallerDelegate()
  application.delegate = delegate
  application.setActivationPolicy(.regular)
  withExtendedLifetime(delegate) { application.run() }
}
