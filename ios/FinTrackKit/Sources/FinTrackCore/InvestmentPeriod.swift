import Foundation

/* ── Yatırımlarda dönem getirisi — web board/period.ts + lib/utils/period-pnl.ts
   + board/usePeriodStats.ts ─────────────────────────────────────────────────
     dönem K/Z  = dönem sonu değer − dönem başı değer − dönem içi alımlar + satışlar
     dönem K/Z% = Modified Dietz: dönem ortasında yatırılan para yarım dönem sermaye
   Dönem başı değer dönem BAŞLAMADAN önceki son kapanışla; dönem sonu, dönem
   bugüne uzanıyorsa canlı fiyatla, geçmişte bittiyse `to` gününe kadarki son
   kapanışla. Maliyet ortalama maliyet yöntemiyle (Portfolio.holdings ile aynı).
─────────────────────────────────────────────────────────────────────────── */

public struct CashFlow: Hashable, Sendable {
    public var date: String
    public var amount: Double
}

public struct AssetPeriodStats: Hashable, Sendable {
    public var asset: String
    public var qtyStart: Double
    public var qtyEnd: Double
    public var valueStart: Double
    public var valueEnd: Double
    public var priceEnd: Double
    public var costEnd: Double
    public var buys: Double
    public var sells: Double
    public var flows: [CashFlow]
    public var pnl: Double
    public var pnlPct: Double?
}

public struct PeriodTotals: Hashable, Sendable {
    public var value: Double
    public var cost: Double
    public var pnl: Double
    public var pnlPct: Double?
    public var stats: [String: AssetPeriodStats]
    /// Dönemle ilgili olup fiyatı bulunamayan varlık sayısı (toplamlara katılmaz)
    public var missing: Int
}

public enum InvestmentPeriod {
    static func days(_ a: String, _ b: String) -> Int {
        guard let x = DateUtil.parseDay(a), let y = DateUtil.parseDay(b) else { return 0 }
        return DateUtil.calendar.dateComponents([.day], from: x, to: y).day ?? 0
    }

    public static func dayBefore(_ iso: String) -> String { TRHolidays.addDaysIso(iso, -1) }

    /// web periodPnl
    public static func periodPnl(startDate: String, startValue: Double, endDate: String, endValue: Double,
                                 flows: [CashFlow]) -> (pnl: Double, pct: Double?) {
        let span = max(0, days(startDate, endDate))
        var net = 0.0, weighted = 0.0
        for f in flows where f.date > startDate && f.date <= endDate {
            net += f.amount
            let w = span > 0 ? Double(days(f.date, endDate)) / Double(span) : 0
            weighted += w * f.amount
        }
        let pnl = endValue - startValue - net
        let base = startValue + weighted
        return (pnl, base > 1e-6 ? pnl / base * 100 : nil)
    }

