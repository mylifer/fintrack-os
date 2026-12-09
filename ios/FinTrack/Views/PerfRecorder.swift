import SwiftUI
import QuartzCore
import Darwin
import FinTrackData

// Donma örnekleyicisi: ana akış 80 ms'den uzun yanıt vermezse ana akışa sinyal
// gönderilir ve o anki çağrı yığını kaydedilir. Hem CI ölçümü (PerfProbe, DEBUG)
// hem de kullanıcının açtığı "Performans kaydı" (Ayarlar, her sürümde) kullanır.
nonisolated(unsafe) private let perfFrames = UnsafeMutablePointer<UnsafeMutableRawPointer?>.allocate(capacity: 96)
nonisolated(unsafe) private var perfFrameCount: Int32 = 0
nonisolated(unsafe) private var perfSampled: Int32 = 0
nonisolated(unsafe) private var perfPending: Int32 = 0

private typealias DemangleFn = @convention(c) (UnsafePointer<CChar>?, Int, UnsafeMutablePointer<CChar>?,
                                               UnsafeMutablePointer<Int>?, UInt32) -> UnsafeMutablePointer<CChar>?

final class StallSampler: @unchecked Sendable {
    private let mainThread: pthread_t
    private var running = true
    private let lock = NSLock()
    private var inclusive: [String: Int] = [:]
    private var leaf: [String: Int] = [:]
    /// Sistem dahil yığının en üstteki üç çerçevesi (SwiftUI içinde nerede donuyor)
    private var sysTop: [String: Int] = [:]
    /// Her donmanın başladığı an ve süresi (ms)
    private var stalls: [(at: CFTimeInterval, ms: Int)] = []
    private(set) var samples = 0
    private var names: [UInt: String] = [:]
    private var anyNames: [UInt: String] = [:]
    private let demangle: DemangleFn? = {
        guard let p = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "swift_demangle") else { return nil }
        return unsafeBitCast(p, to: DemangleFn.self)
    }()

    init(mainThread: pthread_t) {
        self.mainThread = mainThread
        signal(SIGUSR2) { _ in
            perfFrameCount = backtrace(perfFrames, 96)
            perfSampled = 1
        }
    }

    func start() {
        let t = Thread { [self] in loop() }
        t.qualityOfService = .userInteractive
        t.start()
    }

    func stop() { lock.lock(); running = false; lock.unlock() }

    private var isRunning: Bool { lock.lock(); defer { lock.unlock() }; return running }

    private func loop() {
        while isRunning {
            perfPending = 1
            let sent = CACurrentMediaTime()
            DispatchQueue.main.async { perfPending = 0 }
            usleep(80_000)
            var stalled = false
            // Ana akış 80 ms'dir boşalmadı: donma sürerken 40 ms'de bir örnekle
            while perfPending == 1, isRunning {
                stalled = true
                perfSampled = 0
                pthread_kill(mainThread, SIGUSR2)
                var waited = 0
                while perfSampled == 0, waited < 50 { usleep(1_000); waited += 1 }
                if perfSampled == 1 { record() }
                usleep(40_000)
            }
            if stalled {
                let ms = Int((CACurrentMediaTime() - sent) * 1000)
                lock.lock(); stalls.append((sent, ms)); if stalls.count > 300 { stalls.removeFirst() }; lock.unlock()
            }
        }
    }

    /// Uygulama çerçevesi: adı (DEBUG'da var) ve görüntü içi adres (yayın sürümünde
    /// adlar silinir; adres sembol dosyasıyla çözülür)
    private func name(_ addr: UnsafeMutableRawPointer) -> String? {
        let key = UInt(bitPattern: addr)
        if let n = names[key] { return n.isEmpty ? nil : n }
        var info = Dl_info()
        var out = ""
        if dladdr(addr, &info) != 0, let f = info.dli_fname, String(cString: f).contains("FinTrack") {
            let off = key &- UInt(bitPattern: info.dli_fbase) &- 1
            out = String(format: "FinTrack+0x%lx", off)
            if let s = info.dli_sname {
                var text = String(cString: s)
                if let d = demangle, let r = d(s, strlen(s), nil, nil, 0) {
                    text = String(cString: r)
                    free(r)
                }
                if !text.contains("mh_execute_header") { out += " " + String(text.prefix(200)) }
            }
        }
        names[key] = out
        return out.isEmpty ? nil : out
    }

    /// Her kitaplıktan çerçeve adı: "SwiftUICore`…"
    private func anyName(_ addr: UnsafeMutableRawPointer) -> String {
        let key = UInt(bitPattern: addr)
        if let n = anyNames[key] { return n }
        var info = Dl_info()
        var out = "?"
        if dladdr(addr, &info) != 0 {
            let lib = info.dli_fname.map { String(cString: $0).split(separator: "/").last.map(String.init) ?? "?" } ?? "?"
            if lib.contains("FinTrack") {
                out = name(addr) ?? lib
            } else {
                var text = info.dli_sname.map { String(cString: $0) } ?? "?"
                if let s = info.dli_sname, let d = demangle, let r = d(s, strlen(s), nil, nil, 0) {
                    text = String(cString: r)
                    free(r)
                }
                out = "\(lib)`\(text.prefix(140))"
            }
        }
        anyNames[key] = out
        return out
    }

    /// Sinyal geçiş çerçevesi (_sigtramp). Telefonda sistem adları gizli: kitaplık adından tanınır.
    private static func isHandlerFrame(_ s: String) -> Bool {
        s.contains("sigtramp") || s.hasPrefix("libsystem_platform.dylib`")
    }

    private func record() {
        let n = Int(perfFrameCount)
        var chain: [String] = []
        for i in 0..<n where chain.count < 3 {
            guard let a = perfFrames[i] else { continue }
            let s = anyName(a)
            if Self.isHandlerFrame(s) || s.contains("StallSampler") || s.contains("backtrace") { chain = []; continue }
            chain.append(s)
        }
        var seen = Set<String>()
        var first: String?
        // Sinyal işleyicisinin kendi çerçeveleri atlanır (_sigtramp'tan sonrası asıl yığın)
        var startAt = 0
        for i in 0..<min(n, 6) { if let a = perfFrames[i], Self.isHandlerFrame(anyName(a)) { startAt = i + 1; break } }
        for i in startAt..<max(startAt, n) {
            guard let a = perfFrames[i], let s = name(a) else { continue }
            if s.contains("StallSampler") || s.contains("PerfProbe") { continue }
            if first == nil { first = s }
            seen.insert(s)
        }
        lock.lock()
        samples += 1
        if !chain.isEmpty { sysTop[chain.joined(separator: " ← "), default: 0] += 1 }
        for s in seen { inclusive[s, default: 0] += 1 }
        if let first { leaf[first, default: 0] += 1 }
        lock.unlock()
    }

    func report(_ log: (String) -> Void, since origin: CFTimeInterval? = nil, reset: Bool = true) {
        lock.lock(); defer { lock.unlock() }
        if let origin {
            let list = stalls.filter { $0.ms >= 100 }
            log("donmalar (≥100 ms): \(list.count)")
            for s in list.suffix(60) { log("  \(String(format: "%.1f", s.at - origin)) sn: \(s.ms) ms") }
        }
        log("örnek sayısı \(samples) (her biri ~40 ms donma)")
        for (s, c) in inclusive.sorted(by: { $0.value > $1.value }).prefix(40) { log("  kapsayan \(c): \(s)") }
        for (s, c) in leaf.sorted(by: { $0.value > $1.value }).prefix(15) { log("  en üstte \(c): \(s)") }
        for (s, c) in sysTop.sorted(by: { $0.value > $1.value }).prefix(20) { log("  sistem üstü \(c): \(s)") }
        if reset { inclusive = [:]; leaf = [:]; sysTop = [:]; stalls = []; samples = 0 }
    }
}

