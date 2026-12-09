import SwiftUI
import Darwin

// Çökme kaydı: uygulama çökerse (Swift hatası, bellek hatası) o anki çağrı yığını
// telefona yazılır; sonraki açılışta Ayarlar → Destek → "Son çökme kaydı"ndan
// kopyalanır. TestFlight çökme raporu ancak kullanıcı geri bildirim gönderirse
// geliyordu; bu kayıt her zaman var. Adresler "__mh_execute_header + N" biçiminde:
// N, TestFlight iş akışının sakladığı sembol dosyasıyla (`dsym-build-<n>`)
// 0x100000000 + N olarak çözülür. Kayıtta işlem bilgisi yok.

nonisolated(unsafe) private var crashPath: UnsafeMutablePointer<CChar>?
nonisolated(unsafe) private var crashHeader: UnsafeMutablePointer<CChar>?
/// Yığının en üstü (çöken yer) ve en altı (başladığı yer); taşmada arası binlerce kez tekrar eder
private let topCap = 200
private let bottomCap = 60
nonisolated(unsafe) private let crashFrames = UnsafeMutablePointer<UnsafeMutableRawPointer?>.allocate(capacity: 200 + 60)

/// İşaretçi doğrulama (PAC) bitlerini atar: dönüş adresleri sistem kodunda imzalı
private func strip(_ v: UInt64) -> UInt64 { v & 0x0000_007F_FFFF_FFFF }

/// Çöken iş parçacığının çerçeve zincirini kesme bağlamından yürür. `backtrace()`
/// burada işe yaramaz: işleyici ayrı yığında çalışır, `backtrace` o yığının
/// dışına çıkmaz ve yığın taşmasında boş döner.
private func walkFrames(_ ctx: UnsafeMutableRawPointer?) -> (Int, Int) {
    guard let ctx, let mc = ctx.assumingMemoryBound(to: ucontext_t.self).pointee.uc_mcontext else { return (0, 0) }
    #if arch(arm64)
    let pc = mc.pointee.__ss.__pc, lr = mc.pointee.__ss.__lr
    let fp0 = mc.pointee.__ss.__fp
    #elseif arch(x86_64)
    let pc = mc.pointee.__ss.__rip, lr: UInt64 = 0
    let fp0 = mc.pointee.__ss.__rbp
    #else
    return (0, 0)
    #endif
    let me = pthread_self()
    let hi = UInt64(UInt(bitPattern: pthread_get_stackaddr_np(me)))
    let lo = hi &- UInt64(pthread_get_stacksize_np(me))
    // İki geçiş: önce say, sonra üstten `topCap` ve alttan `bottomCap` çerçeveyi yaz
    func walk(_ visit: (Int, UInt64) -> Void) -> Int {
        var i = 0
        if pc != 0 { visit(i, pc); i += 1 }
        if lr != 0 { visit(i, lr); i += 1 }
        var fp = fp0
        while fp >= lo, fp < hi, fp & 7 == 0, i < 400_000,
              let f = UnsafePointer<UInt64>(bitPattern: UInt(fp)) {
            let next = f[0]
            visit(i, f[1]); i += 1
            if next <= fp { break }
            fp = next
        }
        return i
    }
    let total = walk { _, _ in }
    let top = min(total, topCap)
    let bottomStart = max(top, total - bottomCap)
    _ = walk { i, a in
        let p = UnsafeMutableRawPointer(bitPattern: UInt(strip(a)))
        if i < top { crashFrames[i] = p }
        else if i >= bottomStart { crashFrames[topCap + i - bottomStart] = p }
    }
    return (top, total)
}

private func writeLiteral(_ fd: Int32, _ s: StaticString) {
    _ = write(fd, s.utf8Start, s.utf8CodeUnitCount)
}

private func crashHandler(_ sig: Int32, _ info: UnsafeMutablePointer<__siginfo>?, _ ctx: UnsafeMutableRawPointer?) {
    if let path = crashPath {
        let fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0o644)
        if fd >= 0 {
            if let h = crashHeader { _ = write(fd, h, strlen(h)) }
            // "sinyal N" — çökme anında bellek ayırmadan
            var buf: (UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8)
                = (115, 105, 110, 121, 97, 108, 32, 48, 48, 10, 0, 0)   // "sinyal 00\n"
            buf.7 = UInt8(48 + (sig / 10) % 10)
            buf.8 = UInt8(48 + sig % 10)
            withUnsafeBytes(of: &buf) { _ = write(fd, $0.baseAddress, 10) }
            let (top, total) = walkFrames(ctx)
            if top > 0 {
                backtrace_symbols_fd(crashFrames, Int32(top), fd)
                if total > top {
                    if total > 3000 { writeLiteral(fd, "... YIĞIN TAŞMASI (binlerce çerçeve); en alttakiler:\n") }
                    else { writeLiteral(fd, "... en alttaki çerçeveler:\n") }
                    let tail = min(total - top, bottomCap)
                    backtrace_symbols_fd(crashFrames + topCap, Int32(tail), fd)
                }
            } else {
                let n = backtrace(crashFrames, Int32(topCap))
                backtrace_symbols_fd(crashFrames, n, fd)
            }
            close(fd)
        }
    }
    // Sistemin kendi çökme raporu da oluşsun
    signal(sig, SIG_DFL)
    raise(sig)
}

/// Sinyal işleyicisini ayrı yığınla kurar (SA_ONSTACK): yığın taşınca işleyici
/// taşan yığında çalışamaz, eskiden kayıt hiç oluşmuyordu.
func installSignalHandler(_ sig: Int32,
                          _ handler: @convention(c) (Int32, UnsafeMutablePointer<__siginfo>?, UnsafeMutableRawPointer?) -> Void) {
    var a = sigaction()
    a.__sigaction_u = __sigaction_u(__sa_sigaction: handler)
    a.sa_flags = SA_SIGINFO | SA_ONSTACK
    sigemptyset(&a.sa_mask)
    sigaction(sig, &a, nil)
}

