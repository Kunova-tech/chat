import AVFoundation
import CallKit
import PushKit
import UIKit
import WebKit

/// 一个来电（VoIP 推送里带来的，字段见 docs/events.md「原生推送（iPhone）」）
struct IncomingCall {
    let uuid: UUID
    let callId: String
    let conversationId: String
    let video: Bool
    var answered = false
}

/// 来电：PushKit 的 VoIP 推送 + CallKit 的系统来电界面（ADR-0031）。
///
/// - 收到 VoIP 推送后**马上**报给 CallKit（苹果规定：每条 VoIP 推送都必须报一个来电，不然 App 会被杀、以后收不到 VoIP 推送）。
///   推送内容不对也报一个，再马上结束。
/// - 铃声是设置里选的那首（App 里带着 call-*.wav）；免打扰、铃声「关」时用静音文件，界面照样弹。
/// - 接听：告诉网页（call 事件 accept），网页走现有的接听和 WebRTC。App 一回到前台就收掉 CallKit 的通话，
///   让网页自己管麦克风和声音（WKWebView 里的 WebRTC 和 CallKit 抢音频会话不可靠；原生通话画面是第三期）。
/// - 拒绝：外壳自己调 POST /api/calls/{callId}/decline（用 WebView 的 Cookie），App 不用打开。
/// - 对方挂了、在别处接了：静默推送 call_cancel，或者网页（App 开着时）调 dismissIncomingCall；都没到时 45 秒后自己结束。
final class CallCenter: NSObject {
    static let shared = CallCenter()

    /// 没人接多久后自己结束（后端 30 秒算没接，这里多等一会儿，以后端的 call_cancel 为准）
    private static let ringTimeout: TimeInterval = 45

    private let registry = PKPushRegistry(queue: .main)
    private let provider: CXProvider
    private var calls: [UUID: IncomingCall] = [:]
    /// 接听了、等 App 回到前台再交给网页的
    private var waitingForForeground: Set<UUID> = []

    /// PushKit 给的 VoIP token（十六进制）
    private(set) var voipToken: String?
    /// VoIP token 换了：插件告诉网页重新登记
    var onVoipToken: ((String) -> Void)?
    /// 网页还没加载好时先存着的 call 事件（冷启动点接听），插件加载后交出去
    private var pendingEvents: [[String: Any]] = []
    weak var plugin: ChatShellPlugin? {
        didSet { flushEvents() }
    }

    private override init() {
        provider = CXProvider(configuration: CallCenter.configuration(ringtone: "call-classic.wav"))
        super.init()
        provider.setDelegate(self, queue: .main)
    }

    private static func configuration(ringtone: String?) -> CXProviderConfiguration {
        let config = CXProviderConfiguration()
        config.supportsVideo = true
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = true
        config.ringtoneSound = ringtone
        if let icon = UIImage(named: "CallIcon")?.pngData() {
            config.iconTemplateImageData = icon
        }
        return config
    }

    /// App 启动时调（要在 didFinishLaunching 里：VoIP 推送叫醒 App 时，PushKit 只把推送交给已经设好的 delegate）
    func start() {
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        NotificationCenter.default.addObserver(
            self, selector: #selector(didBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        ShellLog.write("call: pushkit registered")
    }

    // MARK: 报来电

    private func soundFile(_ name: String?, silent: Bool) -> String {
        if silent { return "silence.wav" }
        switch name {
        case "soft": return "call-soft.wav"
        case "bright": return "call-bright.wav"
        case "off": return "silence.wav"
        default: return "call-classic.wav"
        }
    }

    private func report(payload: [AnyHashable: Any], completion: @escaping () -> Void) {
        let string = { (key: String) -> String? in
            if let value = payload[key] as? String, !value.isEmpty { return value }
            return nil
        }
        let uuid = UUID()
        let update = CXCallUpdate()
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false

        guard string("type") == "call", let callId = string("callId"), let conversationId = string("conversationId") else {
            // 苹果规定必须报：报一个再马上结束
            ShellLog.write("call: bad voip payload, reporting and ending")
            update.localizedCallerName = "Chat"
            provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] _ in
                self?.provider.reportCall(with: uuid, endedAt: nil, reason: .failed)
                completion()
            }
            return
        }

        // 同一个电话的第二条推送（重发）：也得报，报完马上结束，不打扰正在响的那个
        let duplicate = calls.values.contains { $0.callId == callId }
        let silent = string("silent") == "true"
        provider.configuration = CallCenter.configuration(ringtone: soundFile(string("callSound"), silent: silent))

        update.remoteHandle = CXHandle(type: .generic, value: conversationId)
        update.localizedCallerName = string("callerName") ?? "Chat"
        update.hasVideo = string("kind") == "video"