    /// web assetPeriodStats. Fiyat gerekip de bilinmiyorsa nil.
    public static func assetStats(_ asset: String, _ transactions: [InvestmentTransaction], from: String, to: String,
                                  start: Double?, end: Double?, endDate: String) -> AssetPeriodStats? {
        let txs = transactions.filter { $0.isLive && $0.asset == asset && String($0.date.prefix(10)) <= to }
            .sorted { ($0.date, $0.createdAt) < ($1.date, $1.createdAt) }
        guard !txs.isEmpty else { return nil }
        var qty = 0.0, cost = 0.0, qtyStart = 0.0, buys = 0.0, sells = 0.0
        for t in txs {
            if t.type == "buy" {
                cost += t.quantity * t.pricePerUnit
                qty += t.quantity
            } else {
                let avg = qty > 0 ? cost / qty : 0
                qty = max(0, qty - t.quantity)
                cost = qty * avg
            }
            if String(t.date.prefix(10)) < from { qtyStart = qty }
            else if t.type == "buy" { buys += t.quantity * t.pricePerUnit }
            else { sells += t.quantity * t.pricePerUnit }
        }
        func held(_ q: Double) -> Bool { q > 1e-9 }
        if !held(qtyStart) && !held(qty) && buys == 0 && sells == 0 { return nil }
        if held(qtyStart) && start == nil { return nil }
        if held(qty) && end == nil { return nil }
        let valueStart = held(qtyStart) ? qtyStart * start! : 0
        let valueEnd = held(qty) ? qty * end! : 0
        let flows = txs.filter { String($0.date.prefix(10)) >= from }.map {
            CashFlow(date: String($0.date.prefix(10)), amount: ($0.type == "buy" ? 1 : -1) * $0.quantity * $0.pricePerUnit)
        }
        let r = periodPnl(startDate: dayBefore(from), startValue: valueStart, endDate: endDate, endValue: valueEnd, flows: flows)
        return AssetPeriodStats(asset: asset, qtyStart: qtyStart, qtyEnd: held(qty) ? qty : 0, valueStart: valueStart,
                                valueEnd: valueEnd, priceEnd: end ?? 0, costEnd: held(qty) ? cost : 0, buys: buys,
                                sells: sells, flows: flows, pnl: r.pnl, pnlPct: r.pct)
    }

    /// Seri isteği dönem başından biraz önce başlar: tatil/hafta sonu kapanışı (web LEAD_DAYS)
    public static let leadDays = 10

    /// Dönem toplamları (web usePeriodStats). `histories`: PriceHistoryService serileri
    /// (`from − leadDays`'ten). `liveDaily`: Günlük + bugün → dönem başı canlı önceki kapanış.
    public static func totals(_ transactions: [InvestmentTransaction], from: String, to: String, today: String,
                              prices: PriceBook, histories: [String: [PricePoint]], liveDaily: Bool) -> PeriodTotals {
        let endsInPast = to < today
        let endDate = endsInPast ? to : today
        var assets: [String] = []
        var seen = Set<String>()
        for t in transactions where t.isLive && String(t.date.prefix(10)) <= to {
            if seen.insert(t.asset).inserted { assets.append(t.asset) }
        }
        let gramLive = prices.goldGramTry
        var stats: [String: AssetPeriodStats] = [:]
        var missing = 0
        for asset in assets {
            let liveRaw = prices.price(asset)
            let live: Double? = liveRaw > 0 ? liveRaw : nil
            let mult = Asset.goldGrams[asset] ?? 1
            // Ziynet işçilik payı: bugünkü kotasyon ÷ (gram × gram karşılığı)
            let premium = Asset.goldGrams[asset] != nil && live != nil && gramLive > 0 ? live! / (gramLive * mult) : 1
            let points = histories[PriceHistory.seriesKey(asset)] ?? []
            func hist(_ d: String) -> Double? {
                guard let p = points.last(where: { $0.date <= d }) else { return nil }
                return p.price * mult * premium
            }
            func firstWithin() -> Double? {
                points.first { $0.date >= from && $0.date <= to }.map { $0.price * mult * premium }
            }
            let start: Double? = liveDaily && !endsInPast ? prices.prevPrice(asset) : (hist(dayBefore(from)) ?? firstWithin())
            let end: Double? = endsInPast ? hist(to) : live
            if let s = assetStats(asset, transactions, from: from, to: to, start: start, end: end, endDate: endDate) {
                stats[asset] = s
            } else if assetStats(asset, transactions, from: from, to: to, start: 1, end: 1, endDate: endDate) != nil {
                missing += 1
            }
        }
        var value = 0.0, cost = 0.0, startValue = 0.0
        var flows: [CashFlow] = []
        for s in stats.values {
            value += s.valueEnd; cost += s.costEnd; startValue += s.valueStart
            flows += s.flows
        }
        let r = periodPnl(startDate: dayBefore(from), startValue: startValue, endDate: endDate, endValue: value, flows: flows)
        return PeriodTotals(value: value, cost: cost, pnl: r.pnl, pnlPct: r.pct, stats: stats, missing: missing)
    }
}
