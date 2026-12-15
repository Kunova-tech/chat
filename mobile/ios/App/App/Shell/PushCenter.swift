import UIKit
import UserNotifications

/// 普通推送（APNs）：新消息的通知由 iOS 显示；已读、取消来电是静默推送，外壳收到后清通知、收掉来电界面。
/// 字段见 docs/events.md「原生推送（iPhone）」。
final class PushCenter: NSObject {
    static let shared = PushCenter()

    enum TokenResult {
        case token(String)
        case denied
        case failed
    }

    private(set) var token: String?
    private var waiters: [(TokenResult) -> Void] = []
    /// token 换了：插件告诉网页重新登记
    var onToken: ((String) -> Void)?

    private var pendingUrls: [String] = []
    weak var plugin: ChatShellPlugin? {
        didSet { flushNavigation() }
    }

    /// 开发版（Xcode 直接装的 Debug）用苹果的测试环境；TestFlight 的包是正式环境
    static var sandbox: Bool {
        #if DEBUG
        return true
        #else
        return false
        #endif
    }

    func start() {
        UNUserNotificationCenter.current().delegate = self
        // 以前允许过通知的话，启动时就重新要一次 token（可能换了）
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            guard settings.authorizationStatus == .authorized else { return }
            DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    /// 要通知权限（第一次会弹窗）和 APNs token
    func requestToken(_ done: @escaping (TokenResult) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            DispatchQueue.main.async {
                guard granted else {
                    ShellLog.write("push: permission denied")
                    return done(.denied)
                }
                if let token = self.token { return done(.token(token)) }
                self.waiters.append(done)
                UIApplication.shared.registerForRemoteNotifications()
                // 苹果那边一直不回（没网、描述文件里没有推送权限）：10 秒后算失败
                DispatchQueue.main.asyncAfter(deadline: .now() + 10) {
                    self.resolve(.failed)
                }
            }
        }
    }

    private func resolve(_ result: TokenResult) {
        let list = waiters
        waiters.removeAll()
        list.forEach { $0(result) }
    }

    func didRegister(deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        let changed = token != nil && token != hex
        token = hex
        ShellLog.write("push: apns token ready")
        resolve(.token(hex))
        if changed { onToken?(hex) }
    }

    func didFailToRegister(_ error: Error) {
        ShellLog.write("push: register failed \((error as NSError).code)")
        resolve(.failed)
    }

    /// 静默推送（content-available）：已读清通知、来电取消
    func handleBackground(_ userInfo: [AnyHashable: Any], done: @escaping (UIBackgroundFetchResult) -> Void) {
        let type = userInfo["type"] as? String
        ShellLog.write("push: background \(type ?? "?")")
        switch type {
        case "read":
            if let conversationId = userInfo["conversationId"] as? String {
                clear(conversationId: conversationId) { done(.newData) }
                return
            }
        case "call_cancel":
            if let callId = userInfo["callId"] as? String {
                CallCenter.shared.dismiss(callId: callId)
                return done(.newData)
            }
        default:
            break
        }
        done(.noData)
    }

    /// 清掉一个会话已经显示的通知（推送的 thread-id 是会话 id）
    func clear(conversationId: String, done: (() -> Void)? = nil) {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { list in
            let ids = list.filter {
                $0.request.content.threadIdentifier == conversationId
                    || ($0.request.content.userInfo["conversationId"] as? String) == conversationId
            }.map { $0.request.identifier }
            if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
            done?()
        }
    }

    private func navigate(_ url: String) {
        // 只接站内路径（/ 开头，不是 //）
        guard url.hasPrefix("/"), !url.hasPrefix("//") else { return }
        pendingUrls.append(url)
        flushNavigation()
    }

    private func flushNavigation() {
        guard let plugin, !pendingUrls.isEmpty else { return }
        let urls = pendingUrls
        pendingUrls.removeAll()
        for url in urls {
            plugin.notifyListeners("navigate", data: ["url": url], retainUntilConsumed: true)
        }
    }
}

extension PushCenter: UNUserNotificationCenterDelegate {
    /// App 开着时来的通知：新消息不弹（网页里已经有未读和提示音），别的照常
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let type = notification.request.content.userInfo["type"] as? String
        if type == "message" {
            completionHandler([])
        } else {
            completionHandler([.banner, .list, .sound])
        }
    }

    /// 点了通知：跳到那个会话
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if let url = response.notification.request.content.userInfo["url"] as? String {
            DispatchQueue.main.async { self.navigate(url) }
        }
        completionHandler()
    }
}
