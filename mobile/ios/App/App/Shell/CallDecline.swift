import Foundation
import WebKit

/// 在系统来电界面上点了「拒绝」：App 不打开，外壳自己调 POST /api/calls/{callId}/decline，主叫马上看到「对方已拒绝」。
/// 用 WebView 存的 Cookie（登录状态）和防伪令牌（XSRF-TOKEN Cookie，没有就先 GET /api/auth/csrf 拿一个）。照安卓的 CallDecline.java。
/// 失败了也没关系：主叫那边 30 秒后自己算没接。日志不记 Cookie。
enum CallDecline {
    static let xsrfCookie = "XSRF-TOKEN"

    /// 网站地址：cap sync 写进 App 里的 capacitor.config.json 的 server.url
    static func siteURL() -> URL? {
        guard let file = Bundle.main.url(forResource: "capacitor.config", withExtension: "json"),
              let data = try? Data(contentsOf: file),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let server = json["server"] as? [String: Any],
              let url = server["url"] as? String
        else { return nil }
        return URL(string: url)
    }

    /// callId 只能是 UUID 那样的字母、数字和横线，免得拼进地址出事
    static func validCallId(_ callId: String) -> Bool {
        !callId.isEmpty && callId.count <= 64 && callId.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" }
    }

    static func send(callId: String, done: @escaping () -> Void) {
        guard validCallId(callId), let site = siteURL() else {
            ShellLog.write("decline: skipped, no site or bad call id")
            return done()
        }
        DispatchQueue.main.async {
            let store = WKWebsiteDataStore.default().httpCookieStore
            store.getAllCookies { all in
                let host = site.host ?? ""
                let cookies = all.filter { host.hasSuffix($0.domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))) }
                if let token = cookies.first(where: { $0.name == xsrfCookie })?.value {
                    post(site: site, callId: callId, cookies: cookies, token: token, done: done)
                    return
                }
                // XSRF-TOKEN 是会话 Cookie，App 被系统关掉后就没了：先拿一个新的，也存回 WebView 给网页用
                fetchCsrf(site: site, cookies: cookies) { fresh in
                    guard let fresh, let token = fresh.first(where: { $0.name == xsrfCookie })?.value else {
                        ShellLog.write("decline: skipped, no csrf token")
                        return done()
                    }
                    DispatchQueue.main.async {
                        for cookie in fresh { store.setCookie(cookie) }
                    }
                    post(site: site, callId: callId, cookies: cookies.filter { $0.name != xsrfCookie } + fresh, token: token, done: done)
                }
            }
        }
    }

    private static func header(_ cookies: [HTTPCookie]) -> String {
        cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }

    private static func request(_ url: URL, method: String, cookies: [HTTPCookie]) -> URLRequest {
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        if !cookies.isEmpty { request.setValue(header(cookies), forHTTPHeaderField: "Cookie") }
        return request
    }

    private static func fetchCsrf(site: URL, cookies: [HTTPCookie], done: @escaping ([HTTPCookie]?) -> Void) {
        let url = site.appendingPathComponent("api/auth/csrf")
        URLSession.shared.dataTask(with: request(url, method: "GET", cookies: cookies)) { _, response, _ in
            guard let http = response as? HTTPURLResponse, let fields = http.allHeaderFields as? [String: String] else {
                return done(nil)
            }
            done(HTTPCookie.cookies(withResponseHeaderFields: fields, for: url))
        }.resume()
    }

    private static func post(site: URL, callId: String, cookies: [HTTPCookie], token: String, done: @escaping () -> Void) {
        let url = site.appendingPathComponent("api/calls/\(callId)/decline")
        var req = request(url, method: "POST", cookies: cookies)
        // Cookie 里的值可能是网址编码过的（"t%2B1"），头里要原样的（和安卓一样）
        req.setValue(token.removingPercentEncoding ?? token, forHTTPHeaderField: "X-XSRF-TOKEN")
        URLSession.shared.dataTask(with: req) { _, response, error in
            if let error {
                ShellLog.write("decline: failed \((error as NSError).code)")
            } else if let status = (response as? HTTPURLResponse)?.statusCode, status >= 300 {
                // 通话早结束了（404）、没登录（401）等：主叫那边 30 秒后自己算没接
                ShellLog.write("decline: returned \(status)")
            } else {
                ShellLog.write("decline: sent")
            }
            done()
        }.resume()
    }
}
