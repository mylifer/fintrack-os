import SwiftUI
import UserNotifications
import FinTrackCore
import FinTrackData

@main
struct FinTrackApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var model = AppModel()
    @State private var lock = AppLock()
    @State private var router = Router.shared
    @Environment(\.scenePhase) private var scenePhase

    init() {
        #if DEBUG
        // Örnek veriyle ekran doğrulaması: `-hideamounts` tutarları gizli açar (her açılışta yeniden)
        let args = ProcessInfo.processInfo.arguments
        if args.contains("-demo") { UserDefaults.standard.set(args.contains("-hideamounts"), forKey: "fintrack.amountsHidden") }
        #endif
        Fmt.amountsHidden = UserDefaults.standard.bool(forKey: "fintrack.amountsHidden")
        UNUserNotificationCenter.current().delegate = NotificationRouter.shared
        CSVFile.cleanUp()
        // Ayarlar → Performans kaydı açıksa açılıştan itibaren ölç
        CrashCatcher.install()
        PerfRecorder.shared.startIfEnabled()
    }

    /// DEBUG `-noautounlock`: kilit ekranı doğrulamasında istem açılmasın
    private static var noAutoUnlock: Bool {
        #if DEBUG
        ProcessInfo.processInfo.arguments.contains("-noautounlock")
        #else
        false
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(lock)
                .environment(router)
                .tint(Theme.tint)
                // Liste bölüm başlıkları büyük harfsiz (web kuralı: etiketler küçük harf, 12 pt)
                .textCase(nil)
                .onOpenURL { router.open($0) }
                #if DEBUG
                // `-openurl <url>`: bağlantı/kısayol yönlendirmesini simülatörde dene
                .onAppear {
                    let args = ProcessInfo.processInfo.arguments
                    if let i = args.firstIndex(of: "-openurl"), i + 1 < args.count, let u = URL(string: args[i + 1]) { router.open(u) }
                }
                #endif
                .task { await model.start(config: AppConfig.fromBundle()) }
                .task { model.startPriceTicker() }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background:
                lock.didEnterBackground()
                SecureOverlay.shared.didLeave()
                model.stopPriceTicker()
                // Yerel değişiklikler (onay, yeni işlem) hatırlatmalara yansısın
                Reminders.schedule(model)
            case .active:
                lock.willBecomeActive()
                SecureOverlay.shared.didReturn()
                if lock.isLocked && !Self.noAutoUnlock { Task { await lock.unlock() } }
                model.refreshDerivedIfStale()
                model.startPriceTicker()
                // Başka cihazdaki değişiklikler — açılışta tazele
                if model.userId != nil { Task { await model.refresh() } }
            default:
                break
            }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppLock.self) private var lock
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("fintrack.amountsHidden") private var amountsHidden = false

    var body: some View {
        content
            // Tutarları gizle: biçimleyici modül düzeyinde bir bayrak; değişince
            // ekran yeniden kurulur ki biçimlenmiş tüm tutarlar yenilensin (web PrivacyProvider).
            .id(amountsHidden)
            // Kilit yalnız oturum açıkken anlamlı; uygulama değiştiricide (inactive)
            // içerik de gizlenir. Ayrı pencerede: açık sayfaları da örter.
            .onChange(of: overlayMode, initial: true) { _, m in SecureOverlay.shared.update(m, lock: lock) }
            // Dönüş ekranındaki "Bugünkü harcaman"
            .onAppear { SecureOverlay.shared.spending = { DaySpending(model.reportTransactions, fx: model.fx) } }
            #if DEBUG
            .task { await SecureOverlay.shared.runReturnTest(lock: lock) }
            #endif
        .onChange(of: amountsHidden, initial: true) { _, v in
            Fmt.amountsHidden = v
            model.amountsHiddenChanged()
        }
        // Türetim (kart ekstreleri dahil) tamamlanınca: bayat ekstreden hatırlatma kurulmasın
        .onChange(of: model.derivedStamp) {
            Reminders.schedule(model)
            BudgetAlerts.check(model)
        }
        // Veriler tazelenince: haftalık yedek kopyasının vakti geldiyse yazılır
        .onChange(of: model.lastSync) {
            Task { await BackupCopier.shared.copyIfDue(model) }
        }
        .onChange(of: model.userId) { _, id in
            if id == nil {
                Task { await Reminders.clear() }
                // Bildirim Merkezi'nde kalan (tutar içerebilen) bildirimler de gitsin
                UNUserNotificationCenter.current().removeAllDeliveredNotifications()
                CSVFile.cleanUp()
                Task { await StatementImportView.forgetSession() }
            }
        }
    }

    private var overlayMode: SecureOverlay.Mode {
        guard model.userId != nil else { return .none }
        #if DEBUG
        // `-cover`: gizlilik perdesinin görünümü (ekran doğrulaması)
        if ProcessInfo.processInfo.arguments.contains("-cover") { return .cover }
        #endif
        if lock.isLocked { return .lock }
        return scenePhase == .active ? .none : .cover
    }

    @ViewBuilder private var content: some View {
        #if DEBUG
        if SplashStrip.enabled { SplashStrip() } else if WelcomeStrip.enabled { WelcomeStrip() } else { phaseContent }
        #else
        phaseContent
        #endif
    }

    @ViewBuilder private var phaseContent: some View {
        switch model.phase {
        case .starting:
            SplashView()
        case .missingConfig:
            MissingConfigView()
        case .ready:
            switch model.auth {
            case .signedOut: LoginView()
            case .needsMFA: MFAView()
            case .signedIn: MainTabView()
            }
        }
    }
}

struct MissingConfigView: View {
    var body: some View {
        ContentUnavailableView {
            Label("Supabase anahtarları yok", systemImage: "key.slash")
        } description: {
            Text("ios/scripts/make-secrets.sh betiğini çalıştırıp uygulamayı yeniden derleyin. Anahtarlar .env.local'dan okunur ve git'e girmez.")
        }
    }
}