/// Kullanıcının açtığı performans kaydı (Ayarlar → Performans kaydı). Açıkken her
/// sekme / sayfa geçişinden sonraki en uzun kare aralığı ve ana akışın donduğu
/// anlardaki çağrı yığınları toplanır. Rapor yalnız süre ve kod adı içerir, veri içermez.
@MainActor
final class PerfRecorder: NSObject {
    static let shared = PerfRecorder()
    static let key = "fintrack.perfLog"

    private var link: CADisplayLink?
    private var sampler: StallSampler?
    private var last: CFTimeInterval = 0
    private var maxGap: CFTimeInterval = 0
    private var lines: [String] = []
    private var visited: Set<String> = []
    private var pending: (label: String, t0: CFTimeInterval)?
    private var finishTask: Task<Void, Never>?
    /// Ölçümün başladığı an (süreler buna göre yazılır)
    private var origin: CFTimeInterval = CACurrentMediaTime()

    var isRunning: Bool { link != nil }

    /// Kayıt ayarı açıksa başlat (uygulama açılışında çağrılır)
    func startIfEnabled() {
        guard UserDefaults.standard.bool(forKey: Self.key) else { return }
        start()
    }

    func start() {
        guard link == nil else { return }
        let l = CADisplayLink(target: self, selector: #selector(tick(_:)))
        l.add(to: .main, forMode: .common)
        link = l
        let s = StallSampler(mainThread: pthread_self())
        s.start()
        sampler = s
        origin = CACurrentMediaTime()
        lines = []
        visited = []
        note("kayıt başladı (açılıştan \(String(format: "%.1f", Self.sinceProcessStart())) sn sonra)")
    }

    func stop() {
        link?.invalidate(); link = nil
        sampler?.stop(); sampler = nil
        finishTask?.cancel(); pending = nil
    }

    @objc private func tick(_ l: CADisplayLink) {
        if last > 0 { maxGap = max(maxGap, l.timestamp - last) }
        last = l.timestamp
    }

    private func stamp() -> String { String(format: "%6.1f sn", CACurrentMediaTime() - origin) }

    func note(_ s: String) {
        guard isRunning else { return }
        lines.append("\(stamp())  \(s)")
        if lines.count > 600 { lines.removeFirst(lines.count - 600) }
    }

    /// Bir geçiş oldu (sekme, sayfa, Menü): ardından gelen 1,2 sn'deki en uzun kare ölçülür
    func mark(_ label: String) {
        guard isRunning else { return }
        finish()
        let first = visited.insert(label).inserted
        maxGap = 0; last = 0
        pending = (first ? "\(label) (ilk)" : label, CACurrentMediaTime())
        finishTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(1200))
            guard !Task.isCancelled else { return }
            self?.finish()
        }
    }

    private func finish() {
        finishTask?.cancel(); finishTask = nil
        guard let p = pending else { return }
        pending = nil
        let t = String(format: "%6.1f sn", p.t0 - origin)
        lines.append("\(t)  \(p.label): en uzun kare \(Int(maxGap * 1000)) ms")
    }

    func report(model: AppModel) -> String {
        finish()
        var out: [String] = []
        let info = Bundle.main.infoDictionary
        var u = utsname(); uname(&u)
        let device = withUnsafeBytes(of: &u.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        out.append("FinTrack performans raporu")
        out.append("sürüm \(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?")) · \(device) · iOS \(UIDevice.current.systemVersion)")
        out.append("işlem \(model.transactions.count) · hesap \(model.accounts.count) · kategori \(model.categories.count) · yatırım işlemi \(model.investments.count)")
        out.append(isRunning ? "kayıt açık" : "kayıt kapalı")
        out.append("— geçişler —")
        out.append(contentsOf: lines)
        out.append("— donmalar —")
        sampler?.report({ out.append($0) }, since: origin, reset: false)
        return out.joined(separator: "\n")
    }

    /// İşlemin başlamasından bu yana geçen süre (sn)
    static func sinceProcessStart() -> Double {
        var kp = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, 4, &kp, &size, nil, 0) == 0 else { return 0 }
        let st = kp.kp_proc.p_un.__p_starttime
        let start = Double(st.tv_sec) + Double(st.tv_usec) / 1_000_000
        return Date().timeIntervalSince1970 - start
    }
}

/// Ayarlar'daki "Performans kaydı" bölümü
struct PerfLogSection: View {
    @Environment(AppModel.self) private var model
    @AppStorage(PerfRecorder.key) private var enabled = false
    @State private var copied = false

    var body: some View {
        Section {
            Toggle("Performans kaydı", isOn: $enabled)
                .onChange(of: enabled) { _, on in
                    if on { PerfRecorder.shared.start() } else { PerfRecorder.shared.stop() }
                }
            if enabled {
                Button {
                    UIPasteboard.general.string = PerfRecorder.shared.report(model: model)
                    copied = true
                } label: {
                    Label(copied ? "Rapor kopyalandı" : "Raporu kopyala",
                          systemImage: copied ? "checkmark" : "doc.on.doc")
                }
            }
        } header: {
            Text("Destek")
        } footer: {
            Text("Açıkken sekme ve sayfa geçişlerinin süresi ölçülür. En doğru sonuç için aç, uygulamayı tamamen kapatıp yeniden aç, birkaç geçiş yap, sonra raporu kopyala. Raporda yalnız süreler ve kod adları var; işlem bilgisi yok.")
        }
    }
}