#if DEBUG
/// Ana akış yığınında `mb` sınırına koruma sayfası koyar: aşan çağrı SIGBUS/SIGSEGV ile çöker
@MainActor private func limitMainStack(mb: Int) {
    let top = UInt(bitPattern: pthread_get_stackaddr_np(pthread_self()))
    let page = UInt(getpagesize())
    let guardAt = (top - UInt(mb) * 1_048_576) & ~(page - 1)
    let r = mprotect(UnsafeMutableRawPointer(bitPattern: guardAt), Int(page) * 4, PROT_NONE)
    print("DEBUGSTACK sınır \(mb) MB, koruma \(r == 0 ? "kuruldu" : "kurulamadı")")
}
#endif

#if DEBUG
/// `-stacktest`: sonu gelmeyen özyineleme (yığın taşması kaydı denemesi)
@inline(never) private func debugRecurse(_ n: Int) -> Int {
    var pad = (n, n, n, n, n, n, n, n)
    withUnsafeMutableBytes(of: &pad) { $0[0] &+= 1 }
    return debugRecurse(n &+ pad.0) &+ 1
}
#endif

/// Ana akışa ayrı sinyal yığını (bir kez)
@MainActor private func installAltStack() {
    let size = 256 * 1024
    guard let mem = malloc(size) else { return }
    var ss = stack_t(ss_sp: mem, ss_size: size, ss_flags: 0)
    sigaltstack(&ss, nil)
}

enum CrashCatcher {
    static var fileURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("son-cokme.txt")
    }

    /// Açılışta bir kez: işleyicileri kurar (yol ve başlık önceden hazırlanır;
    /// çökme anında bellek ayrılmaz)
    @MainActor static func install() {
        crashPath = strdup(fileURL.path)
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        let date = ISO8601DateFormatter().string(from: Date())
        crashHeader = strdup("FinTrack \(version) (\(build)) · açılış \(date) · iOS \(UIDevice.current.systemVersion)\n")
        installAltStack()
        for sig in [SIGABRT, SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGFPE] {
            installSignalHandler(sig, crashHandler)
        }
        #if DEBUG
        // `-smallstack`: ana akışın yığını telefondaki gibi 1 MB'a sınırlanır (simülatörde
        // 8 MB). Telefonda yığın taşmasıyla çöken şey simülatörde de çöksün.
        if ProcessInfo.processInfo.arguments.contains("-smallstack") { limitMainStack(mb: 1) }
        #endif
        SystemCrashReports.shared.start()
        HangWatch.shared.start(header: "FinTrack \(version) (\(build)) · açılış \(date) · iOS \(UIDevice.current.systemVersion)\n")
        #if DEBUG
        // `-crashtest`: CI'da kaydın yazıldığını doğrulamak için kasıtlı çökme
        // `-hangtest`: ana akışı sonsuza dek kilitle (donma kaydı denemesi)
        if ProcessInfo.processInfo.arguments.contains("-hangtest") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                var x = 0
                while ProcessInfo.processInfo.arguments.count > 0 { x &+= 1 }
                print(x)
            }
        }
        if ProcessInfo.processInfo.arguments.contains("-stacktest") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { print(debugRecurse(1)) }
        }
        if ProcessInfo.processInfo.arguments.contains("-crashtest") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                let empty: [Int] = []
                _ = empty[Int(ProcessInfo.processInfo.processIdentifier) % 7 + 1]
            }
        }
        #endif
    }

    static func lastReport() -> String? {
        try? String(contentsOf: fileURL, encoding: .utf8)
    }

    static func clear() { try? FileManager.default.removeItem(at: fileURL) }
}

/// Ayarlar → Destek: son çökmenin kaydı (varsa)
struct CrashLogSection: View {
    @State private var report = CrashCatcher.lastReport()
    @State private var hang = HangWatch.lastReport()
    @State private var system = SystemCrashReports.lastReport()
    @State private var copied: String?

    var body: some View {
        Section {
            if let report {
                copyButton("Son çökme kaydını kopyala", "exclamationmark.triangle", report)
            }
            if let system {
                copyButton("iOS çökme raporunu kopyala", "iphone.gen3.radiowaves.left.and.right", system)
            }
            if let hang {
                copyButton("Son donma kaydını kopyala", "hourglass", hang)
            }
            if report != nil || hang != nil || system != nil {
                Button("Kayıtları sil", role: .destructive) {
                    CrashCatcher.clear()
                    HangWatch.clear()
                    SystemCrashReports.clear()
                    report = nil
                    hang = nil
                    system = nil
                }
            } else {
                Label("Çökme kaydı yok", systemImage: "checkmark.shield")
                    .foregroundStyle(.secondary)
            }
        } footer: {
            Text("Uygulama çökerse ya da donup kapanırsa nerede olduğu buraya yazılır. iOS'un kendi raporu uygulamayı yeniden açınca gelir (birkaç dakika sürebilir). Kopyalayıp sohbete yapıştırırsan sebebini bulabilirim. İşlem bilgisi içermez.")
        }
    }

    private func copyButton(_ title: String, _ icon: String, _ text: String) -> some View {
        Button {
            UIPasteboard.general.string = text
            copied = title
        } label: {
            Label(copied == title ? "Kopyalandı" : title, systemImage: copied == title ? "checkmark" : icon)
        }
    }
}
