import Capacitor
import UIKit

/// 网页能调的接口（iPhone 版）。方法名、参数、事件和安卓的 ChatShellPlugin.java 一样，网页那边是 frontend/src/native/bridge.ts，
/// 几边一起改。iPhone 上没有的方法就不提供，网页调之前会先看在不在（ADR-0020、ADR-0031）。
@objc(ChatShellPlugin)
public class ChatShellPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ChatShellPlugin"
    public let jsName = "ChatShell"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTheme", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPushToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissIncomingCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNotificationSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportLog", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        ShellLog.write("plugin: loaded")
        PushCenter.shared.onToken = { [weak self] token in
            self?.notifyListeners("pushToken", data: ["provider": "apns", "token": token, "sandbox": PushCenter.sandbox])
        }
        CallCenter.shared.onVoipToken = { [weak self] token in
            self?.notifyListeners("pushToken", data: ["provider": "apns_voip", "token": token, "sandbox": PushCenter.sandbox])
        }
        // 冷启动时（点通知、在来电界面上接听打开 App）先存着的事情，这时交给网页
        PushCenter.shared.plugin = self
        CallCenter.shared.plugin = self
    }

    @objc func getInfo(_ call: CAPPluginCall) {
        let info = Bundle.main.infoDictionary ?? [:]
        call.resolve([
            "version": info["CFBundleShortVersionString"] as? String ?? "0.0.0",
            "versionCode": Int(info["CFBundleVersion"] as? String ?? "") ?? 0,
            "platform": "ios",
            "pushProvider": "apns",
            "dev": PushCenter.sandbox,
            // 来电由系统来电界面（CallKit）响：网页不弹自己的来电窗口、不放铃声
            "callKit": true,
            "quietSounds": true,
        ])
    }

    /// 网页的深浅色：状态栏（时间、电量）的字跟着变。整个窗口跟着网页的深浅色走，键盘也一样。
    /// 状态栏和底部横条那两条是网页外面的底色，配成网页的 theme-color（frontend/src/lib/theme.ts 的 THEME_COLOR）
    @objc func setTheme(_ call: CAPPluginCall) {
        let dark = call.getString("theme") == "dark"
        DispatchQueue.main.async {
            for scene in UIApplication.shared.connectedScenes {
                guard let windows = (scene as? UIWindowScene)?.windows else { continue }
                for window in windows {
                    window.overrideUserInterfaceStyle = dark ? .dark : .light
                }
            }
            let color = dark
                ? UIColor(red: 0x0c / 255.0, green: 0x16 / 255.0, blue: 0x28 / 255.0, alpha: 1)
                : UIColor(red: 0xf4 / 255.0, green: 0xf5 / 255.0, blue: 0xfa / 255.0, alpha: 1)
            if let web = self.bridge?.webView {
                web.isOpaque = false
                web.backgroundColor = color
                web.scrollView.backgroundColor = color
            }
            self.bridge?.viewController?.view.backgroundColor = color
            call.resolve()
        }
    }

    /// 通知权限和推送 token。VoIP token（来电）PushKit 一般启动就给了；还没给的话以后经 pushToken 事件来
    @objc func getPushToken(_ call: CAPPluginCall) {
        PushCenter.shared.requestToken { result in
            switch result {
            case .token(let token):
                var answer: [String: Any] = ["provider": "apns", "token": token, "sandbox": PushCenter.sandbox]
                if let voip = CallCenter.shared.voipToken { answer["voipToken"] = voip }
                call.resolve(answer)
            case .denied:
                call.resolve(["provider": "none", "reason": "denied"])
            case .failed:
                call.resolve(["provider": "none", "reason": "not-configured"])
            }
        }
    }

    @objc func clearNotifications(_ call: CAPPluginCall) {
        guard let conversationId = call.getString("conversationId") else { return call.reject("conversationId") }
        PushCenter.shared.clear(conversationId: conversationId) { call.resolve() }
    }

    /// 网页知道这个来电不用再响了（对方挂了、在别的设备上接了）：收掉系统来电界面
    @objc func dismissIncomingCall(_ call: CAPPluginCall) {
        guard let callId = call.getString("callId") else { return call.reject("callId") }
        DispatchQueue.main.async {
            CallCenter.shared.dismiss(callId: callId)
            call.resolve()
        }
    }

    @objc func openAppSettings(_ call: CAPPluginCall) {
        open(UIApplication.openSettingsURLString, call)
    }

    @objc func openNotificationSettings(_ call: CAPPluginCall) {
        open(UIApplication.openNotificationSettingsURLString, call)
    }

    private func open(_ string: String, _ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: string) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    /// 导出外壳日志：弹系统的分享面板（存到文件、发给同事）
    @objc func exportLog(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { return call.reject("no view") }
            let info = Bundle.main.infoDictionary ?? [:]
            let header = "Chat iPhone \(info["CFBundleShortVersionString"] ?? "?") (\(info["CFBundleVersion"] ?? "?")), "
                + "iOS \(UIDevice.current.systemVersion)\n"
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("chat-shell-log.txt")
            try? (header + ShellLog.read()).write(to: url, atomically: true, encoding: .utf8)
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = presenter.view
            presenter.present(sheet, animated: true)
            call.resolve()
        }
    }
}
