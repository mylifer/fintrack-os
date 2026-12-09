import Foundation
import MetricKit

// Sistem çökme raporu (MetricKit): iOS'un kendi tuttuğu çökme raporu, uygulama
// bir sonraki açılışta teslim alır. CrashCatcher'ın sinyal işleyicisi her
// çökmeyi göremiyor (SwiftUI/UIKit iç durdurmaları `abort_with_reason` ile
// sinyalsiz kapanır; telefonda "çöktü" penceresi çıktı ama kayıt yoktu). Bu
// rapor istisna türü, sonlandırma sebebi, Objective-C hata metni ve çöken
// iş parçacığının çağrı yığınını ("ikili +ofset") içerir. FinTrack satırları
// TestFlight sembol dosyasıyla (`dsym-build-<n>`) 0x100000000 + ofset olarak
// çözülür. İşlem bilgisi içermez.

final class SystemCrashReports: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    static let shared = SystemCrashReports()

    static var fileURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("sistem-cokme.txt")
    }

    private let lock = NSLock()

    /// Açılışta bir kez: aboneliği kurar ve daha önce teslim edilmiş raporları okur
    func start() {
        MXMetricManager.shared.add(self)
        store(MXMetricManager.shared.pastDiagnosticPayloads)
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) { store(payloads) }

    static func lastReport() -> String? {
        try? String(contentsOf: fileURL, encoding: .utf8)
    }

    static func clear() { try? FileManager.default.removeItem(at: fileURL) }

    private func store(_ payloads: [MXDiagnosticPayload]) {
        let reports = payloads.flatMap { p in
            (p.crashDiagnostics ?? []).map { Self.summary($0, at: p.timeStampEnd) }
        }
        guard !reports.isEmpty else { return }
        lock.lock(); defer { lock.unlock() }
        // En yenisi üstte; aynı rapor iki kez yazılmaz; en çok 3 rapor
        let old = (Self.lastReport() ?? "").components(separatedBy: Self.separator).filter { !$0.isEmpty }
        var all: [String] = []
        for r in reports.reversed() + old where !all.contains(r) { all.append(r) }
        try? all.prefix(3).joined(separator: Self.separator)
            .write(to: Self.fileURL, atomically: true, encoding: .utf8)
    }

    private static let separator = "\n\n────────\n\n"

    static func summary(_ d: MXCrashDiagnostic, at date: Date) -> String {
        let f = ISO8601DateFormatter()
        var lines = ["Sistem çökme raporu · \(f.string(from: date))",
                     "FinTrack \(d.applicationVersion) (\(d.metaData.applicationBuildVersion)) · \(d.metaData.osVersion) · \(d.metaData.deviceType)"]
        if let t = d.exceptionType { lines.append("istisna türü \(t)") }
        if let c = d.exceptionCode { lines.append("istisna kodu \(c)") }
        if let s = d.signal { lines.append("sinyal \(s)") }
        if let r = d.terminationReason { lines.append("sebep \(r)") }
        if let v = d.virtualMemoryRegionInfo { lines.append("bellek \(v)") }
        if #available(iOS 17.0, *), let e = d.exceptionReason {
            lines.append("hata \(e.exceptionName) (\(e.className)): \(e.composedMessage)")
        }
        lines.append(contentsOf: frames(d.callStackTree.jsonRepresentation()))
        return lines.joined(separator: "\n")
    }

    /// Çöken iş parçacığının yığını, en üstteki çağrıdan başlayarak
    static func frames(_ json: Data) -> [String] {
        guard let obj = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
              let stacks = obj["callStacks"] as? [[String: Any]] else { return ["(yığın okunamadı)"] }
        let crashed = stacks.first { $0["threadAttributed"] as? Bool == true } ?? stacks.first
        var out = ["yığın:"]
        var frame = (crashed?["callStackRootFrames"] as? [[String: Any]])?.first
        while let f = frame, out.count <= 80 {
            let name = f["binaryName"] as? String ?? "?"
            let off = (f["offsetIntoBinaryTextSegment"] as? NSNumber)?.uint64Value ?? 0
            out.append("\(out.count - 1) \(name) +0x\(String(off, radix: 16))")
            frame = (f["subFrames"] as? [[String: Any]])?.first
        }
        return out
    }
}
