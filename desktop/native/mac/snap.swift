// chat-snap：Mac 版截图用的小程序（ADR-0034），作用和 Windows 的 native/windows.cs、ocr.cs 一样。
// 在 GitHub 的 Mac 机器上由 scripts/build-mac.cjs 编成两种芯片都能跑的 dist/chat-snap，跟着 App 一起 ad-hoc 签名。
// 截图快捷键开着时外壳让它一直开着（serve），一行一个请求，回答最后一行是「.」（和 windows.exe serve 一样，src/windowHelper.ts）：
//   list                     屏幕上看得见的普通窗口，从最上面到最下面，每行「窗口号 左 上 右 下」（点，和 Electron 的坐标一样）
//   parts / under x y        同上，每个窗口前面先列出它里面「占了大部分的那一块」（浏览器地址栏下面的网页）；
//                            under 只问 (x, y) 下面最上面那个窗口。要「辅助功能」权限，没有就只有窗口
//   shot 屏幕号 宽 高 文件 [不要截进去的窗口号…]
//                            用 ScreenCaptureKit 截一整块屏（macOS 14 起），按「宽 × 高」真实像素写成 BGRA 原始像素到文件，
//                            回答「ok 宽 高」；没权限回答「denied」，系统太旧回答「unsupported」，别的错「error」
//   request                  请系统把 Chat 放进「屏幕录制」的列表（第一次会弹系统的提示），回答「granted」或「denied」
// 也能直接跑一次：chat-snap list / parts / ocr 图片（认出来的文字从输出给出）/ selftest（GitHub 上检查小程序能用）。
// 只读窗口的位置和那块网页的位置，不读窗口标题和内容；截的画面只写到外壳给的临时文件，外壳读完就删。
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ScreenCaptureKit
import Vision

// MARK: - 输出

func emit(_ text: String) {
    FileHandle.standardOutput.write(text.data(using: .utf8)!)
}

// MARK: - 窗口

struct Win {
    let id: UInt32
    let pid: pid_t
    let rect: CGRect
}

/** 看得见的普通窗口（第 0 层：不要菜单栏、程序坞、桌面这些），从最上面到最下面 */
func topWindows() -> [Win] {
    guard let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        return []
    }
    var list: [Win] = []
    for w in info {
        guard (w[kCGWindowLayer as String] as? NSNumber)?.intValue == 0 else { continue }
        if let alpha = (w[kCGWindowAlpha as String] as? NSNumber)?.doubleValue, alpha < 0.01 { continue }
        guard let id = (w[kCGWindowNumber as String] as? NSNumber)?.uint32Value,
              let pid = (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
              let bounds = w[kCGWindowBounds as String] as? NSDictionary,
              let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
              rect.width >= 8, rect.height >= 8
        else { continue }
        list.append(Win(id: id, pid: pid, rect: rect))
        if list.count >= 500 { break }
    }
    return list
}

func line(_ id: UInt32, _ r: CGRect) -> String {
    "\(id) \(Int(r.minX.rounded())) \(Int(r.minY.rounded())) \(Int(r.maxX.rounded())) \(Int(r.maxY.rounded()))\n"
}

// MARK: - 浏览器网页那一块（辅助功能接口）

/** 这些浏览器要先告诉它「有辅助工具在用」，它才把网页的结构交出来（和读屏软件一样） */
let chromiumBrowsers: Set<String> = [
    "com.google.Chrome", "com.microsoft.edgemac", "com.brave.Browser", "company.thebrowser.Browser",
    "com.operasoftware.Opera", "com.vivaldi.Vivaldi",
]

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

func frame(_ element: AXUIElement) -> CGRect? {
    guard let pos = attribute(element, kAXPositionAttribute), let size = attribute(element, kAXSizeAttribute),
          CFGetTypeID(pos) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID()
    else { return nil }
    var point = CGPoint.zero
    var extent = CGSize.zero
    guard AXValueGetValue(pos as! AXValue, .cgPoint, &point), AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
    return CGRect(origin: point, size: extent)
}

func nearlySame(_ a: CGRect, _ b: CGRect) -> Bool {
    abs(a.minX - b.minX) < 4 && abs(a.minY - b.minY) < 4 && abs(a.width - b.width) < 4 && abs(a.height - b.height) < 4
}

/**
 * 窗口里「占了大部分的那一块」：宽至少是窗口的 60%、高至少 50% 的网页区域（AXWebArea）。
 * 浏览器地址栏下面的网页、Electron 程序标题栏下面的内容都是这种。只往大块里面找，按钮、侧边栏这些小块不要（和微信一样）
 */
