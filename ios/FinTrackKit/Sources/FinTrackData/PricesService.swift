import Foundation
import FinTrackCore

/// Piyasa fiyatları — web'in sunucu rotalarıyla AYNI ücretsiz, anahtarsız kaynaklar:
///   • kurlar: fawazahmed0 currency-api (bugün + önceki gün)       — /api/prices
///   • altın: truncgil (Kapalıçarşı ALIŞ; alınamazsa ≤24 sa'lik son kotasyon —
///     bu eski fiyat ortak fiyat kaydına yazılmaz),
///     o da yoksa Yahoo GC=F spot — web lib/turkish-gold.ts + /api/prices
///   • TEFAS fonları: tefas.gov.tr fonFiyatBilgiGetir               — /api/prices/tefas
///   • BIST / kripto: Yahoo Finance chart (kripto USD × USD/TRY)   — /api/prices/market
/// Web rotaları tarayıcı oturum çerezi istediği için iOS kaynaklara doğrudan gider.
public enum PricesService {
    static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 10
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: c)
    }()
    static let ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"

    static func getJSON(_ url: String, headers: [String: String] = [:]) async -> Any? {
        guard let u = URL(string: url) else { return nil }
        var req = URLRequest(url: u)
        req.setValue(ua, forHTTPHeaderField: "User-Agent")
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        guard let (data, resp) = try? await session.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }

    // MARK: Kurlar

    static func isoDate(_ daysAgo: Int) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let d = cal.date(byAdding: .day, value: -daysAgo, to: Date())!
        let c = cal.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }

    static func usdRates(_ tag: String) async -> [String: Double]? {
        let urls = tag == "latest"
            ? ["https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json",
               "https://latest.currency-api.pages.dev/v1/currencies/usd.min.json"]
            : ["https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@\(tag)/v1/currencies/usd.min.json",
               "https://\(tag).currency-api.pages.dev/v1/currencies/usd.min.json"]
        for u in urls {
            if let o = await getJSON(u) as? [String: Any], let usd = o["usd"] as? [String: Double],
               usd["try"] != nil, usd["eur"] != nil, usd["gbp"] != nil {
                return usd
            }
        }
        return nil
    }

    static func firstRates(_ tags: [String]) async -> [String: Double]? {
        for t in tags { if let r = await usdRates(t) { return r } }
        return nil
    }

    // MARK: Altın

    struct TrQuote { var current: Double; var prev: Double }

    /// Kapalıçarşı kotasyonu; alınamazsa en çok 24 saatlik son başarılı kotasyon
    /// (web lib/turkish-gold.ts ile aynı kural — anlık spot fiyata atlamaktansa
    /// birkaç saatlik Kapalıçarşı fiyatı tutarlıdır). `stale`: kotasyon önbellekten
    /// geldi — ortak fiyat kaydına yazılmaz (bkz. sharedBase).
    static func turkishGold() async -> (quotes: [String: TrQuote], stale: Bool) {
        let fresh = await fetchTurkishGold()
        let key = "fintrack.trGold.v1"
        if !fresh.isEmpty {
            let stored = fresh.mapValues { [$0.current, $0.prev] }
            if let d = try? JSONEncoder().encode(TrCache(at: Date(), quotes: stored)) {
                UserDefaults.standard.set(d, forKey: key)
            }
        }
        let cache = fresh.isEmpty
            ? UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(TrCache.self, from: $0) }
            : nil
        return pickTurkishGold(fresh: fresh, cache: cache, now: Date())
    }

    /// Hangi kotasyon kullanılır (web pickTurkishGold; iOS'ta ara sunucu yok,
    /// truncgil'e doğrudan gidilir — alınamadıysa altın zaten spottan türerdi):
    /// - taze kotasyon → kullanılır, `stale` false
    /// - alınamadıysa en çok 24 saatlik önbellek → kullanılır ama `stale` true
    ///   (veri denetimi Yatırımlar #6: eski fiyat ortak kayıt üzerinden o dakika
    ///   web'e de geçiyordu)
    /// - o da yoksa boş: altın spottan türetilir, `stale` false
    static func pickTurkishGold(fresh: [String: TrQuote], cache: TrCache?, now: Date) -> (quotes: [String: TrQuote], stale: Bool) {
        if !fresh.isEmpty { return (fresh, false) }
        guard let c = cache, now.timeIntervalSince(c.at) <= 24 * 3600 else { return ([:], false) }
        let quotes = c.quotes.compactMapValues { $0.count == 2 ? TrQuote(current: $0[0], prev: $0[1]) : nil }
        return (quotes, !quotes.isEmpty)
    }

    struct TrCache: Codable { var at: Date; var quotes: [String: [Double]] }

    static func fetchTurkishGold() async -> [String: TrQuote] {
        guard let o = await getJSON("https://finans.truncgil.com/v4/today.json") as? [String: Any] else { return [:] }
        var out: [String: TrQuote] = [:]
        for key in ["GRA", "CEYREKALTIN", "YARIMALTIN", "TAMALTIN", "YIA"] {
            guard let q = o[key] as? [String: Any], let cur = q["Buying"] as? Double, cur > 0 else { continue }
            let change = q["Change"] as? Double
            let prev = change.map { $0 > -100 ? cur / (1 + $0 / 100) : cur } ?? cur
            out[key] = TrQuote(current: cur, prev: prev)
        }
        return out
    }

    static func goldUsd() async -> (current: Double, prev: Double)? {
        guard let o = await getJSON("https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=1d&range=2d") as? [String: Any],
              let meta = ((o["chart"] as? [String: Any])?["result"] as? [[String: Any]])?.first?["meta"] as? [String: Any],
              let cur = meta["regularMarketPrice"] as? Double, cur > 0 else { return nil }
        let prev = (meta["chartPreviousClose"] as? Double).flatMap { $0 > 0 ? $0 : nil } ?? cur
        return (cur, prev)
    }

    // MARK: Temel fiyatlar (web /api/prices GET birebir)

    /// `goldStale`: altın fiyatları önbellekteki (eski) Kapalıçarşı kotasyonundan.
    static func basePrices() async -> (book: PriceBook, goldStale: Bool)? {
        async let curR = firstRates(["latest", isoDate(0), isoDate(1)])
        async let prevR = firstRates([isoDate(1), isoDate(2), isoDate(3)])
        async let goldR = goldUsd()
        async let trR = turkishGold()
        guard let cur = await curR, let tryR = cur["try"], let eur = cur["eur"], let gbp = cur["gbp"],
              [tryR, eur, gbp].allSatisfy({ $0.isFinite && $0 > 0 }) else { return nil }   // bozuk kur: eskiler kalır
        let prev = await prevR, gold = await goldR, trPick = await trR
        let tr = trPick.quotes

        var b = PriceBook()
        b.usdTry = tryR
        b.eurTry = tryR / eur
        b.gbpTry = tryR / gbp
        if let p = prev, let pt = p["try"], let pe = p["eur"], let pg = p["gbp"],
           [pt, pe, pg].allSatisfy({ $0.isFinite && $0 > 0 }) {
            b.prevUsdTry = pt; b.prevEurTry = pt / pe; b.prevGbpTry = pt / pg
        }
        func gram(_ oz: Double, _ usdTry: Double) -> Double { oz / 31.1035 * usdTry }

        if let g = tr["GRA"] { b.goldGramTry = g.current }
        else if let g = gold { b.goldGramTry = gram(g.current, tryR) }
        else if let xau = cur["xau"], xau > 0 { b.goldGramTry = tryR / (xau * 31.1035) }

        if let g = tr["GRA"] { b.prevGoldGramTry = g.prev }
        else if let g = gold, let pu = b.prevUsdTry { b.prevGoldGramTry = gram(g.prev, pu) }
        else if let p = prev, let xau = p["xau"], xau > 0, let pt = p["try"] { b.prevGoldGramTry = pt / (xau * 31.1035) }

        func fromGram(_ m: Double) -> Double? { b.goldGramTry > 0 ? b.goldGramTry * m : nil }
        func prevFromGram(_ m: Double) -> Double? { b.prevGoldGramTry.map { $0 * m } }
        b.goldQuarterTry = tr["CEYREKALTIN"]?.current ?? fromGram(1.6067)
        b.prevGoldQuarterTry = tr["CEYREKALTIN"]?.prev ?? prevFromGram(1.6067)
        b.goldHalfTry = tr["YARIMALTIN"]?.current ?? fromGram(3.2133)
        b.prevGoldHalfTry = tr["YARIMALTIN"]?.prev ?? prevFromGram(3.2133)
        b.goldFullTry = tr["TAMALTIN"]?.current ?? fromGram(6.4267)
        b.prevGoldFullTry = tr["TAMALTIN"]?.prev ?? prevFromGram(6.4267)
        b.bilezikGramTry = tr["YIA"]?.current ?? fromGram(0.916)
        b.prevBilezikGramTry = tr["YIA"]?.prev ?? prevFromGram(0.916)
        return (b, trPick.stale)
    }

    // MARK: TEFAS

    static func tefasFund(_ code: String) async -> PriceBook.Quote? {
        guard let s = await tefasSeries(code, period: 1), let last = s.points.last else { return nil }
        let pts = s.points
        let prev = pts.count > 1 ? pts[pts.count - 2].price : nil
        return .init(name: s.name, price: last.price, prevPrice: prev, date: last.date)
    }

    /// Fonun günlük fiyat serisi; `period` ay cinsinden (1, 3, 6, 12, 36, 60)
    static func tefasSeries(_ code: String, period: Int) async -> (name: String, points: [PricePoint])? {
        guard let url = URL(string: "https://www.tefas.gov.tr/api/funds/fonFiyatBilgiGetir") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
        req.setValue(ua, forHTTPHeaderField: "User-Agent")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["fonKodu": code, "dil": "TR", "periyod": period])
        guard let (data, resp) = try? await session.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rows = body["resultList"] as? [[String: Any]] else { return nil }
        var byDate: [String: Double] = [:]
        for r in rows {
            if let t = r["tarih"] as? String, t.count == 10, let p = r["fiyat"] as? Double, p > 0 { byDate[t] = p }
        }
        let pts = byDate.sorted { $0.key < $1.key }.map { PricePoint(date: $0.key, price: $0.value) }
        guard !pts.isEmpty else { return nil }
        return (rows.first?["fonUnvan"] as? String ?? code, pts)
    }

    // MARK: Yahoo (hisse / kripto)

    struct Chart { var name: String; var price: Double; var prevPrice: Double?; var date: String; var points: [PricePoint] = []; var prevDate: String? = nil }

    /// `query`: "range=5d" ya da geçmiş seri için "period1=…&period2=…" (web fetchYahooChart)
    static func yahooChart(_ symbol: String, query: String = "range=5d") async -> Chart? {
        let enc = symbol.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? symbol
        guard let o = await getJSON("https://query1.finance.yahoo.com/v8/finance/chart/\(enc)?interval=1d&\(query)") as? [String: Any],
              let r = ((o["chart"] as? [String: Any])?["result"] as? [[String: Any]])?.first,
              let meta = r["meta"] as? [String: Any],
              let price = meta["regularMarketPrice"] as? Double, price > 0 else { return nil }
        let off = meta["gmtoffset"] as? Double ?? 0
        func localDay(_ ts: Double) -> String {
            var cal = Calendar(identifier: .gregorian)
            cal.timeZone = TimeZone(identifier: "UTC")!
            let c = cal.dateComponents([.year, .month, .day], from: Date(timeIntervalSince1970: ts + off))
            return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
        }
        let ts = r["timestamp"] as? [Double] ?? []
        let closes = (((r["indicators"] as? [String: Any])?["quote"] as? [[String: Any]])?.first?["close"] as? [Any]) ?? []
        var byDate: [String: Double] = [:]
        for (i, t) in ts.enumerated() where i < closes.count {
            if let c = closes[i] as? Double, c > 0 { byDate[localDay(t)] = c }
        }
        let date = (meta["regularMarketTime"] as? Double).map(localDay) ?? DateUtil.today()
        if byDate[date] == nil { byDate[date] = price }
        let prevEntry = byDate.filter { $0.key < date }.max { $0.key < $1.key }
        let prev = prevEntry?.value
        let name = ((meta["shortName"] as? String) ?? (meta["longName"] as? String) ?? symbol)
            .trimmingCharacters(in: .whitespaces)
        let points = byDate.sorted { $0.key < $1.key }.map { PricePoint(date: $0.key, price: $0.value) }
        return Chart(name: name, price: price, prevPrice: prev, date: date, points: points, prevDate: prevEntry?.key)
    }

    static func marketQuote(_ asset: String, usdTry: Chart?) async -> PriceBook.Quote? {
        let sym = Asset.code(asset)
        if Asset.kind(asset) == .stock {
            guard let c = await yahooChart("\(sym).IS") else { return nil }
            return .init(name: c.name, price: c.price, prevPrice: c.prevPrice, date: c.date)
        }
        guard let c = await yahooChart("\(sym)-USD"), let fx = usdTry else { return nil }
        // web fetchMarketQuote: önceki kripto kapanışı KENDİ mumunun günündeki kurla
        // (kripto hafta sonu işlem görür, kur görmez)
        let prevFx = c.prevDate.flatMap { d in fx.points.isEmpty ? nil : PriceHistory.value(fx.points, on: d) }
            ?? fx.prevPrice ?? fx.price
        let name = c.name.replacingOccurrences(of: #"\s+USD$"#, with: "", options: [.regularExpression, .caseInsensitive])
        return .init(name: name, price: c.price * fx.price, prevPrice: c.prevPrice.map { $0 * prevFx }, date: c.date)
    }

    /// Yeni fon / hisse / kripto kodunu doğrula (web lookupQuote): kotasyon yoksa nil.
    public static func lookup(asset: String) async -> PriceBook.Quote? {
        switch Asset.kind(asset) {
        case .fund: return await tefasFund(Asset.code(asset))
        case .stock: return await marketQuote(asset, usdTry: nil)
        case .crypto: return await marketQuote(asset, usdTry: await yahooChart("TRY=X"))
        default: return nil
        }
    }

    // MARK: Hepsi

    /// Temel fiyatlar + portföydeki fon/hisse/kripto kotasyonları. Alınamayan
    /// kotasyon önceki değerinden (`previous`) korunur — ağ hatasında portföy sıfırlanmasın.
    /// Temel fiyatlar (kurlar + altın) ortak kayıttan (0036): bu dakikada başka
    /// cihaz çektiyse aynısı; yoksa canlı çekilip yazılır, aynı dakikada önce
    /// yazan cihaz varsa onunki döner. Kayıt yoksa/erişilemezse canlı fiyat.
    static func sharedBase(_ shared: SharedPriceStore?) async -> PriceBook? {
        if let shared, let snap = await shared.read(), snap.isValid { return snap.apply(to: PriceBook()) }
        guard let base = await basePrices() else { return nil }
        var fresh = base.book
        fresh.updatedAt = Date()
        // Eski (önbellekten) altın kotasyonuyla kurulan fiyat ortak kayda YAZILMAZ
        // (veri denetimi Yatırımlar #6, web fetchPrices): öteki cihazlar o dakika
        // eski altın fiyatını kullanırdı. Bu cihaz yine de onu gösterir.
        if !base.goldStale, let shared, let won = await shared.write(PriceSnapshot(fresh)), won.isValid {
            return won.apply(to: fresh)
        }
        return fresh
    }

    /// Yalnız temel fiyatlar (dakikalık yenileme): fon/hisse fiyatları öncekinden kalır.
    public static func fetchBase(previous: PriceBook, shared: SharedPriceStore?) async -> PriceBook? {
        guard var b = await sharedBase(shared) else { return nil }
        b.quotes = previous.quotes
        return b
    }

    public static func fetch(assets: Set<String>, previous: PriceBook?, shared: SharedPriceStore? = nil) async -> PriceBook? {
        await fetchDetailed(assets: assets, previous: previous, shared: shared)?.book
    }

    /// `fresh`: bu çağrıda kaynaktan başarıyla alınan fon/hisse fiyatları (buluta yazılır).
    public static func fetchDetailed(assets: Set<String>, previous: PriceBook?,
                                     shared: SharedPriceStore? = nil) async -> (book: PriceBook, fresh: [String: PriceBook.Quote])? {
        async let baseR = sharedBase(shared)
        let funds = assets.filter { Asset.kind($0) == .fund }.map(Asset.code)
        let markets = assets.filter { [.stock, .crypto].contains(Asset.kind($0)) }
        let needFx = markets.contains { Asset.kind($0) == .crypto }
        let usdTry = needFx ? await yahooChart("TRY=X") : nil

        var quotes = previous?.quotes ?? [:]
        var fresh: [String: PriceBook.Quote] = [:]
        await withTaskGroup(of: (String, PriceBook.Quote?).self) { group in
            for code in funds { group.addTask { (code, await tefasFund(code)) } }
            for a in markets { group.addTask { (a, await marketQuote(a, usdTry: usdTry)) } }
            for await (key, q) in group { if let q { quotes[key] = q; fresh[key] = q } }
        }

        var book: PriceBook
        if let fresh = await baseR {
            book = fresh
        } else if let previous {
            book = previous                 // temel fiyatlar alınamadı: eski değer ve eski zaman damgası
        } else {
            return nil
        }
        book.quotes = quotes
        return (book, fresh)
    }
}
