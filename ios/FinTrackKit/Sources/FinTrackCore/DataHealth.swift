import Foundation

/// Veri sağlığı — web src/lib/data-health/scan.ts'in iPhone karşılığı (alt kümesi).
///
/// Web'deki arka plan taramasının yalnız işlem satırlarından hesaplanan, kesin
/// kontrolleri burada: taksit kuruşları (`scanInstallmentRounding`), taksitli
/// iadelerin işareti (`findRefundSignFixes`) ve taksit tutarları
/// (`findInstallmentAnomalies`). Onarım iPhone'da YOK: bulgu listelenir, satır
/// açılıp elle düzeltilebilir; toplu onarım web'de Ayarlar → Veri sağlığı'nda.
///
/// Bulgu kimliği web'dekiyle aynı biçimde (`check:key`) — "gizle" kararı yeni
/// bir bulgu çıkınca geri gelir.
public enum DataHealth {
    public enum Check: String, Sendable, CaseIterable {
        case kurus, iadeIsaret = "iade-isaret", taksitTutar = "taksit-tutar"

        public var title: String {
            switch self {
            case .kurus: "Taksit kuruşları"
            case .iadeIsaret: "Taksitli iadelerin işareti"
            case .taksitTutar: "Taksit tutarları"
            }
        }
    }

    public struct Finding: Identifiable, Hashable, Sendable {
        public var check: Check
        /// Kontrol içinde kararlı kimlik (taksit grubu, tür)
        public var key: String
        public var description: String
        /// Kullanıcıya gösterilen kısa açıklama
        public var detail: String
        /// Açılacak satır (grubun ilk taksidi)
        public var transactionId: String
        public var id: String { "\(check.rawValue):\(key)" }
    }

    /// Web'de "Sorun değil" denmiş bulgular çıkarılmış liste (kimlikler iki uygulamada aynı).
    public static func visible(_ findings: [Finding], ignored: Set<String>) -> [Finding] {
        ignored.isEmpty ? findings : findings.filter { !ignored.contains($0.id) }
    }

    public static func scan(_ transactions: [Transaction]) -> [Finding] {
        var groups: [String: [Transaction]] = [:]
        var order: [String] = []
        for t in transactions where t.isLive && t.isInstallment {
            guard let g = t.installGroupId, !g.isEmpty else { continue }
            if groups[g] == nil { order.append(g) }
            groups[g, default: []].append(t)
        }
        var out: [Finding] = []
        for g in order {
            let rows = (groups[g] ?? []).sorted {
                ($0.installIndex ?? 0, $0.date) < ($1.installIndex ?? 0, $1.date)
            }
            if let f = rounding(g, rows) { out.append(f) }
            if let f = refundSign(g, rows) { out.append(f) }
            if let f = anomaly(g, rows) { out.append(f) }
        }
        return out
    }

    // MARK: - Taksit kuruşları (web scanInstallmentRounding)

    /// Eski kuralla (kuruş kalanı ilk taksitlere dağıtılmış) bölünmüş grup; banka
    /// kuralında kalanın TAMAMI 1. taksittedir.
    static func rounding(_ groupId: String, _ rows: [Transaction]) -> Finding? {
        let n = rows.count
        guard n >= 2 else { return nil }
        if rows.indices.contains(where: { rows[$0].installIndex != $0 + 1 || (rows[$0].installTotal ?? n) != n }) { return nil }
        if rows.contains(where: { $0.currency != rows[0].currency || !($0.amount > 0) }) { return nil }
        let minors = rows.map { Money.toMinor($0.amount) }
        let total = Money.toMajor(minors.reduce(0, +))
        let legacy = Money.split(total, n).map(Money.toMinor)
        guard legacy == minors else { return nil }
        let bank = Money.splitInstallments(total, n).map(Money.toMinor)
        guard bank != minors else { return nil }
        return Finding(check: .kurus, key: groupId, description: label(rows),
                       detail: "Kuruşlar eski kuralla bölünmüş: 1. taksit \(Fmt.currency(Money.toMajor(bank[0]), rows[0].currency)) olmalı",
                       transactionId: rows[0].id)
    }

