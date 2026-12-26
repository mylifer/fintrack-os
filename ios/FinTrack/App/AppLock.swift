import SwiftUI
import LocalAuthentication

/// Face ID kilidi (web'deki PIN kilidinin yerine). Uygulama arka plana geçip
/// seçilen süreden uzun kalınca kilitlenir; açarken Face ID, olmazsa cihaz parolası.
@MainActor
@Observable
final class AppLock {
    private static let enabledKey = "fintrack.faceIDEnabled"
    private static let graceKey = "fintrack.lockGraceSeconds"

    /// Arka planda kalma süresi seçenekleri (sn). 0 = hemen.
    static let graceOptions: [(seconds: Int, label: String)] = [
        (0, "Hemen"), (60, "1 dakika sonra"), (300, "5 dakika sonra"), (900, "15 dakika sonra"),
    ]

    var isEnabled: Bool {
        didSet { UserDefaults.standard.set(isEnabled, forKey: Self.enabledKey) }
    }
    var graceSeconds: Int {
        didSet { UserDefaults.standard.set(graceSeconds, forKey: Self.graceKey) }
    }
    private(set) var isLocked: Bool
    private(set) var isAuthenticating = false
    var errorMessage: String?
    private var backgroundedAt: Date?

    init() {
        let stored = UserDefaults.standard.object(forKey: Self.enabledKey) as? Bool ?? true
        isEnabled = stored
        isLocked = stored
        graceSeconds = UserDefaults.standard.integer(forKey: Self.graceKey)
        #if DEBUG
        // Örnek veri modu (simülatör ekran doğrulaması): kilit yok
        let args = ProcessInfo.processInfo.arguments
        if args.contains("-demo") && !args.contains("-lock") { isLocked = false }
        #endif
    }

    /// Cihazda biyometri var mı ve adı ne ("Face ID" / "Touch ID").
    var biometryName: String {
        let ctx = LAContext()
        _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        switch ctx.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        case .opticID: return "Optic ID"
        default: return "Cihaz parolası"
        }
    }

    /// Arka plana geçiş: süre "hemen" ise hemen kilitle, değilse zamanı not et.
    func didEnterBackground() {
        backgroundedAt = Date()
        if isEnabled && graceSeconds == 0 { isLocked = true }
    }

    /// Öne dönüş: arka planda seçilen süreden uzun kalındıysa kilitle.
    /// (Saat geri alınırsa negatif süre de kilitler.)
    func willBecomeActive() {
        defer { backgroundedAt = nil }
        guard isEnabled, let at = backgroundedAt else { return }
        let elapsed = Date().timeIntervalSince(at)
        if elapsed < 0 || elapsed >= Double(graceSeconds) { isLocked = true }
    }

    /// Kilidi zayıflatan ayar değişikliğinde (kapatma, süreyi uzatma) kimlik sorar:
    /// telefonu açıkken eline geçen biri kilidi sessizce kapatamasın.
    /// Cihazda parola bile yoksa doğrulama yapılamaz, değişiklik serbesttir.
    func confirmWeakening(_ reason: String) async -> Bool {
        let ctx = LAContext()
        ctx.localizedCancelTitle = "Vazgeç"
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return true }
        return (try? await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
    }

    func unlock() async {
        // Arka plandayken Face ID istenemez (başarısız olur, "açılamadı" kalırdı);
        // öne dönüşte willBecomeActive sonrası yeniden denenir
        guard isLocked, !isAuthenticating, UIApplication.shared.applicationState != .background else { return }
        guard isEnabled else { isLocked = false; return }
        isAuthenticating = true
        defer { isAuthenticating = false }
        let ctx = LAContext()
        ctx.localizedCancelTitle = "Vazgeç"
        var error: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            // Cihazda parola bile yoksa kilit anlamsız — açık bırak
            isLocked = false
            return
        }
        do {
            if try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "FinTrack'i açmak için") {
                isLocked = false
                errorMessage = nil
            }
        } catch {
            errorMessage = "Kilit açılamadı."
        }
    }
}

/// Uygulamayı örten TEK sayfa: açılış, Face ID kilidi ve gizlilik perdesi (uygulama
/// değiştirici, Face ID penceresi, Denetim Merkezi). Logo, isim ve zemin açılış
/// animasyonunun son karesidir; aralarında geçerken sayfa değişmiş gibi görünmez
/// (kullanıcı talebi, 26 Ara 2026). Kilitte yalnız alttaki düğme eklenir.
struct SecureScreen: View {
    let state: SecureOverlay.State

    var body: some View {
        ZStack {
            SplashView(label: state.mode == .lock ? "FinTrack kilitli" : "FinTrack")
            if state.mode == .lock { LockControls() }
        }
    }
}

private struct LockControls: View {
    @Environment(AppLock.self) private var lock
    /// Uygulama yeni açılıyor: önce açılış animasyonu, sonra kilit düğmesi. Face ID
    /// beklemez, hemen sorulur.
    @State private var opening = SplashClock.remaining > 0

