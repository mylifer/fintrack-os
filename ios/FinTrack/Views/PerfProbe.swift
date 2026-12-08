#if DEBUG
import SwiftUI
import QuartzCore
import Darwin
import FinTrackData

// Donma örnekleyicisi: ana akış 80 ms'den uzun yanıt vermezse, ana akışa sinyal
// gönderilip o anki çağrı yığını kaydedilir. Sonunda en çok görülen uygulama
// fonksiyonları yazılır (yalnız DEBUG, `-perftabs`).
nonisolated(unsafe) private let perfFrames = UnsafeMutablePointer<UnsafeMutableRawPointer?>.allocate(capacity: 96)
nonisolated(unsafe) private var perfFrameCount: Int32 = 0
nonisolated(unsafe) private var perfSampled: Int32 = 0
nonisolated(unsafe) private var perfPending: Int32 = 0

private typealias DemangleFn = @convention(c) (UnsafePointer<CChar>?, Int, UnsafeMutablePointer<CChar>?,
                                               UnsafeMutablePointer<Int>?, UInt32) -> UnsafeMutablePointer<CChar>?

private final class StallSampler: @unchecked Sendable {
    private let mainThread: pthread_t
    private var running = true
    private let lock = NSLock()
    private var inclusive: [String: Int] = [:]
    private var leaf: [String: Int] = [:]
    private(set) var samples = 0
    private var names: [UInt: String] = [:]
    private var anyNames: [UInt: String] = [:]
    /// Sistem dahil yığının en üstteki üç çerçevesi (SwiftUI içinde nerede donuyor)
    private var sysTop: [String: Int] = [:]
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
            DispatchQueue.main.async { perfPending = 0 }
            usleep(80_000)
            // Ana akış 80 ms'dir boşalmadı: donma sürerken 40 ms'de bir örnekle
            while perfPending == 1, isRunning {
                perfSampled = 0
                pthread_kill(mainThread, SIGUSR2)
                var waited = 0
                while perfSampled == 0, waited < 50 { usleep(1_000); waited += 1 }
                if perfSampled == 1 { record() }
                usleep(40_000)
            }
        }
    }

    private func name(_ addr: UnsafeMutableRawPointer) -> String? {
        let key = UInt(bitPattern: addr)
        if let n = names[key] { return n.isEmpty ? nil : n }
        var info = Dl_info()
        var out = ""
        if dladdr(addr, &info) != 0, let f = info.dli_fname, String(cString: f).contains("FinTrack"),
           let s = info.dli_sname {
            var text = String(cString: s)
            if let d = demangle, let r = d(s, strlen(s), nil, nil, 0) {
                text = String(cString: r)
                free(r)
            }
            out = String(text.prefix(220))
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
            var text = info.dli_sname.map { String(cString: $0) } ?? "?"
            if let s = info.dli_sname, let d = demangle, let r = d(s, strlen(s), nil, nil, 0) {
                text = String(cString: r)
                free(r)
            }
            out = "\(lib)`\(text.prefix(140))"
        }
        anyNames[key] = out
        return out
    }

    private func record() {
        let n = Int(perfFrameCount)
        var chain: [String] = []
        for i in 0..<n where chain.count < 3 {
            guard let a = perfFrames[i] else { continue }
            let s = anyName(a)
            if s.contains("sigtramp") || s.contains("StallSampler") || s.contains("backtrace") { chain = []; continue }
            chain.append(s)
        }
        if !chain.isEmpty {
            lock.lock(); sysTop[chain.joined(separator: " ← "), default: 0] += 1; lock.unlock()
        }
        var seen = Set<String>()
        var first: String?
        for i in 0..<n {
            guard let a = perfFrames[i], let s = name(a) else { continue }
            if s.contains("StallSampler") || s.contains("PerfProbe") { continue }
            if first == nil { first = s }
            seen.insert(s)
        }
        lock.lock()
        samples += 1
        for s in seen { inclusive[s, default: 0] += 1 }
        if let first { leaf[first, default: 0] += 1 }
        lock.unlock()
    }

    func report(_ log: (String) -> Void) {
        lock.lock(); defer { lock.unlock() }
        log("örnek sayısı \(samples) (her biri ~40 ms donma)")
        for (s, c) in inclusive.sorted(by: { $0.value > $1.value }).prefix(40) { log("  kapsayan \(c): \(s)") }
        for (s, c) in leaf.sorted(by: { $0.value > $1.value }).prefix(15) { log("  en üstte \(c): \(s)") }
        for (s, c) in sysTop.sorted(by: { $0.value > $1.value }).prefix(15) { log("  sistem üstü \(c): \(s)") }
        inclusive = [:]; leaf = [:]; sysTop = [:]; samples = 0
    }
}

