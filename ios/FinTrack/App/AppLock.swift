import SwiftUI
import LocalAuthentication
import FinTrackCore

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
        errorMessage = nil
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

/// Uygulamayı örten TEK sayfa: Face ID kilidi ve gizlilik perdesi (uygulama değiştirici,
/// Face ID penceresi, Denetim Merkezi). Uygulama ilk açılırken açılış animasyonunun
/// sayfasıdır (kullanıcı talebi, 26 Ara 2026), sonraki dönüşlerde Günün özeti
/// (WelcomeBack; kullanıcı seçimi, 27 Ara 2026). Kilitte yalnız alttaki düğme eklenir.
struct SecureScreen: View {
    let state: SecureOverlay.State

    var body: some View {
        ZStack {
            if state.returning {
                WelcomeScreen(view: state.welcome)
                    .ignoresSafeArea()
                    .accessibilityElement()
                    .accessibilityLabel(state.mode == .lock ? "FinTrack kilitli" : "FinTrack")
            } else {
                SplashView(label: state.mode == .lock ? "FinTrack kilitli" : "FinTrack")
            }
            if state.mode == .lock {
                // Her dönüşte yeniden doğar: düğme yine gizli başlar
                LockControls()
                    .id(state.round)
                    .environment(\.colorScheme, state.scheme ?? systemScheme)
            }
        }
    }

    @Environment(\.colorScheme) private var systemScheme
}

private struct LockControls: View {
    @Environment(AppLock.self) private var lock
    /// Düğme gizli başlar: Face ID kendiliğinden sorulur, düğme ancak kilit açılamazsa gerekir
    @State private var hidden = true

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
        .opacity(hidden ? 0 : 1)
        .accessibilityHidden(hidden)
        .task {
            // Uygulama yeni açılıyorsa önce açılış animasyonu
            await SplashClock.waitUntilDone()
            // Face ID hâlâ bakıyorsa ya da henüz sorulmadıysa düğme bir an görünüp kaybolmasın
            var idle = 0
            while idle < 8 {
                try? await Task.sleep(for: .milliseconds(100))
                if Task.isCancelled { return }
                let busy = lock.isAuthenticating || UIApplication.shared.applicationState == .background
                idle = busy ? 0 : idle + 1
                if !busy && lock.errorMessage != nil { break }
            }
            guard lock.isLocked else { return }
            withAnimation(.easeOut(duration: 0.25)) { hidden = false }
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
        /// Uygulamaya dönülüyor: açılış sayfası yerine Günün özeti
        var returning: Bool
        /// Arka plana her gidişte artar
        var round = 0
        /// Kilit düğmesinin rengi gökyüzüne göre (açılış sayfasında telefonun görünümü)
        var scheme: ColorScheme?
        @ObservationIgnored lazy var welcome = WelcomeView()

        init(_ mode: Mode, returning: Bool) {
            self.mode = mode
            self.returning = returning
        }
    }

    /// Kilit sorulmadan bundan kısa ayrılıkta özet oynamaz, örtü hemen kalkar
    private static let shortAbsence: TimeInterval = 60

    /// Bugünkü harcama (RootView verir)
    var spending: (@MainActor () -> DaySpending)?

    private var window: UIWindow?
    private var state: State?
    private var mode: Mode = .none
    /// Uygulama bu süreçte bir kez açıldı: açılış sayfası artık gösterilmez
    private var opened = SecureOverlay.debugReturn
    /// Arka plana gidiş anı; örtü kalkınca sıfırlanır
    private var leftAt: Date?
    /// Örtü sırasında kilit soruldu
    private var asked = false
    /// Günün özeti oynuyor; bitince örtü solar
    private var closing: Task<Void, Never>?

    /// DEBUG `-return`: ilk örtü de dönüş ekranı olsun (ekran doğrulaması)
    private static var debugReturn: Bool {
        #if DEBUG
        ProcessInfo.processInfo.arguments.contains("-return")
        #else
        false
        #endif
    }

    /// Uygulama arka plana geçti: örtü duran kareye döner (sistem ekranın fotoğrafını çeker).
    func didLeave() {
        leftAt = Date()
        opened = true
        guard mode != .none, let state else { return }
        state.returning = true
        state.welcome.rest()
        state.scheme = state.welcome.part.isDark ? .dark : .light
        state.round += 1
    }

    /// Uygulama öne geldi: gökyüzü şimdiki saate geçer, selam belirir. Face ID penceresi
    /// kapanınca yeniden çağrılır; o zaman bir şey yapmaz.
    func didReturn() {
        guard mode == .lock || (mode == .cover && leftAt != nil) else { return }
        greet()
    }

    private func greet() {
        guard let state, state.returning else { return }
        window?.layoutIfNeeded()   // hareketlerin boyu yerleşimden hesaplanır
        state.welcome.greet()
        state.scheme = state.welcome.part.isDark ? .dark : .light
    }

    /// Örtü görünürken kilit ↔ perde geçişinde kök görünüm DEĞİŞMEZ, yalnız durumu
    /// değişir: sayfa yerinde kalır. Kilide her girişte LockControls yeniden doğar ve
    /// Face ID'yi bir kez ister. Sahne yeniden bağlandıysa (sistem arka plandaki
    /// sahneyi kapatıp açtıysa) aynı modda da pencere yeni sahnede yeniden kurulur.
    func update(_ requested: Mode, lock: AppLock) {
        var newMode = requested
        // Kilit süresi arka planda dolduysa örtü bir an bile kalkmasın: bu çağrı,
        // uygulamanın kendi öne dönüş denetiminden önce gelebilir
        if newMode == .none, leftAt != nil {
            lock.willBecomeActive()
            if lock.isLocked { newMode = .lock }
        }
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState != .unattached }
        let showing = window.map { !$0.isHidden && $0.windowScene != nil && $0.windowScene === scene } ?? false
        if newMode == mode && (newMode == .none || showing) { return }