        if !duplicate {
            calls[uuid] = IncomingCall(uuid: uuid, callId: callId, conversationId: conversationId, video: update.hasVideo)
        }
        provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
            guard let self else { return completion() }
            if let error {
                // 免打扰（系统的「专注」）里、或者已经在打普通电话：系统不让报，算了
                ShellLog.write("call: report failed \(callId) \((error as NSError).code)")
                self.calls[uuid] = nil
            } else if duplicate {
                self.provider.reportCall(with: uuid, endedAt: nil, reason: .answeredElsewhere)
            } else {
                ShellLog.write("call: ringing \(callId) silent=\(silent)")
                DispatchQueue.main.asyncAfter(deadline: .now() + CallCenter.ringTimeout) { [weak self] in
                    self?.timeOut(uuid)
                }
            }
            completion()
        }
    }

    private func timeOut(_ uuid: UUID) {
        guard let call = calls[uuid], !call.answered else { return }
        ShellLog.write("call: timed out \(call.callId)")
        calls[uuid] = nil
        provider.reportCall(with: uuid, endedAt: nil, reason: .unanswered)
    }

    /// 不用再响了（对方挂了、在别处接了、拒了）：静默推送 call_cancel 或网页告诉的
    func dismiss(callId: String) {
        for (uuid, call) in calls where call.callId == callId && !call.answered {
            ShellLog.write("call: dismissed \(callId)")
            calls[uuid] = nil
            provider.reportCall(with: uuid, endedAt: nil, reason: .remoteEnded)
        }
    }

    // MARK: 交给网页

    private func emit(_ action: String, _ call: IncomingCall) {
        pendingEvents.append(["action": action, "callId": call.callId, "conversationId": call.conversationId])
        flushEvents()
    }

    private func flushEvents() {
        guard let plugin, !pendingEvents.isEmpty else { return }
        let events = pendingEvents
        pendingEvents.removeAll()
        // retainUntilConsumed：网页还没监听时 Capacitor 先存着，第一个监听者拿到
        for event in events {
            plugin.notifyListeners("call", data: event, retainUntilConsumed: true)
        }
    }

    /// App 回到前台：接听了的电话交给网页，收掉 CallKit 那边的通话
    @objc private func didBecomeActive() {
        for uuid in waitingForForeground {
            handOver(uuid)
        }
        waitingForForeground.removeAll()
    }

    private func handOver(_ uuid: UUID) {
        guard let call = calls.removeValue(forKey: uuid) else { return }
        ShellLog.write("call: handed to page \(call.callId)")
        provider.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
        emit("accept", call)
    }

    // MARK: 拒绝

    private func decline(_ call: IncomingCall) {
        emit("decline", call)
        let app = UIApplication.shared
        var task = UIBackgroundTaskIdentifier.invalid
        task = app.beginBackgroundTask(withName: "call-decline") {
            app.endBackgroundTask(task)
        }
        CallDecline.send(callId: call.callId) {
            app.endBackgroundTask(task)
        }
    }
}

// MARK: - PushKit

extension CallCenter: PKPushRegistryDelegate {
    func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
        let token = credentials.token.map { String(format: "%02x", $0) }.joined()
        let changed = token != voipToken
        voipToken = token
        ShellLog.write("call: voip token ready")
        if changed { onVoipToken?(token) }
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        voipToken = nil
        ShellLog.write("call: voip token invalidated")
    }

    func pushRegistry(
        _ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        report(payload: payload.dictionaryPayload, completion: completion)
    }
}

// MARK: - CallKit

extension CallCenter: CXProviderDelegate {
    func providerDidReset(_ provider: CXProvider) {
        calls.removeAll()
        waitingForForeground.removeAll()
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard var call = calls[action.callUUID] else {
            action.fail()
            return
        }
        call.answered = true
        calls[action.callUUID] = call
        action.fulfill()
        ShellLog.write("call: answered \(call.callId)")
        if UIApplication.shared.applicationState == .active {
            handOver(action.callUUID)
        } else {
            // 锁屏上接的：系统显示通话界面，用户点里面的「Chat」或解锁打开 App 后交给网页
            waitingForForeground.insert(action.callUUID)
        }
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        action.fulfill()
        guard let call = calls.removeValue(forKey: action.callUUID) else { return }
        waitingForForeground.remove(action.callUUID)
        if call.answered {
            // 接了还没交给网页就在系统界面上挂了：网页那边还没进通话，什么都不用做
            ShellLog.write("call: ended before page took over \(call.callId)")
            return
        }
        ShellLog.write("call: declined \(call.callId)")
        decline(call)
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {}

    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {}
}