/// Sekme geçişi donma ölçümü: uygulama sekmeleri kendisi sırayla değiştirir;
/// her geçişten sonraki en uzun kare aralığını yazar, sonunda donma örneklerini
/// özetler ve kapanır. CI'da `simctl launch --console-pty` ile okunur.
@MainActor
final class PerfProbe: NSObject {
    private var link: CADisplayLink?
    private var last: CFTimeInterval = 0
    private var maxGap: CFTimeInterval = 0

    static var enabled: Bool {
        let a = ProcessInfo.processInfo.arguments
        return a.contains("-perftabs") || a.contains("-perfnav")
    }

    @objc private func tick(_ l: CADisplayLink) {
        if last > 0 { maxGap = max(maxGap, l.timestamp - last) }
        last = l.timestamp
    }

    private func log(_ s: String) {
        print("PERF \(s)")
        fflush(stdout)
    }

    func run(router: Router, model: AppModel) async {
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
        let start = CACurrentMediaTime()
        while model.derived == nil, CACurrentMediaTime() - start < 40 {
            try? await Task.sleep(for: .milliseconds(200))
        }
        log("hazır \(Int((CACurrentMediaTime() - start) * 1000)) ms, işlem \(model.transactions.count)")
        try? await Task.sleep(for: .seconds(3))
        let sampler = StallSampler(mainThread: pthread_self())
        sampler.start()
        // `-perfnav`: Menü'den sayfa açılışı (Yatırımlar, Hesaplar, Raporlar) ve geri dönüş
        if ProcessInfo.processInfo.arguments.contains("-perfnav") {
            func measure(_ label: String, _ ms: Int = 2000, _ act: () -> Void) async {
                maxGap = 0; last = 0
                let t0 = CACurrentMediaTime()
                act()
                try? await Task.sleep(for: .milliseconds(ms))
                log("\(label): en uzun kare aralığı \(Int(maxGap * 1000)) ms, bekleme \(Int((CACurrentMediaTime() - t0) * 1000)) ms")
            }
            // Kullanıcının yolu: Yatırımlar sekmesi → bir varlık → geri (yolu kısaltan geri
            // tuşu gibi) → başka sekme → tekrar Yatırımlar. Üç kez.
            for round in 1...3 {
                await measure("tur\(round) yatırımlar sekmesi") { router.select(.investments) }
                if let a = model.holdings.first?.asset {
                    await measure("tur\(round) varlık detayı") { router.push(InvestmentAssetRoute(asset: a)) }
                    await measure("tur\(round) geri") { router.stacks[.investments]?.path.removeLast() }
                }
                await measure("tur\(round) ana sayfa", 1000) { router.tab = .home }
            }
            for round in 1...2 {
                for p in [MenuPage.payments, .accounts, .reports, .monthly] {
                    await measure("tur\(round) aç \(p.rawValue)") { router.openPage(p) }
                    await measure("tur\(round) geri \(p.rawValue)", 1000) {
                        if (router.stacks[router.tab]?.count ?? 0) > 0 { router.stacks[router.tab]?.path.removeLast() }
                    }
                }
            }
            sampler.stop()
            sampler.report(log)
            link.invalidate()
            log("bitti")
            exit(0)
        }
        let order: [MainTabView.Tab] = [.transactions, .budgets, .investments, .home]
        for round in 1...3 {
            for t in order {
                maxGap = 0
                last = 0
                let t0 = CACurrentMediaTime()
                router.tab = t
                try? await Task.sleep(for: .milliseconds(1500))
                log("tur\(round) \(t.rawValue): en uzun kare aralığı \(Int(maxGap * 1000)) ms, bekleme \(Int((CACurrentMediaTime() - t0) * 1000)) ms")
            }
        }
        // Hiç dokunmadan bekleme: sürekli çalışan bir iş var mı
        let t0 = CACurrentMediaTime()
        try? await Task.sleep(for: .seconds(3))
        log("boşta 3 sn bekleme \(Int((CACurrentMediaTime() - t0) * 1000)) ms")
        sampler.stop()
        sampler.report(log)
        link.invalidate()
        log("bitti")
        exit(0)
    }
}
#endif