        guard newMode != .none else {
            mode = .none
            // Ana pencere yeniden anahtar olsun (klavye / VoiceOver oraya dönsün)
            let main = scene?.windows.first { $0 !== window && !$0.isHidden && $0.windowLevel == .normal }
            main?.makeKey()
            uncover(over: main)
            return
        }
        guard let scene else { return }   // mod kaydedilmez: sahne gelince yeniden denenir
        let reuse = mode != .none && showing
        closing?.cancel()
        closing = nil
        mode = newMode   // solma yarıda kesilirse bitiş bloğu yeni örtüyü kaldırmasın
        if newMode == .lock { asked = true }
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
            // Kilit kapalıyken uygulama açıldıktan sonraki ilk perde de dönüş ekranıdır
            let returning = opened || (newMode == .cover && SplashClock.remaining == 0)
            let state = State(newMode, returning: returning)
            if returning { state.scheme = state.welcome.part.isDark ? .dark : .light }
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
        // Kilit uygulama öndeyken geldiyse (süreli kilit) selam hemen belirir
        if newMode == .lock, UIApplication.shared.applicationState == .active { greet() }
    }

    /// Örtüyü kaldırır. Dönüşte önce günün özeti oynar (dokununca atlanır); kısa
    /// kesintide ve ilk açılışta örtü yalnız solar.
    private func uncover(over main: UIWindow?) {
        let away = leftAt.map { Date().timeIntervalSince($0) }
        let unlocked = asked
        leftAt = nil
        asked = false
        opened = true
        guard let state, state.returning, let away, unlocked || away >= Self.shortAbsence,
              !UIAccessibility.isVoiceOverRunning, let spending
        else { fadeOut(0.25); return }

        state.mode = .cover   // kilit düğmesi kalkar
        greet()
        let landing = Self.landing(in: main)
        let wait = state.welcome.open(.init(spending()), landing: landing)
        state.welcome.onTap = { [weak self] in self?.skip() }
        #if DEBUG
        debugNote = "bekleme \(String(format: "%.2f", wait)) sn · selamın yeri \(landing.map { "\($0)" } ?? "yok")"
        #endif
        closing = Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled else { return }
            self?.closing = nil
            self?.fadeOut(WelcomeView.fade)
        }
    }

    private func skip() {
        guard let closing else { return }
        closing.cancel()
        self.closing = nil
        fadeOut(0.2)
    }

    /// Ana sayfadaki selam satırının yeri. Başka sayfadaysa, üstünde bir pencere açıksa
    /// ya da satır kaydırılıp gittiyse yoktur; selam o zaman olduğu yerde solar.
    private static func landing(in main: UIWindow?) -> CGRect? {
        let r = Router.shared
        guard let main, main.rootViewController?.presentedViewController == nil,
              r.tab == .home, r.depth == 0, !r.menuOpen, !r.searchOpen,
              (HomeStyle.debugOverride ?? HomeStyle(rawValue: UserDefaults.standard.string(forKey: HomeStyle.key) ?? "") ?? .airy) == .airy,
              let frame = HomeGreeting.frame, frame.minY > main.safeAreaInsets.top + 30, frame.maxY < main.bounds.height / 2
        else { return nil }
        return frame
    }

    /// Örtü solarak kalkar; bu sırada dokunuşlar uygulamaya geçer.
    private func fadeOut(_ duration: TimeInterval) {
        guard let window else { return }
        window.isUserInteractionEnabled = false
        window.accessibilityViewIsModal = false
        UIView.animate(withDuration: duration, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            window.alpha = 0
        } completion: { [weak self] _ in
            // Solarken yeniden örtüldüyse dokunma
            guard let self, self.mode == .none else { return }
            window.isHidden = true
            window.rootViewController = nil
            self.state = nil
        }
    }

    #if DEBUG
    private var debugNote = "özet oynamadı"

    /// `-returntest`: arka plandan dönüşün tamamı (duran kare → selam → özet → uygulama)
    /// gerçek pencerede oynar; sonuç Documents/donus.txt'ye yazılır, iOS denetimi okur.
    func runReturnTest(lock: AppLock) async {
        guard ProcessInfo.processInfo.arguments.contains("-returntest") else { return }
        // Ana sayfa çizilsin, açılış örtüsü kalksın
        for _ in 0..<80 where HomeGreeting.frame == nil { try? await Task.sleep(for: .seconds(0.5)) }
        try? await Task.sleep(for: .seconds(6))
        update(.cover, lock: lock)
        didLeave()
        asked = true
        let rested = window.map { !$0.isHidden && $0.alpha == 1 } ?? false
        try? await Task.sleep(for: .seconds(0.5))
        didReturn()
        try? await Task.sleep(for: .seconds(0.8))
        update(.none, lock: lock)
        let covered = window?.isHidden == false
        try? await Task.sleep(for: .seconds(2.5))
        let gone = (window?.isHidden ?? true) && state == nil
        let note = spending?().note ?? "yok"
        let text = "örtü geldi: \(rested) · özet sırasında örtülü: \(covered) · sonunda kalktı: \(gone) · bugün: \(note) · \(debugNote)\n"
        guard let doc = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        try? text.write(to: doc.appendingPathComponent("donus.txt"), atomically: true, encoding: .utf8)
    }
    #endif
}
