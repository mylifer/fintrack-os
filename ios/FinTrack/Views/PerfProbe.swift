#if DEBUG
import SwiftUI
import QuartzCore
import FinTrackData

/// Sekme geçişi donma ölçümü (yalnız DEBUG, `-perftabs`): uygulama sekmeleri
/// kendisi sırayla değiştirir; her geçişten sonraki en uzun kare aralığını
/// (ana akışın donduğu süre) yazar ve kapanır. CI'da `simctl launch --console-pty`
/// ile okunur.
@MainActor
final class PerfProbe: NSObject {
    private var link: CADisplayLink?
    private var last: CFTimeInterval = 0
    private var maxGap: CFTimeInterval = 0

    static var enabled: Bool { ProcessInfo.processInfo.arguments.contains("-perftabs") }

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
        let order: [MainTabView.Tab] = [.transactions, .budgets, .payments, .home]
        for round in 1...3 {
            for t in order {
                maxGap = 0
                last = 0
                let t0 = CACurrentMediaTime()
                router.tab = t
                try? await Task.sleep(for: .milliseconds(1500))
                log("tur\(round) \(t.rawValue): en uzun donma \(Int(maxGap * 1000)) ms (ölçüm \(Int((CACurrentMediaTime() - t0) * 1000)) ms)")
            }
        }
        link.invalidate()
        log("bitti")
        exit(0)
    }
}
#endif
