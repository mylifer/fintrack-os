#if DEBUG
import SwiftUI
import QuartzCore
import Darwin
import FinTrackData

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
                for p in [MenuPage.payments, .accounts, .monthly] {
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
        let order: [MainTabView.Tab] = [.transactions, .reports, .investments, .budgets, .home]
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
