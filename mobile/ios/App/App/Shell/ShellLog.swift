import Foundation

/// 外壳自己的日志：没有 Mac 调试，推送到没到、来电界面怎么走的只能靠它。
/// 存在 App 的 Caches 里，最多留 200 KB（超了砍掉前一半）。「设置 → 关于」里能导出（ChatShell.exportLog）。
/// 不记消息内容、token、Cookie（ADR-0011），只记事情和 id。
enum ShellLog {
    private static let queue = DispatchQueue(label: "chat.shell.log")
    private static let maxBytes = 200_000

    static var fileURL: URL {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("shell.log")
    }

    private static let stamp: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    static func write(_ message: String) {
        let line = "\(stamp.string(from: Date())) \(message)\n"
        #if DEBUG
        print("[shell] \(message)")
        #endif
        queue.async {
            let url = fileURL
            guard let data = line.data(using: .utf8) else { return }
            if let handle = try? FileHandle(forWritingTo: url) {
                defer { try? handle.close() }
                let size = (try? handle.seekToEnd()) ?? 0
                if size > UInt64(maxBytes) {
                    try? handle.close()
                    trim(url)
                    append(data, to: url)
                    return
                }
                try? handle.write(contentsOf: data)
            } else {
                try? data.write(to: url)
            }
        }
    }

    /// 全部日志（导出用）
    static func read() -> String {
        queue.sync {
            (try? String(contentsOf: fileURL, encoding: .utf8)) ?? ""
        }
    }

    private static func trim(_ url: URL) {
        guard let data = try? Data(contentsOf: url) else { return }
        let tail = data.suffix(maxBytes / 2)
        try? tail.write(to: url)
    }

    private static func append(_ data: Data, to url: URL) {
        if let handle = try? FileHandle(forWritingTo: url) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: data)
        }
    }
}