func bigAreas(_ win: Win) -> [CGRect] {
    let app = AXUIElementCreateApplication(win.pid)
    AXUIElementSetMessagingTimeout(app, 0.2)
    if let bundle = NSRunningApplication(processIdentifier: win.pid)?.bundleIdentifier, chromiumBrowsers.contains(bundle) {
        AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    }
    // Electron 做的程序认这个
    AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    guard let windows = attribute(app, kAXWindowsAttribute) as? [AXUIElement] else { return [] }
    guard let top = windows.first(where: { frame($0).map { nearlySame($0, win.rect) } ?? false }) else { return [] }
    var queue: [(AXUIElement, Int)] = [(top, 0)]
    var found: [CGRect] = []
    var visited = 0
    while !queue.isEmpty && visited < 600 && found.count < 3 {
        let (element, depth) = queue.removeFirst()
        visited += 1
        guard let f = frame(element) else { continue }
        if depth > 0 && (f.width < win.rect.width * 0.6 || f.height < win.rect.height * 0.5) { continue }
        if depth > 0 && (attribute(element, kAXRoleAttribute) as? String) == "AXWebArea" {
            let area = f.intersection(win.rect)
            if !area.isNull && !nearlySame(area, win.rect) { found.append(area) }
            continue // 网页里面不再往下找
        }
        if depth < 14, let kids = attribute(element, kAXChildrenAttribute) as? [AXUIElement] {
            queue.append(contentsOf: kids.prefix(60).map { ($0, depth + 1) })
        }
    }
    return found.sorted { $0.width * $0.height < $1.width * $1.height }
}

final class PartsBox: @unchecked Sendable {
    private let lock = NSLock()
    private var parts: [UInt32: [CGRect]] = [:]
    func set(_ id: UInt32, _ list: [CGRect]) {
        lock.lock()
        parts[id] = list
        lock.unlock()
    }
    func snapshot() -> [UInt32: [CGRect]] {
        lock.lock()
        defer { lock.unlock() }
        return parts
    }
}

/** 问辅助功能的事放一个队列里一件件做：卡住的程序（超时 0.2 秒）也不会让两次请求挤在一起 */
let axQueue = DispatchQueue(label: "chat-snap.ax")

enum Mode { case list, parts, under }

func describe(_ mode: Mode, _ x: Double, _ y: Double) -> String {
    let wins = topWindows()
    var parts: [UInt32: [CGRect]] = [:]
    if mode != .list && AXIsProcessTrusted() {
        let box = PartsBox()
        let done = DispatchSemaphore(value: 0)
        axQueue.async {
            var asked = 0
            for w in wins {
                if asked >= 8 { break }
                let under = w.rect.contains(CGPoint(x: x, y: y))
                if mode == .under && !under { continue }
                if w.rect.width < 200 || w.rect.height < 150 {
                    if mode == .under { break } // 鼠标下最上面的是个小窗口：没有大块可找
                    continue
                }
                asked += 1
                box.set(w.id, bigAreas(w))
                if mode == .under { break }
            }
            done.signal()
        }
        // 到点就把问到的给出去，没问完的只有整个窗口
        _ = done.wait(timeout: .now() + (mode == .under ? 0.25 : 0.9))
        parts = box.snapshot()
    }
    var out = ""
    for w in wins {
        for r in parts[w.id] ?? [] { out += line(w.id, r) }
        out += line(w.id, w.rect)
    }
    return out
}

// MARK: - 截屏（ScreenCaptureKit）

final class Box<T>: @unchecked Sendable {
    var value: Result<T, Error>?
}

/** 在命令行小程序里等一个 async 调用做完 */
func runBlocking<T>(_ body: @escaping @Sendable () async throws -> T) throws -> T {
    let box = Box<T>()
    let done = DispatchSemaphore(value: 0)
    Task.detached {
        do { box.value = .success(try await body()) } catch { box.value = .failure(error) }
        done.signal()
    }
    done.wait()
    return try box.value!.get()
}

/** 每块屏的 SCDisplay 记着（每次现查要几十毫秒），找不到再查一次 */
var displayCache: [CGDirectDisplayID: Any] = [:]

@available(macOS 14.0, *)
func capture(_ displayID: CGDirectDisplayID, _ width: Int, _ height: Int, _ path: String, _ exclude: [UInt32]) throws -> (Int, Int) {
    var display = displayCache[displayID] as? SCDisplay
    var windows: [SCWindow] = []
    if display == nil || !exclude.isEmpty {
        let content = try runBlocking { try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true) }
        displayCache = Dictionary(content.displays.map { ($0.displayID, $0 as Any) }, uniquingKeysWith: { a, _ in a })
        display = content.displays.first { $0.displayID == displayID }
        windows = content.windows.filter { exclude.contains($0.windowID) }
    }
    guard let screen = display else { throw NSError(domain: "chat-snap", code: 1) }
    let filter = SCContentFilter(display: screen, excludingWindows: windows)
    let config = SCStreamConfiguration()
    config.width = width
    config.height = height
    config.showsCursor = false
    config.captureResolution = .best
    let image = try runBlocking { try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) }
    // BGRA（和 Electron 的 desktopCapturer 给的一样），按 sRGB 存：框选窗口当成 sRGB 画
    let w = image.width
    let h = image.height
    var data = Data(count: w * h * 4)
    let drawn = data.withUnsafeMutableBytes { raw -> Bool in
        guard let ctx = CGContext(
            data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        ) else { return false }
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        return true
    }
    guard drawn else { throw NSError(domain: "chat-snap", code: 2) }
    try data.write(to: URL(fileURLWithPath: path))
    return (w, h)
}