    // MARK: - Taksitli iadelerin işareti (web findRefundSignFixes)

    /// 1. taksidi eksi (iade) olan grupta artı tutarlı taksit: iade borç gibi sayılıyor.
    static func refundSign(_ groupId: String, _ rows: [Transaction]) -> Finding? {
        let expense = rows.filter { $0.type == .expense }
        guard let first = expense.first(where: { $0.installIndex == 1 }), Money.toMinor(first.amount) < 0 else { return nil }
        let wrong = expense.filter { Money.toMinor($0.amount) > 0 }
        guard !wrong.isEmpty else { return nil }
        return Finding(check: .iadeIsaret, key: groupId, description: first.description.isEmpty ? "Taksitli iade" : first.description,
                       detail: "Taksitli iadenin \(wrong.count) taksidi borç olarak girilmiş",
                       transactionId: first.id)
    }

    // MARK: - Taksit tutarları (web findInstallmentAnomalies)

    /// Grubun en sık tutarı (eşitlikte küçük olan): beklenen taksit tutarı.
    static func mode(_ values: [Int]) -> Int {
        var counts: [Int: Int] = [:]
        for v in values { counts[v, default: 0] += 1 }
        var best = values.first ?? 0, bestN = 0
        for (v, n) in counts where n > bestN || (n == bestN && v < best) { best = v; bestN = n }
        return best
    }

    static func anomaly(_ groupId: String, _ rows: [Transaction]) -> Finding? {
        guard let any = rows.first else { return nil }
        let minors = rows.map { Money.toMinor($0.amount) }
        // İşareti karışık grup: iade işareti kontrolünün konusu
        if minors.contains(where: { $0 > 0 }) && minors.contains(where: { $0 < 0 }) { return nil }
        let head = rows.first { $0.installIndex == 1 } ?? any
        func finding(_ kind: String, _ detail: String) -> Finding {
            Finding(check: .taksitTutar, key: "\(groupId)|\(kind)", description: label(rows),
                    detail: detail, transactionId: head.id)
        }

        let totals = Set(rows.map { $0.installTotal ?? 0 })
        if totals.count > 1 {
            let list = totals.sorted().map(String.init).joined(separator: " ve ")
            return finding("count", "Taksit sayısı tutmuyor: satırlar \(list) taksit yazıyor")
        }
        let n = any.installTotal ?? 0
        guard n >= 2 else { return nil }

        var seen: [Int: Int] = [:]
        for t in rows { seen[t.installIndex ?? 0, default: 0] += 1 }
        let doubled = seen.filter { $0.value > 1 }.map(\.key).sorted()
        if !doubled.isEmpty {
            return finding("duplicate", "\(doubled.map(String.init).joined(separator: ", ")). taksit iki kez girilmiş (\(n) taksit)")
        }
        let missing = (1...n).filter { seen[$0] == nil }
        if !missing.isEmpty {
            let what = missing.count == 1 ? "\(missing[0]). taksit" : "\(missing.count) taksit"
            return finding("missing", "\(what) eksik (\(rows.count)/\(n) satır var)")
        }
        if rows.contains(where: { $0.currency != any.currency }) { return nil }

        // Banka kuralı: taksitler eşit, kuruş kalanı (< n kuruş) tek taksitte.
        let abs = minors.map { Swift.abs($0) }
        let m = mode(abs)
        let off = abs.indices.filter { Swift.abs(abs[$0] - m) >= n }
        guard !off.isEmpty else { return nil }
        var worst = off[0]
        for i in off where Swift.abs(abs[i] - m) > Swift.abs(abs[worst] - m) { worst = i }
        let more = off.count > 1 ? " (\(off.count) taksit sapıyor)" : ""
        let cur = any.currency
        return finding("amount", "\(rows[worst].installIndex ?? worst + 1). taksit \(Fmt.currency(Money.toMajor(abs[worst]), cur)), diğerleri \(Fmt.currency(Money.toMajor(m), cur))\(more)")
    }

    static func label(_ rows: [Transaction]) -> String {
        let head = rows.first { $0.installIndex == 1 } ?? rows.first
        let d = head?.description ?? ""
        return d.isEmpty ? "Taksitli işlem" : d
    }
}
