import Foundation

/* ── Logolar — web src/components/accounts/AccountAvatar.tsx (getBankBrand),
   src/lib/people/brands.ts (getBrandDomain), PersonAvatar.recipientIconDomain ──
   Yalnız SABİT, bilinen alan adları üretilir; kullanıcının yazdığı serbest metin
   hiçbir dış servise gönderilmez (web güvenlik notu F2 ile aynı). Favicon isteği
   alan adını Google'a gönderdiği için uygulamada "Çevrimiçi logolar" ayarına bağlı.
─────────────────────────────────────────────────────────────────────────── */

public struct BankBrand: Hashable, Sendable {
    public let domain: String
    public let colorHex: String
    /// Uygulamayla gelen logo (Assets: "bank-<ad>"), yoksa nil
    public let asset: String?
}

public enum Logos {
    private static func rx(_ p: String) -> NSRegularExpression {
        // swiftlint:disable:next force_try
        try! NSRegularExpression(pattern: p, options: [.caseInsensitive])
    }
    /// Kısa marka adları kelime sınırıyla (Türkçe harfler dahil)
    private static func word(_ p: String) -> NSRegularExpression {
        rx("(?:^|[^\\p{L}\\p{N}])(?:\(p))(?=[^\\p{L}\\p{N}]|$)")
    }
    private static func test(_ r: NSRegularExpression, _ s: String) -> Bool {
        r.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    nonisolated(unsafe) private static let banks: [(NSRegularExpression, BankBrand)] = [
        (rx("garanti|bbva"), .init(domain: "garantibbva.com.tr", colorHex: "#00A19B", asset: "bank-garanti")),
        (rx("iş bank|işbank|isbank"), .init(domain: "isbank.com.tr", colorHex: "#0D4E96", asset: nil)),
        (rx("yapı kredi|yapikredi|\\bykb\\b"), .init(domain: "yapikredi.com.tr", colorHex: "#0B3C7E", asset: "bank-yapikredi")),
        (rx("ziraat"), .init(domain: "ziraatbank.com.tr", colorHex: "#C8102E", asset: nil)),
        (rx("vakıf|vakif"), .init(domain: "vakifbank.com.tr", colorHex: "#E8A200", asset: nil)),
        (rx("halkbank|halk bank"), .init(domain: "halkbank.com.tr", colorHex: "#005BAA", asset: nil)),
        (rx("akbank"), .init(domain: "akbank.com", colorHex: "#E2001A", asset: "bank-akbank")),
        (rx("finansbank|qnb"), .init(domain: "finansbank.com.tr", colorHex: "#7F2653", asset: "bank-qnb")),
        (rx("enpara"), .init(domain: "enpara.com", colorHex: "#8E2B8C", asset: nil)),
        (rx("\\bteb\\b|türk ekonomi"), .init(domain: "teb.com.tr", colorHex: "#00874A", asset: nil)),
        (rx("denizbank"), .init(domain: "denizbank.com", colorHex: "#005EB8", asset: nil)),
        (rx("\\bing\\b"), .init(domain: "ingbank.com.tr", colorHex: "#FF6200", asset: nil)),
        (rx("\\bhsbc\\b"), .init(domain: "hsbc.com.tr", colorHex: "#DB0011", asset: nil)),
        (rx("fibabanka|fiba bank"), .init(domain: "fibabanka.com", colorHex: "#005A9C", asset: nil)),
        (rx("kuveyt türk|kuveyt turk|kuveytturk"), .init(domain: "kuveytturk.com.tr", colorHex: "#0B7C3F", asset: "bank-kuveytturk")),
        (rx("albaraka"), .init(domain: "albaraka.com.tr", colorHex: "#00573F", asset: nil)),
        (rx("türkiye finans|turkiye finans"), .init(domain: "turkiyefinans.com.tr", colorHex: "#0C8A4A", asset: nil)),
        (rx("şekerbank|sekerbank"), .init(domain: "sekerbank.com.tr", colorHex: "#009640", asset: nil)),
        (rx("odeabank|\\bodea bank"), .init(domain: "odeabank.com", colorHex: "#E30613", asset: "bank-odeabank")),
        (rx("burgan"), .init(domain: "burgan.com.tr", colorHex: "#00707F", asset: "bank-burgan")),
        (rx("papara"), .init(domain: "papara.com", colorHex: "#662D91", asset: nil)),
        (rx("nkolay"), .init(domain: "nkolay.com", colorHex: "#F15A29", asset: nil)),
    ]

    /// Banka adından marka; tanınmazsa nil (web getBankBrand)
    public static func bank(_ name: String) -> BankBrand? {
        banks.first { test($0.0, name) }?.1
    }

    nonisolated(unsafe) private static let brands: [(NSRegularExpression, String)] = [
        (rx("migros"), "migros.com.tr"), (rx("\\bbim\\b"), "bim.com.tr"), (rx("a\\s*101"), "a101.com.tr"),
        (word("şok|sok\\s*market"), "sokmarket.com.tr"), (rx("carrefour"), "carrefoursa.com.tr"),
        (rx("amazon"), "amazon.com.tr"), (rx("trendyol"), "trendyol.com"), (rx("hepsiburada"), "hepsiburada.com"),
        (word("n11"), "n11.com"), (rx("sahibinden"), "sahibinden.com"),
        (rx("(?:^|[^\\p{L}\\p{N}\\s])\\s*getir(?=[^\\p{L}\\p{N}]|$)"), "getir.com"),
        (rx("yemeksepeti"), "yemeksepeti.com"), (word("uber\\s*eats|ubereats"), "ubereats.com"), (word("uber"), "uber.com"),
        (rx("netflix"), "netflix.com"), (rx("spotify"), "spotify.com"), (rx("apple"), "apple.com"),
        (rx("google"), "google.com"), (rx("youtube"), "youtube.com"), (rx("ikea"), "ikea.com.tr"),
        (rx("media\\s*markt"), "mediamarkt.com.tr"), (rx("teknosa"), "teknosa.com"),
        (rx("vatan\\s*bilgisayar|vatanbilgisayar"), "vatanbilgisayar.com"), (rx("lc\\s*waikiki|\\blcw\\b"), "lcwaikiki.com"),
        (word("zara"), "zara.com"), (rx("h\\s*&\\s*m|\\bhm\\b"), "hm.com"), (rx("primark"), "primark.com"),
        (word("mango"), "mango.com"), (rx("starbucks"), "starbucks.com.tr"), (rx("mcdonald|mc\\s*donald"), "mcdonalds.com.tr"),
        (rx("burger\\s*king"), "burgerking.com.tr"), (rx("\\bkfc\\b"), "kfc.com.tr"), (rx("domino"), "dominos.com.tr"),
        (rx("little\\s*caesars"), "littlecaesars.com.tr"), (rx("turkcell"), "turkcell.com.tr"),
        (rx("vodafone"), "vodafone.com.tr"), (rx("türk\\s*telekom|turk\\s*telekom"), "turktelekom.com.tr"),
        (rx("decathlon"), "decathlon.com.tr"), (rx("paypal"), "paypal.com"), (rx("steam"), "store.steampowered.com"),
        (rx("playstation|ps\\s*store"), "playstation.com"), (rx("microsoft"), "microsoft.com"), (rx("airbnb"), "airbnb.com"),
        (rx("booking\\.com|booking"), "booking.com"), (rx("enuygun"), "enuygun.com"), (rx("biletix"), "biletix.com"),
        (rx("pegasus"), "flypgs.com"),
        (word("turkish\\s*airlines|t[üu]rk\\s*hava\\s*yollar[ıi]?|thy"), "turkishairlines.com"),
        (rx("anadolu\\s*jet"), "anadolujet.com"), (rx("iett|metro istanbul"), "iett.istanbul"),
        (rx("musto|mosto"), "mustafa.com.tr"), (rx("koton"), "koton.com"), (rx("defacto"), "defacto.com.tr"),
        (rx("english\\s*home"), "theenglishhome.co.uk"), (rx("kigili"), "kigili.com"), (rx("boyner"), "boyner.com.tr"),
        (rx("twitch"), "twitch.tv"), (rx("discord"), "discord.com"), (rx("chatgpt|openai"), "openai.com"),
        (rx("claude|anthropic"), "anthropic.com"), (word("canva"), "canva.com"), (rx("dropbox"), "dropbox.com"),
        (rx("notion"), "notion.so"), (rx("1password"), "1password.com"),
    ]

    /// Açıklama / alıcı adında bilinen marka varsa alan adı (web getBrandDomain)
    public static func brandDomain(_ text: String) -> String? {
        guard !text.isEmpty else { return nil }
        if let hit = cacheLock.withLock({ cache[text] }) { return hit }
        let d = brands.first { test($0.0, text) }?.1
        cacheLock.withLock { if cache.count > 4000 { cache.removeAll() }; cache[text] = .some(d) }
        return d
    }
    // Liste satırları her çizimde sorar; düzenli ifade taraması bir kez yapılsın
    nonisolated(unsafe) private static var cache: [String: String?] = [:]
    private static let cacheLock = NSLock()

    /// Abonelik markası anahtarı → alan adı (web BrandLogo yerine favicon)
    public static let subscriptionDomains: [String: String] = [
        "netflix": "netflix.com", "spotify": "spotify.com", "youtubemusic": "music.youtube.com",
        "youtube": "youtube.com", "apple": "apple.com", "google": "google.com", "notion": "notion.so",
        "github": "github.com", "figma": "figma.com", "dropbox": "dropbox.com", "discord": "discord.com",
        "twitch": "twitch.tv", "steam": "store.steampowered.com", "playstation": "playstation.com",
        "max": "max.com", "mubi": "mubi.com", "audible": "audible.com", "duolingo": "duolingo.com",
        "patreon": "patreon.com", "medium": "medium.com", "primevideo": "primevideo.com",
        "amazon": "amazon.com.tr", "microsoft": "microsoft.com", "adobe": "adobe.com", "openai": "openai.com",
        "canva": "canva.com", "xbox": "xbox.com", "nintendo": "nintendo.com", "linkedin": "linkedin.com",
        "disneyplus": "disneyplus.com", "storytel": "storytel.com", "blutv": "blutv.com", "exxen": "exxen.com",
        "gain": "gain.tv", "tabii": "tabii.com", "tod": "tod.tv", "puhutv": "puhutv.com", "tvplus": "tvplus.com.tr",
        "fizy": "fizy.com",
        "claude": "claude.ai",
        "cursor": "cursor.com",
        "perplexity": "perplexity.ai",
        "1password": "1password.com",
        "crunchyroll": "crunchyroll.com",
        "strava": "strava.com",
        "todoist": "todoist.com",
        "telegram": "telegram.org",
        "nordvpn": "nordvpn.com",
        "grammarly": "grammarly.com",
        "deezer": "deezer.com",
        "supabase": "supabase.com",
        "vercel": "vercel.com",
        "evernote": "evernote.com",
        "udemy": "udemy.com",
        "coursera": "coursera.org",
        "tinder": "tinder.com",
    ]

    /// Kişinin logosu için alan adı: kayıtlı adresin sunucusu, yoksa bilinen marka
    /// (web recipientIconDomain)
    public static func personDomain(name: String, url: String?) -> String? {
        if let url, !url.isEmpty {
            let withScheme = url.contains("://") ? url : "https://\(url)"
            if let host = URL(string: withScheme)?.host?.lowercased() {
                let h = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
                if isDomain(h) { return h }
            }
        }
        return brandDomain(name)
    }

    /// Geçerli alan adı mı (küçük harf, IP/port yok) — web isFaviconDomain
    public static func isDomain(_ d: String) -> Bool {
        let p = "^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$"
        return d.range(of: p, options: .regularExpression) != nil
    }

    /// Google favicon servisi (web /api/favicon'un kaynağı)
    public static func faviconURL(_ domain: String) -> URL? {
        guard isDomain(domain.lowercased()) else { return nil }
        return URL(string: "https://www.google.com/s2/favicons?domain=\(domain.lowercased())&sz=128")
    }

    /// Hesabın kendi görseli: yalnız data: / http(s) (emoji yok sayılır)
    public static func isImageSource(_ v: String?) -> Bool {
        guard let v = v?.trimmingCharacters(in: .whitespaces) else { return false }
        return v.hasPrefix("data:image/") || v.hasPrefix("http://") || v.hasPrefix("https://")
    }
}
