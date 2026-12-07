import Foundation

/* ── Yatırım getirisi — web src/lib/utils/investment-returns.ts + closed-positions.ts ──
   Ağırlıklı ortalama maliyet; satış, SATIŞ ANINDAKİ ortalama maliyetle düşer.
   İşlemler (tarih, createdAt) sırasıyla oynatılır. Tutarlar kuruş-tam (Money).
─────────────────────────────────────────────────────────────────────────── */

public struct RealizedSale: Hashable, Sendable {
    public let id: String
    public let asset: String
    public let date: String
    public let quantity: Double
    public let proceeds: Double
    public let cost: Double
    public let gain: Double
}

public struct ClosedPosition: Hashable, Sendable, Identifiable {
    public let asset: String
    public let firstBuy: String
    public let lastSell: String
    public let daysHeld: Int
    public let bought: Double
    public let sold: Double
    public let soldCost: Double
    public let realized: Double
    /// realized / soldCost × 100; maliyet yoksa nil
    public let realizedPct: Double?
    public let xirr: Double?
    public let lastSellPrice: Double
    public let txCount: Int
    public var id: String { asset }
}

public enum InvestmentReturns {
    /// Yıllıklaştırma için en kısa süre (gün)
    public static let xirrMinDays = 30
    static let qtyEps = 0.000001

    static func byTime(_ a: InvestmentTransaction, _ b: InvestmentTransaction) -> Bool {
        a.date != b.date ? a.date < b.date : a.createdAt < b.createdAt
    }

    /// Tüm satışların gerçekleşen kâr/zararı (brüt)
    public static func realizedSales(_ txs: [InvestmentTransaction]) -> [RealizedSale] {
        var pos: [String: (qty: Double, cost: Double)] = [:]
        var out: [RealizedSale] = []
        for t in txs.sorted(by: byTime) {
            var p = pos[t.asset] ?? (0, 0)
            if t.type == "buy" {
                p.cost = Money.add(p.cost, t.quantity * t.pricePerUnit)
                p.qty += t.quantity
                pos[t.asset] = p
                continue
            }
            let avg = p.qty > 0 ? p.cost / p.qty : 0
            let soldQty = min(t.quantity, p.qty)
            let cost = Money.round(soldQty * avg)
            let proceeds = Money.round(t.quantity * t.pricePerUnit)
            out.append(RealizedSale(id: t.id, asset: t.asset, date: t.date, quantity: t.quantity,
                                    proceeds: proceeds, cost: cost, gain: Money.sub(proceeds, cost)))
            p.qty = max(0, p.qty - t.quantity)
            p.cost = p.qty * avg
            pos[t.asset] = p
        }
        return out
    }

    private static func days(_ from: String, _ to: String) -> Int {
        guard let a = DateUtil.parseDay(from), let b = DateUtil.parseDay(to) else { return 0 }
        return DateUtil.calendar.dateComponents([.day], from: a, to: b).day ?? 0
    }

    /// Düzensiz aralıklı akışların yıllık iç verim oranı (0.25 = %25). Alım −, satış/değer +.
    public static func xirr(_ flows: [(date: String, amount: Double)]) -> Double? {
        let fs = flows.filter { $0.amount.isFinite && $0.amount != 0 }
        guard fs.contains(where: { $0.amount < 0 }), fs.contains(where: { $0.amount > 0 }),
              let t0 = fs.map(\.date).min() else { return nil }
        let ys = fs.map { (y: Double(days(t0, $0.date)) / 365, a: $0.amount) }
        func npv(_ r: Double) -> Double { ys.reduce(0) { $0 + $1.a / pow(1 + r, $1.y) } }
        func dnpv(_ r: Double) -> Double { ys.reduce(0) { $0 - ($1.y * $1.a) / pow(1 + r, $1.y + 1) } }

        var r = 0.1
        for _ in 0..<50 {
            let f = npv(r), d = dnpv(r)
            if !f.isFinite || !d.isFinite || d == 0 { break }
            let next = r - f / d
            if !next.isFinite || next <= -0.9999 { break }
            if abs(next - r) < 1e-9 { return next }
            r = next
        }
        var lo = -0.9999, hi = 100.0
        var flo = npv(lo)
        let fhi = npv(hi)
        if !flo.isFinite || !fhi.isFinite || flo * fhi > 0 { return nil }
        for _ in 0..<200 {
            let mid = (lo + hi) / 2
            let fm = npv(mid)
            if abs(fm) < 1e-7 || hi - lo < 1e-10 { return mid }
            if fm * flo > 0 { lo = mid; flo = fm } else { hi = mid }
        }
        return (lo + hi) / 2
    }

    /// Varlık kümesinin yıllık getirisi: akışlar + bugünkü değer. İlk işlem 30 günden yeniyse nil.
    public static func investmentXirr(_ txs: [InvestmentTransaction], currentValue: Double,
                                      today: String = DateUtil.today()) -> Double? {
        guard let first = txs.map(\.date).min() else { return nil }
        if days(String(first.prefix(10)), today) < xirrMinDays { return nil }
        var flows = txs.map { (date: String($0.date.prefix(10)), amount: ($0.type == "buy" ? -1.0 : 1.0) * $0.quantity * $0.pricePerUnit) }
        if currentValue > 0 { flows.append((today, currentValue)) }
        return xirr(flows)
    }

    /// Tamamı satılmış varlıklar, en son kapanan önce
    public static func closedPositions(_ txs: [InvestmentTransaction]) -> [ClosedPosition] {
        let sales = realizedSales(txs)
        var out: [ClosedPosition] = []
        for (asset, list) in Dictionary(grouping: txs, by: \.asset) {
            let sorted = list.sorted(by: byTime)
            var qty = 0.0
            for t in sorted { qty = max(0, qty + (t.type == "buy" ? t.quantity : -t.quantity)) }
            if qty >= qtyEps { continue }
            let buys = sorted.filter { $0.type == "buy" }
            let sells = sorted.filter { $0.type == "sell" }
            guard let firstBuy = buys.first, let lastSell = sells.last else { continue }
            let assetSales = sales.filter { $0.asset == asset }
            let realized = Money.sum(assetSales) { $0.gain }
            let soldCost = Money.sum(assetSales) { $0.cost }
            out.append(ClosedPosition(
                asset: asset, firstBuy: firstBuy.date, lastSell: lastSell.date,
                daysHeld: max(0, days(String(firstBuy.date.prefix(10)), String(lastSell.date.prefix(10)))),
                bought: Money.sum(buys) { $0.quantity * $0.pricePerUnit },
                sold: Money.sum(sells) { $0.quantity * $0.pricePerUnit },
                soldCost: soldCost, realized: realized,
                realizedPct: soldCost > 0 ? realized / soldCost * 100 : nil,
                xirr: investmentXirr(sorted, currentValue: 0, today: String(lastSell.date.prefix(10))),
                lastSellPrice: lastSell.pricePerUnit, txCount: sorted.count))
        }
        return out.sorted { $0.lastSell > $1.lastSell }
    }
}
