import Foundation

/// Yatırım varlığı logoları (web src/lib/assetLogos.ts ile aynı liste).
/// Fon, hisse ve kripto için favicon alan adı; altın ve döviz ağ isteği
/// olmadan çizilir. Fonda logo, TEFAS adındaki portföy şirketinden gelir.
public enum AssetLogos {
    /// Türkçe harfleri sadeleştirip küçük harfe çevirir.
    public static func fold(_ s: String) -> String {
        var t = s.replacingOccurrences(of: "İ", with: "i").replacingOccurrences(of: "I", with: "ı").lowercased()
        for (a, b) in [("ı", "i"), ("ş", "s"), ("ğ", "g"), ("ü", "u"), ("ö", "o"), ("ç", "c")] {
            t = t.replacingOccurrences(of: a, with: b)
        }
        return t.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private static func rx(_ p: String) -> NSRegularExpression {
        // swiftlint:disable:next force_try
        try! NSRegularExpression(pattern: p)
    }

    nonisolated(unsafe) static let fundManagers: [(NSRegularExpression, String)] = [
        (rx("\\btacirler\\b"), "tacirler.com.tr"),
        (rx("\\bak portfoy"), "akportfoy.com.tr"),
        (rx("\\bis portfoy"), "isportfoy.com.tr"),
        (rx("\\bgaranti( bbva)? portfoy"), "garantibbvaportfoy.com.tr"),
        (rx("\\byapi kredi portfoy"), "yapikredi.com.tr"),
        (rx("\\bziraat portfoy"), "ziraatportfoy.com.tr"),
        (rx("\\bvakif portfoy"), "vakifbank.com.tr"),
        (rx("\\bhalk portfoy"), "halkbank.com.tr"),
        (rx("\\bqnb\\b"), "qnbportfoy.com"),
        (rx("\\bistanbul portfoy"), "istanbulportfoy.com"),
        (rx("\\bazimut\\b"), "azimutportfoy.com"),
        (rx("\\bmarmara capital"), "marmaracapital.com.tr"),
        (rx("\\bhedef portfoy"), "hedefportfoy.com.tr"),
        (rx("\\bteb portfoy"), "tebportfoy.com.tr"),
        (rx("\\bing portfoy"), "ingbank.com.tr"),
        (rx("\\bkuveyt turk"), "kuveytturk.com.tr"),
        (rx("\\balbaraka\\b"), "albarakaportfoy.com.tr"),
        (rx("\\bata portfoy"), "ataportfoy.com.tr"),
        (rx("\\bgedik\\b"), "gedik.com"),
        (rx("\\boyak portfoy"), "oyakyatirim.com.tr"),
        (rx("\\bneo portfoy"), "neoportfoy.com.tr"),
        (rx("\\bpusula portfoy"), "pusulaportfoy.com.tr"),
        (rx("\\brota portfoy"), "rotaportfoy.com.tr"),
        (rx("\\bunlu portfoy"), "unluco.com"),
        (rx("\\btera portfoy"), "teraportfoy.com"),
        (rx("\\bfiba portfoy"), "fibaportfoy.com.tr"),
        (rx("\\bseker portfoy"), "sekerbank.com.tr"),
        (rx("\\binveo\\b"), "inveoportfoy.com"),
        (rx("\\bstrateji portfoy"), "stratejiportfoy.com.tr"),
        (rx("\\bhsbc\\b"), "hsbc.com.tr"),
        (rx("\\baktif portfoy"), "aktifbank.com.tr"),
        (rx("\\bre-?pie\\b"), "re-pie.com"),
        (rx("\\bphillip\\b"), "phillipcapital.com.tr"),
        (rx("\\bagesa\\b"), "agesa.com.tr"),
        (rx("\\banadolu hayat\\b"), "anadoluhayat.com.tr"),
        (rx("\\ballianz\\b"), "allianz.com.tr"),
    ]

    public static let stockDomains: [String: String] = [
        "THYAO": "turkishairlines.com", "PGSUS": "flypgs.com", "ASELS": "aselsan.com",
        "GARAN": "garantibbva.com.tr", "AKBNK": "akbank.com", "ISCTR": "isbank.com.tr",
        "YKBNK": "yapikredi.com.tr", "HALKB": "halkbank.com.tr", "VAKBN": "vakifbank.com.tr",
        "BIMAS": "bim.com.tr", "MGROS": "migros.com.tr", "TUPRS": "tupras.com.tr",
        "FROTO": "fordotosan.com.tr", "SISE": "sisecam.com.tr", "TCELL": "turkcell.com.tr",
        "TTKOM": "turktelekom.com.tr", "ARCLK": "arcelik.com", "PETKM": "petkim.com.tr",
        "ENKAI": "enka.com", "VESTL": "vestel.com.tr", "AEFES": "anadoluefes.com",
        "CCOLA": "cci.com.tr", "DOAS": "dogusotomotiv.com.tr", "KRDMD": "kardemir.com",
        "ALARK": "alarko.com.tr",
    ]

    public static let cryptoDomains: [String: String] = [
        "BTC": "bitcoin.org", "ETH": "ethereum.org", "USDT": "tether.to", "SOL": "solana.com",
        "BNB": "binance.com", "XRP": "ripple.com", "ADA": "cardano.org", "DOGE": "dogecoin.com",
        "AVAX": "avax.network",
    ]

    /// Favicon'u markanın asıl logosu olmayan alan adları için uygulamayla gelen
    /// görsel (web src/lib/favicon.ts LOCAL_LOGOS). teraportfoy.com'un favicon'u
    /// düz bir "T"; Tera Portföy fonlarının (TP2, THF…) logosu asset katalogunda.
    public static let localAssets: [String: String] = ["teraportfoy.com": "fund-teraportfoy"]

    /// Kodu bilinen fonların portföy şirketi; addan ÖNCE bakılır (web
    /// FUND_CODE_DOMAINS). TP2 ve THF Tera Portföy'ün — eski önbellekteki ya da
    /// TEFAS'taki eski ad ("Tacirler…") yanlış logo getirmesin (kullanıcı, 11 Ara 2026).
    public static let fundCodeDomains: [String: String] = ["TP2": "teraportfoy.com", "THF": "teraportfoy.com"]

    public static let currencyFlags: [String: String] = ["USD": "🇺🇸", "EUR": "🇪🇺", "GBP": "🇬🇧"]

    public static func fundManagerDomain(_ name: String?) -> String? {
        guard let name, !name.isEmpty else { return nil }
        let s = fold(name)
        let r = NSRange(s.startIndex..., in: s)
        return fundManagers.first { $0.0.firstMatch(in: s, range: r) != nil }?.1
    }

    /// 'TEFAS:TP2', 'BIST:THYAO', 'CRYPTO:BTC' → alan adı; `name` yalnız fonda kullanılır.
    public static func domain(_ asset: String, name: String?) -> String? {
        guard let i = asset.firstIndex(of: ":") else { return nil }
        let prefix = String(asset[..<i])
        let code = String(asset[asset.index(after: i)...]).uppercased()
        switch prefix {
        case "TEFAS": return fundCodeDomains[code] ?? fundManagerDomain(name)
        case "BIST": return stockDomains[code]
        case "CRYPTO":
            let base = code.replacingOccurrences(of: "[-/]?(USDT|USD|TRY)$", with: "", options: .regularExpression)
            return cryptoDomains[base.isEmpty ? code : base] ?? cryptoDomains[code]
        default: return nil
        }
    }
}