    private var icon: String {
        switch lock.biometryName {
        case "Face ID": "faceid"
        case "Touch ID": "touchid"
        case "Optic ID": "opticid"
        default: "lock.fill"
        }
    }

    var body: some View {
        VStack(spacing: 18) {
            Spacer()
            if let e = lock.errorMessage {
                Text(e).font(.footnote).foregroundStyle(.secondary)
            }
            Button {
                Task { await lock.unlock() }
            } label: {
                Label("\(lock.biometryName) ile aç", systemImage: icon)
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.accent)
            .foregroundStyle(Theme.onAccent)
            .disabled(lock.isAuthenticating)
            .padding(.horizontal, 32)
            .padding(.bottom, 40)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .opacity(opening ? 0 : 1)
        .accessibilityHidden(opening)
        .task {
            guard opening else { return }
            await SplashClock.waitUntilDone()
            // Face ID hâlâ bakıyorsa düğme bir an görünüp kaybolmasın
            while lock.isAuthenticating { try? await Task.sleep(for: .milliseconds(100)) }
            guard lock.isLocked, !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.25)) { opening = false }
        }
        .task {
            #if DEBUG
            // `-noautounlock`: istem açılmasın (kilit penceresi ekran doğrulaması)
            if ProcessInfo.processInfo.arguments.contains("-noautounlock") { return }
            #endif
            await lock.unlock()
        }
    }
}

/// Kilit ekranı ve gizlilik perdesi AYRI bir pencerede (uyarı düzeyinin üstünde):
/// açık sayfalar (hızlı ekleme, formlar) ve sistem sayfaları da örtülür. Aynı
/// ağaçta ZStack ile gösterilince açık bir sayfa kilidin üstünde kalıyordu.
@MainActor
final class SecureOverlay {
    static let shared = SecureOverlay()

    enum Mode: Equatable { case none, cover, lock }

    @MainActor @Observable
    final class State {
        var mode: Mode
        init(_ mode: Mode) { self.mode = mode }
    }

    private var window: UIWindow?
    private var state: State?
    private var mode: Mode = .none

    /// Örtü görünürken kilit ↔ perde geçişinde kök görünüm DEĞİŞMEZ, yalnız durumu
    /// değişir: logo yerinde kalır. Kilide her girişte LockControls yeniden doğar ve
    /// Face ID'yi bir kez ister. Sahne yeniden bağlandıysa (sistem arka plandaki
    /// sahneyi kapatıp açtıysa) aynı modda da pencere yeni sahnede yeniden kurulur.
    func update(_ newMode: Mode, lock: AppLock) {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState != .unattached }
        let showing = window.map { !$0.isHidden && $0.windowScene != nil && $0.windowScene === scene } ?? false
        if newMode == mode && (newMode == .none || showing) { return }

        guard newMode != .none else {
            mode = .none
            // Ana pencere yeniden anahtar olsun (klavye / VoiceOver oraya dönsün)
            scene?.windows.first { $0 !== window && !$0.isHidden && $0.windowLevel == .normal }?.makeKey()
            fadeOut()
            return
        }
        guard let scene else { return }   // mod kaydedilmez: sahne gelince yeniden denenir
        let reuse = mode != .none && showing
        mode = newMode   // solma yarıda kesilirse bitiş bloğu yeni örtüyü kaldırmasın
        if window == nil || window?.windowScene !== scene {
            let w = UIWindow(windowScene: scene)
            w.windowLevel = .alert + 1
            w.backgroundColor = .clear
            window = w
        }
        // Kilitte: alttaki formda açık klavye kilidin üstünde kalmasın. Kısa
        // kesintide (perde: Denetim Merkezi vb.) yazılan alanın odağı korunur.
        if newMode == .lock {
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        }
        if reuse, let state {
            state.mode = newMode
        } else {
            let state = State(newMode)
            self.state = state
            let host = UIHostingController(rootView: SecureScreen(state: state).environment(lock).tint(Theme.tint))
            host.view.backgroundColor = UIColor(named: "LaunchBackground")
            host.view.accessibilityViewIsModal = true   // VoiceOver alttaki içeriğe geçmesin
            window?.rootViewController = host
        }
        // Tutarlar bir an bile görünmesin: örtü solarak değil, hemen tam görünür gelir
        // (yarıda kalmış bir solma varsa o da kesilir)
        window?.layer.removeAllAnimations()
        window?.alpha = 1
        window?.isUserInteractionEnabled = true
        window?.accessibilityViewIsModal = true
        if newMode == .lock { window?.makeKeyAndVisible() } else { window?.isHidden = false }
    }

    /// Örtü açılış perdesi gibi solarak kalkar; bu sırada dokunuşlar uygulamaya geçer.
    private func fadeOut() {
        guard let window else { return }
        window.isUserInteractionEnabled = false
        window.accessibilityViewIsModal = false
        UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            window.alpha = 0
        } completion: { [weak self] _ in
            // Solarken yeniden örtüldüyse dokunma
            guard let self, self.mode == .none else { return }
            window.isHidden = true
            window.rootViewController = nil
            self.state = nil
        }
    }
}
