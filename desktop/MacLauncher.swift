import AppKit
import Foundation

private let files = FileManager.default
private let info = Bundle.main.infoDictionary ?? [:]
private let directory = Bundle.main.bundleURL.deletingLastPathComponent()
private let locations = [directory, directory.deletingLastPathComponent(),
  URL(fileURLWithPath: info["JinrouRoot"] as? String ?? directory.path)]
private let root = locations.first { files.fileExists(atPath: $0.appendingPathComponent("desktop/mac-host.mjs").path) }
private let nvm = files.homeDirectoryForCurrentUser.appendingPathComponent(".nvm/versions/node")
private let versions = ((try? files.contentsOfDirectory(atPath: nvm.path)) ?? [])
  .sorted { $0.localizedStandardCompare($1) == .orderedDescending }
private let nodes = [info["JinrouNode"] as? String ?? "", "/opt/homebrew/bin/node", "/usr/local/bin/node"] +
  versions.map { nvm.appendingPathComponent($0).appendingPathComponent("bin/node").path }
private let node = nodes.first { files.isExecutableFile(atPath: $0) }

private enum LauncherError: LocalizedError {
  case missing, unready
  var errorDescription: String? {
    switch self {
    case .missing: return "请将启动器放在仓库根目录，并安装 Node.js 20 或更新版本。"
    case .unready: return "本地服务未能启动。请在仓库内运行 npm start 查看详情。"
    }
  }
}

private func host(check: Bool) throws -> (Process,Pipe,URL) {
  guard let root = root, let node = node else { throw LauncherError.missing }
  let p = Process(), output = Pipe(), input = Pipe()
  p.executableURL = URL(fileURLWithPath: node)
  p.currentDirectoryURL = root
  p.arguments = ["desktop/mac-host.mjs"] + (check ? ["--check"] : [])
  p.standardOutput = output
  p.standardInput = input
  try p.run()
  var buffer = Data()
  while !buffer.contains(10) && buffer.count < 512 {
    let piece = output.fileHandleForReading.availableData
    if piece.isEmpty { break }
    buffer.append(piece)
  }
  let line = String(decoding:buffer,as:UTF8.self).trimmingCharacters(in:.whitespacesAndNewlines)
  let urlText = check ? line.split(separator:" ").dropFirst().first.map(String.init) ?? "" : line
  guard urlText.hasPrefix("http://127.0.0.1:"), let url=URL(string:urlText), url.host == "127.0.0.1" else {
    if p.isRunning { p.terminate() }
    throw LauncherError.unready
  }
  if check { p.waitUntilExit(); print(line) }
  return (p,input,url)
}

@MainActor
private final class Launcher: NSObject, NSApplicationDelegate {
  var session:(Process,Pipe,URL)?
  func applicationDidFinishLaunching(_ note: Notification) {
    let main = NSMenu(), item=NSMenuItem(), menu=NSMenu()
    main.addItem(item); item.submenu=menu
    let show = menu.addItem(withTitle:"打开工作台", action:#selector(showStudio), keyEquivalent:"o")
    show.target=self
    let folder = menu.addItem(withTitle:"显示工程目录",action:#selector(showFolder),keyEquivalent:"f")
    folder.target=self
    menu.addItem(.separator())
    menu.addItem(withTitle:"退出人狼 Replay",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
    NSApp.mainMenu=main
    showStudio()
  }
  @objc func showFolder() {
    if let root=root { NSWorkspace.shared.open(root.appendingPathComponent("Workspace")) }
  }
  @objc func showStudio() {
    do {
      if session == nil { session = try host(check:false) }
      guard let url = session?.2 else { throw LauncherError.unready }
      let workspace=NSWorkspace.shared
      if let chrome=workspace.urlForApplication(withBundleIdentifier:"com.google.Chrome") {
        workspace.open([url],withApplicationAt:chrome,configuration:.init()) { _, error in
          if error != nil { DispatchQueue.main.async { NSWorkspace.shared.open(url) } }
        }
      } else { workspace.open(url) }
    } catch {
      let alert=NSAlert(error:error)
      alert.runModal()
      NSApp.terminate(nil)
    }
  }
  func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows:Bool)->Bool {
    showStudio(); return true
  }
  func applicationWillTerminate(_ note:Notification) {
    try? session?.1.fileHandleForWriting.close()
  }
}

if CommandLine.arguments.contains("--check") {
  _ = try host(check:true)
} else {
  MainActor.assumeIsolated {
    let app = NSApplication.shared, delegate=Launcher()
    app.setActivationPolicy(.regular)
    app.delegate=delegate
    withExtendedLifetime(delegate) { app.run() }
  }
}
