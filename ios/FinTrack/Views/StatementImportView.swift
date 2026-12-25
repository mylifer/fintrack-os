import SwiftUI
import UserNotifications
import WebKit
import FinTrackCore
import FinTrackData

/// Ekstre Yükle: sitenin ekstre okuyucusu uygulamanın içinde açılır. Okuyucu
/// (banka ayrıştırıcıları, eşleştirme, karar ekranı) tek yerde, web'de kalır;
/// "Paylaş → FinTrack" ile gelen dosyalar sayfaya doğrudan verilir (ShareInbox).
/// Sitenin karşılığı: `src/lib/orbit-bridge.ts`, `useOrbitInbox.ts`.
struct StatementImportView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var page = StatementPage()

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if page.needsLogin { loginNote }
                ZStack {
                    WebContainer(webView: page.webView)
                    if let e = page.error {
                        failure(e)
                    } else if page.isLoading {
                        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.background)
                    }
                }
            }
            .background(Theme.background)
            .navigationTitle("Ekstre Yükle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Kapat") { dismiss() } }
            }
        }
        .onAppear { page.start(workspaceId: model.isAllWorkspaces ? nil : model.activeWorkspaceId) }
        // Uygulama açıkken yeni dosya paylaşıldıysa
        .onChange(of: scenePhase) { _, p in if p == .active { page.deliver() } }
        .onDisappear {
            page.close()
            let model = model
            // Girilen kayıtlar buluttan gelir; son yazmalar için kısa bir süre sonra bir kez daha
            Task {
                await model.refresh()
                try? await Task.sleep(for: .seconds(6))
                await model.refresh()
            }
        }
    }

    private var loginNote: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Burada bir kez giriş yap").font(.subheadline.weight(.semibold))
            Text("Ekstre okuyucu ayrı bir giriş ister, sonra hatırlar. Paylaştığın dosya girişten sonra kendiliğinden açılır.")
                .font(.footnote).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Theme.muted)
    }

    private func failure(_ text: String) -> some View {
        ContentUnavailableView {
            Label("Sayfa açılamadı", systemImage: "wifi.exclamationmark")
        } description: {
            Text(text)
        } actions: {
            Button("Tekrar dene") { page.load() }.buttonStyle(.bordered)
        }
        .background(Theme.background)
    }

    /// Çıkışta: sitenin oturumu ve verisi telefonda kalmasın, bekleyen dosya silinsin.
    static func forgetSession() async {
        ShareInbox.shared.clear()
        await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
    }
}

private struct WebContainer: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

@MainActor
@Observable
final class StatementPage: NSObject {
    private(set) var isLoading = true
    private(set) var needsLogin = false
    private(set) var error: String?
    @ObservationIgnored let webView: WKWebView
    @ObservationIgnored private var workspaceId: String?
    @ObservationIgnored private var started = false
    /// Sayfa kayıtlarını yükledi, dosya alabilir
    @ObservationIgnored private var pageReady = false

    private static let handler = "orbit"
    private static let address = WebLinks.base.appendingPathComponent("ekstre-yukle")

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()   // giriş hatırlansın
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .clear
    }

    func start(workspaceId: String?) {
        self.workspaceId = workspaceId
        guard !started else { return }
        started = true
        webView.configuration.userContentController.add(self, name: Self.handler)
        load()
    }

    func load() {
        error = nil
        isLoading = true
        pageReady = false
        webView.load(URLRequest(url: Self.address))
    }

    /// Bekleyen dosyaları sayfaya verir. Sayfa aynı paketi ikinci kez okumaz.
    func deliver() {
        guard pageReady, let pack = ShareInbox.shared.load() else { return }
        var payload: [String: Any] = [
            "id": pack.id,
            "files": pack.files.map { ["name": $0.name, "type": $0.type, "data": $0.data.base64EncodedString()] },
        ]
        if let workspaceId { payload["workspaceId"] = workspaceId }
        webView.callAsyncJavaScript("return window.__orbitImport ? window.__orbitImport(p) : false",
                                    arguments: ["p": payload], in: nil, in: .page) { _ in }
    }

    func close() {
        let view = webView
        let name = Self.handler
        Task {
            await Self.keepSession(view)
            // Son yazmalar buluta gitsin diye sayfa kısa bir süre daha yaşar
            try? await Task.sleep(for: .seconds(8))
            view.configuration.userContentController.removeScriptMessageHandler(forName: name)
            view.stopLoading()
        }
    }

    /// WebKit, sayfanın kendi yazdığı oturum çerezini 7 gün kullanılmayınca siler;
    /// haftada bir ekstre yükleyen her seferinde yeniden giriş yapardı. Uygulamanın
    /// yazdığı çerezde bu sınır yok.
    private static func keepSession(_ view: WKWebView) async {
        let store = view.configuration.websiteDataStore.httpCookieStore
        for c in await store.allCookies() where c.name.hasPrefix("sb-") && !c.value.isEmpty {
            guard var props = c.properties else { continue }
            props[.expires] = Date(timeIntervalSinceNow: 180 * 86_400)
            props[.maximumAge] = nil
            props[.discard] = nil
            if let long = HTTPCookie(properties: props) { await store.setCookie(long) }
        }
    }

    private func failed(_ e: Error) {
        let code = (e as NSError).code
        // İptal: yeni yükleme eskisinin yerini aldı
        guard code != NSURLErrorCancelled, code != 102 else { return }
        isLoading = false
        error = "İnternet bağlantını kontrol edip yeniden dene. Paylaştığın dosya silinmedi."
    }
}

extension StatementPage: WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        // Yalnız kendi sitemizin ana sayfasından
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == WebLinks.base.host(),
              let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "ready":
            needsLogin = false
            pageReady = true
            deliver()
        case "opened":
            if let id = body["id"] as? String { ShareInbox.shared.finish(id) }
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [ShareInbox.notificationId])
            Router.shared.refreshShares()
        default: break
        }
    }
}

extension StatementPage: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if url.host() == WebLinks.base.host() || url.scheme == "about" || url.scheme == "blob" { return .allow }
        // Dış bağlantı Safari'de açılır
        if url.scheme == "https", action.navigationType == .linkActivated { await UIApplication.shared.open(url) }
        return .cancel
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        pageReady = false
        needsLogin = webView.url?.path() == "/login"
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { isLoading = false }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }

    /// Bellek yetmeyip sayfa kapanırsa beyaz ekran kalmasın
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
        return nil
    }
}