func shot(_ args: [String]) -> String {
    guard args.count >= 4, let id = UInt32(args[0]), let width = Int(args[1]), let height = Int(args[2]),
          width > 0, height > 0, width <= 16384, height <= 16384, args[3].hasPrefix("/")
    else { return "error\n" }
    guard #available(macOS 14.0, *) else { return "unsupported\n" }
    // 没有权限时不碰 ScreenCaptureKit：碰了系统会弹提示，外壳有自己的说明
    guard CGPreflightScreenCaptureAccess() else { return "denied\n" }
    let exclude = args.dropFirst(4).compactMap { UInt32($0) }
    do {
        let (w, h) = try capture(id, width, height, args[3], exclude)
        return "ok \(w) \(h)\n"
    } catch {
        // 屏幕变了（接上、拔掉显示器）：查一遍再试一次
        displayCache = [:]
        if let size = try? capture(id, width, height, args[3], exclude) { return "ok \(size.0) \(size.1)\n" }
        return CGPreflightScreenCaptureAccess() ? "error\n" : "denied\n"
    }
}

// MARK: - 提取文字（Vision，不联网）

func recognize(_ image: CGImage) throws -> String {
    func run(_ languages: [String]) throws -> [VNRecognizedTextObservation] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.recognitionLanguages = languages
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return request.results ?? []
    }
    // 优先中文（中文的模型也认英文）；系统太旧、没有中文时只认英文
    let found: [VNRecognizedTextObservation]
    if let chinese = try? run(["zh-Hans", "en-US"]) {
        found = chinese
    } else {
        found = try run(["en-US"])
    }
    // 按从上到下、从左到右排；差不多一样高的几块算同一行
    let sorted = found.sorted { $0.boundingBox.midY > $1.boundingBox.midY }
    var rows: [[VNRecognizedTextObservation]] = []
    for o in sorted {
        if let last = rows.last?.last, abs(last.boundingBox.midY - o.boundingBox.midY) < min(last.boundingBox.height, o.boundingBox.height) * 0.5 {
            rows[rows.count - 1].append(o)
        } else {
            rows.append([o])
        }
    }
    return rows
        .map { $0.sorted { $0.boundingBox.minX < $1.boundingBox.minX }.compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ") }
        .joined(separator: "\n")
}

func ocr(_ path: String) -> Int32 {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { return 1 }
    do {
        emit(try recognize(image) + "\n")
        return 0
    } catch {
        return 1
    }
}

// MARK: - 自检（GitHub 的 Mac 机器上跑：不用任何权限）

func selftest() -> Int32 {
    let w = 900
    let h = 220
    guard let ctx = CGContext(
        data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return 1 }
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 64), .foregroundColor: NSColor.black]
    NSAttributedString(string: "Chat 截图 2026", attributes: attrs).draw(at: NSPoint(x: 40, y: 70))
    NSGraphicsContext.restoreGraphicsState()
    guard let image = ctx.makeImage() else { return 1 }
    let text = (try? recognize(image)) ?? ""
    emit("ocr: \(text)\n")
    emit("windows: \(topWindows().count)\n")
    emit("screen recording: \(CGPreflightScreenCaptureAccess() ? "granted" : "not granted")\n")
    emit("accessibility: \(AXIsProcessTrusted() ? "granted" : "not granted")\n")
    return text.contains("Chat") && text.contains("2026") ? 0 : 1
}

// MARK: - 一直开着

func handle(_ request: String) -> String {
    let p = request.split(separator: " ").map(String.init)
    guard let command = p.first else { return "" }
    switch command {
    case "list": return describe(.list, 0, 0)
    case "parts": return describe(.parts, 0, 0)
    case "under":
        guard p.count >= 3, let x = Double(p[1]), let y = Double(p[2]) else { return describe(.list, 0, 0) }
        return describe(.under, x, y)
    case "shot": return shot(Array(p.dropFirst()))
    case "request": return CGRequestScreenCaptureAccess() ? "granted\n" : "denied\n"
    default: return ""
    }
}

func serve() -> Never {
    // 截屏要连上窗口服务器；这个小程序不在程序坞里出现
    NSApplication.shared.setActivationPolicy(.prohibited)
    _ = CGMainDisplayID()
    let reader = Thread {
        while let request = readLine() {
            emit(handle(request.trimmingCharacters(in: .whitespaces)) + ".\n")
        }
        exit(0) // 外壳关掉了输入：跟着退出
    }
    reader.start()
    RunLoop.main.run()
    exit(0)
}

let args = CommandLine.arguments.dropFirst()
switch args.first {
case "serve": serve()
case "list": emit(describe(.list, 0, 0))
case "parts": emit(describe(.parts, 0, 0))
case "ocr":
    guard args.count >= 2 else { exit(1) }
    exit(ocr(args[args.startIndex + 1]))
case "selftest": exit(selftest())
default:
    FileHandle.standardError.write("用法：chat-snap serve | list | parts | ocr 图片 | selftest\n".data(using: .utf8)!)
    exit(1)
}
