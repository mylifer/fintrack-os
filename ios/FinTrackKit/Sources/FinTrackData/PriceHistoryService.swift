import Foundation
import FinTrackCore

/// Net varlık grafiği için geçmiş fiyat serileri — web /api/prices/history ile
/// aynı kaynaklar (web rotası oturum çerezi istediği için iOS doğrudan gider):
///   • USD/EUR/GBP/GOLD: fawazahmed0 currency-api, gün gün (yalnız grafik günleri)
///   • TEFAS: fonFiyatBilgiGetir, dönem web snapPeriod ile
///   • BIST/kripto: Yahoo chart günlük kapanış (kripto × o günün USD/TRY'si)
/// Kesinleşmiş günlerin kurları değişmez → diskte saklanır.
public enum PriceHistoryService {
    private static let cacheKey = "fintrack.fxHistory.v1"

    public static func fetch(assets: Set<String>, dates: [String], today: String = DateUtil.today()) async -> [String: [PricePoint]] {
        guard let from = dates.first, !assets.isEmpty else { return [:] }
        let keys = Set(assets.map(PriceHistory.seriesKey))
        var out: [String: [PricePoint]] = [:]

        // Kurlar ve altın: grafik günleri
        let fxKeys = keys.filter { ["USD", "EUR", "GBP", "GOLD"].contains($0) }
        if !fxKeys.isEmpty {
            let rates = await usdByDate(dates, today: today)
            for k in fxKeys {
                let pts = dates.compactMap { d in rates[d].flatMap { price(k, $0) }.map { PricePoint(date: d, price: $0) } }
                if !pts.isEmpty { out[k] = pts }
            }
        }

        // Fonlar ve piyasa
        let daysBack = max(0, Int(((DateUtil.parseDay(today) ?? Date()).timeIntervalSince(DateUtil.parseDay(from) ?? Date()) / 86_400).rounded(.up)))
        let period = snapPeriod(daysBack)
        let p1 = Int((DateUtil.parseDay(from) ?? Date()).timeIntervalSince1970)
        let query = "period1=\(p1)&period2=\(Int(Date().timeIntervalSince1970))"
        let needFx = assets.contains { Asset.kind($0) == .crypto }
        let usdTry = needFx ? await PricesService.yahooChart("TRY=X", query: query)?.points : nil

        // Önbelleğe alınan seriler: fon ve piyasa (kur/altın gün gün ayrı
        // önbellekte, usdByDate)
        let marketKeys = keys.filter { $0.hasPrefix("TEFAS:") || $0.hasPrefix("MARKET:") }

        await withTaskGroup(of: (String, [PricePoint]?).self) { group in
            for k in keys where k.hasPrefix("TEFAS:") {
                let code = String(k.dropFirst(6))
                group.addTask { (k, await PricesService.tefasSeries(code, period: period)?.points.filter { $0.date >= from }) }
            }
            for a in assets where [.stock, .crypto].contains(Asset.kind(a)) {
                let k = PriceHistory.seriesKey(a)
                let crypto = Asset.kind(a) == .crypto
                let sym = crypto ? "\(Asset.code(a))-USD" : "\(Asset.code(a)).IS"
                group.addTask {
                    guard let pts = await PricesService.yahooChart(sym, query: query)?.points, !pts.isEmpty else { return (k, nil) }
                    guard crypto else { return (k, pts) }
                    guard let fx = usdTry, !fx.isEmpty else { return (k, nil) }
                    return (k, pts.map { PricePoint(date: $0.date, price: $0.price * PriceHistory.value(fx, on: $0.date)) })
                }
            }
            for await (k, pts) in group { if let pts, !pts.isEmpty { out[k] = pts } }
        }

        // Taze seri geldiyse diske yazılır; gelmediyse (kaynak kapalı, boş
        // yanıt) daha önce saklanan seri kullanılır — grafik boşalmasın
        // (web #243). Disk işi görev grubunun DIŞINDA yapılır.
        for k in marketKeys {
            if let pts = out[k] {
                PriceSeriesCache.merge(k, pts)
            } else {
                let saved = PriceSeriesCache.fallback(k, from: from)
                if !saved.isEmpty { out[k] = saved }
            }
        }
        return out
    }

    /// web computePrice
    static func price(_ key: String, _ usd: [String: Double]) -> Double? {
        guard let t = usd["try"], t > 0 else { return nil }
        switch key {
        case "USD": return t
        case "EUR": return usd["eur"].flatMap { $0 > 0 ? t / $0 : nil }
        case "GBP": return usd["gbp"].flatMap { $0 > 0 ? t / $0 : nil }
        case "GOLD": return usd["xau"].flatMap { $0 > 0 ? t / ($0 * 31.1035) : nil }
        default: return nil
        }
    }

    /// web snapPeriod: gereken ay sayısını kapsayan en kısa TEFAS dönemi
    static func snapPeriod(_ daysBack: Int) -> Int {
        let need = Int((Double(daysBack) / 30).rounded(.up)) + 1
        return [1, 3, 6, 12, 36, 60].first { $0 >= need } ?? 60
    }

    /// Günlerin USD bazlı kurları. Dünden eski günler kalıcı önbellekte.
    static func usdByDate(_ dates: [String], today: String) async -> [String: [String: Double]] {
        let cutoff = TRHolidays.addDaysIso(today, -1)
        var cache: [String: [String: Double]] = [:]
        if let d = UserDefaults.standard.data(forKey: cacheKey),
           let c = try? JSONDecoder().decode([String: [String: Double]].self, from: d) { cache = c }
        var out: [String: [String: Double]] = [:]
        var missing: [String] = []
        for d in dates { if d < cutoff, let hit = cache[d] { out[d] = hit } else { missing.append(d) } }

        await withTaskGroup(of: (String, [String: Double]?).self) { group in
            for d in missing {
                group.addTask {
                    // 'latest' yalnız kesinleşmemiş günler için (eski güne bugünün kuru yazılmasın)
                    let r = await PricesService.usdRates(d)
                    if r == nil && d >= cutoff { return (d, await PricesService.usdRates("latest")) }
                    return (d, r)
                }
            }
            for await (d, r) in group {
                guard let r else { continue }
                let slim = r.filter { ["try", "eur", "gbp", "xau"].contains($0.key) }
                out[d] = slim
                if d < cutoff { cache[d] = slim }
            }
        }
        if let d = try? JSONEncoder().encode(cache) { UserDefaults.standard.set(d, forKey: cacheKey) }
        return out
    }
}
