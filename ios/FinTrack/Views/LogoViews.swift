import SwiftUI
import UIKit
import FinTrackCore
import FinTrackData

/// "Çevrimiçi logolar" ayarı: açıkken bilinen marka/banka alan adları için
/// Google favicon servisinden logo indirilir (yalnız sabit alan adları gider).
enum LogoPrefs {
    static let key = "fintrack.onlineLogos"
}

/// Favicon önbelleği: bellek + diskte (Caches). Başarısız alan adları oturum boyunca tekrar denenmez.
@MainActor
final class LogoCache {
    static let shared = LogoCache()
    private var memory: [String: UIImage] = [:]
    private var failed: Set<String> = []
    private var inFlight: [String: Task<UIImage?, Never>] = [:]
    private let dir: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("logos", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()

    func cached(_ domain: String) -> UIImage? {
        if let i = memory[domain] { return i }
        let f = dir.appendingPathComponent(domain + ".png")
        if let d = try? Data(contentsOf: f), let i = UIImage(data: d) {
            memory[domain] = i
            return i
        }
        return nil
    }

    /// Diskteki logoları ve kenar çözümlemelerini arka planda belleğe alır: liste ilk
    /// açıldığında her logo için ana akışta dosya okuma, PNG çözme ve piksel okuma olmasın.
    func preload() async {
        let dir = self.dir
        let loaded = await Task.detached(priority: .utility) { () -> [LogoBox] in
            let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
            return files.prefix(500).compactMap { f in
                guard f.pathExtension == "png", let d = try? Data(contentsOf: f), let i = UIImage(data: d) else { return nil }
                // Çözülmüş bit eşlemi şimdi hazırla (ilk çizimde ana akışta çözülmesin)
                let ready = i.preparingForDisplay() ?? i
                return LogoBox(domain: f.deletingPathExtension().lastPathComponent, image: ready,
                               edge: LogoAnalysis.computeEdge(ready))
            }
        }.value
        for b in loaded where memory[b.domain] == nil {
            memory[b.domain] = b.image
            LogoAnalysis.shared.setEdge(b.edge, key: "fav:" + b.domain)
        }
    }

    func load(_ domain: String) async -> UIImage? {
        if let i = cached(domain) { return i }
        guard !failed.contains(domain), let url = Logos.faviconURL(domain) else { return nil }
        // Aynı logo için listede çok satır aynı anda ister: tek indirme
        if let t = inFlight[domain] { return await t.value }
        let file = dir.appendingPathComponent(domain + ".png")
        let task = Task<UIImage?, Never> {
            var req = URLRequest(url: url)
            req.timeoutInterval = 8
            guard let result = try? await URLSession.shared.data(for: req),
                  (result.1 as? HTTPURLResponse)?.statusCode == 200, result.0.count < 300_000,
                  let img = UIImage(data: result.0) else { return nil }
            try? result.0.write(to: file)
            return img
        }
        inFlight[domain] = task
        let img = await task.value
        inFlight[domain] = nil
        if let img { memory[domain] = img } else { failed.insert(domain) }
        return img
    }
}

/// Arka planda hazırlanan logo (UIImage değişmez; akışlar arası taşınır)
private struct LogoBox: @unchecked Sendable {
    let domain: String
    let image: UIImage
    let edge: LogoEdge?
}

/// Logo kutusu (web LogoTile): yuvarlak köşeli kare. Büyük logo kutuyu doldurur,
/// küçük favicon beyaz zeminde ortalanır (bulanıklaşmasın). Yüklenemezse yedek.
struct LogoTile<Fallback: View>: View {
    let domain: String?
    var size: CGFloat = 36
    @ViewBuilder var fallback: () -> Fallback
    @AppStorage(LogoPrefs.key) private var online = true
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                LogoImage(image: image, size: size, key: domain.map { "fav:" + $0 })
                    .transition(.opacity)
            } else {
                fallback()
            }
        }
        .frame(width: size, height: size)
        .animation(.easeOut(duration: 0.2), value: image != nil)
        .task(id: "\(online)|\(domain ?? "")") {
            // Uygulamayla gelen logo: ağ isteği yok, gizlilik ayarından bağımsız
            if let domain, let name = AssetLogos.localAssets[domain], let local = UIImage(named: name) {
                image = local; return
            }
            guard online, let domain else { image = nil; return }
            if let c = LogoCache.shared.cached(domain) { image = c; return }
            image = await LogoCache.shared.load(domain)
        }
    }
}

/// Logo piksellerinin çözümlemesi (web logoEdge.ts + useAccountPalette):
/// görsel küçük bir tuvale çizilip okunur, sonuç anahtara göre bellekte tutulur.
@MainActor
final class LogoAnalysis {
    static let shared = LogoAnalysis()
    private var edges: [String: LogoEdge?] = [:]
    private var palettes: [String: [String]] = [:]
    private var own: [String: UIImage] = [:]

    /// Kenar türü (en çok 64×64 okunur); okunamazsa nil → beyaz zemin.
    func edge(_ image: UIImage, key: String?) -> LogoEdge? {
        if let key, let v = edges[key] { return v }
        let v = Self.computeEdge(image)
        if let key { edges[key] = .some(v) }
        return v
    }

    func setEdge(_ v: LogoEdge?, key: String) {
        if edges[key] == nil { edges[key] = .some(v) }
    }

    nonisolated static func computeEdge(_ image: UIImage) -> LogoEdge? {
        let px = pixelSize(image)
        let w = min(Int(px.width), 64), h = min(Int(px.height), 64)
        return rgba(image, w: w, h: h).flatMap { LogoColors.analyzeEdge($0, width: w, height: h) }
    }

    /// Logodaki baskın renkler (48×48 okunur); renk yoksa boş.
    func colors(_ image: UIImage, key: String) -> [String] {
        if let v = palettes[key] { return v }
        let v = Self.rgba(image, w: 48, h: 48).map { LogoColors.extractDominant($0) } ?? []
        palettes[key] = v
        return v
    }

    /// data:image/…;base64,… — kullanıcının yüklediği görsel (bir kez çözülür)
    func ownImage(_ icon: String?) -> UIImage? {
        guard let s = icon, s.hasPrefix("data:image/"), let comma = s.firstIndex(of: ",") else { return nil }
        if let i = own[s] { return i }
        guard let d = Data(base64Encoded: String(s[s.index(after: comma)...]), options: .ignoreUnknownCharacters),
              let i = UIImage(data: d) else { return nil }
        own[s] = i
        return i
    }

    nonisolated static func pixelSize(_ image: UIImage) -> CGSize {
        CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
    }

    /// RGBA (ön çarpımsız, tuvaldeki getImageData gibi) w×h piksel
    nonisolated static func rgba(_ image: UIImage, w: Int, h: Int) -> [UInt8]? {
        guard w > 0, h > 0, let cg = image.cgImage else { return nil }
        var buf = [UInt8](repeating: 0, count: w * h * 4)
        let ok = buf.withUnsafeMutableBytes { p -> Bool in
            guard let ctx = CGContext(data: p.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                      bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            ctx.interpolationQuality = .medium
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard ok else { return nil }
        var i = 0
        while i < buf.count {
            let a = Int(buf[i + 3])
            if a > 0 && a < 255 {
                for k in 0..<3 { buf[i + k] = UInt8(min(255, Int(buf[i + k]) * 255 / a)) }
            }
            i += 4
        }
        return buf
    }
}

/// Görseli kutuya yerleştirir (web LogoTile). Zemin logonun kenarına göre:
/// kenarı saydamsa zemin ve çerçeve yok, tek renkse o renk, yoksa beyaz.
/// Küçük görsel büyütülmez (bulanıklaşmasın); kendi şekli olan saydam logo
/// kutuyu doldurur. `transparent`: kullanıcının ya da uygulamanın kendi
/// görseli — zemin ve çerçeve çizilmez, oranı korunarak sığar.
struct LogoImage: View {
    let image: UIImage
    let size: CGFloat
    var key: String? = nil
    var transparent = false
    @Environment(\.roundIcons) private var round

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: round ? size / 2 : size * 0.24, style: .continuous)
        if transparent {
            Image(uiImage: image)
                .resizable()
                .interpolation(.high)
                .aspectRatio(contentMode: .fit)
                .frame(width: size, height: size)
                .clipShape(shape)
                .accessibilityHidden(true)
        } else {
            let px = LogoAnalysis.pixelSize(image).width
            let edge = LogoAnalysis.shared.edge(image, key: key)
            let bare = edge == .transparent
            let small = px < size * 2
            let side = !small || (bare && px * 2 >= size) ? size : min(size * 0.8, px * 1.25)
            ZStack {
                switch edge {
                case .some(.transparent): Color.clear
                case .some(.solid(let c)): Color(red: Double(c.r) / 255, green: Double(c.g) / 255, blue: Double(c.b) / 255)
                case .none: Color.white
                }
                Image(uiImage: image)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: small ? .fit : .fill)
                    .frame(width: side, height: side)
            }
            .frame(width: size, height: size)
            .clipShape(shape)
            .overlay { if !bare { shape.strokeBorder(Color.primary.opacity(0.1)) } }
            .accessibilityHidden(true)
        }
    }
}

/// Hesabın logosu ve logodan çıkan rengi (web resolveAccountIcon + useAccountPalette).
/// Sıra: kendi görseli → ikon adresi (favicon) → uygulamayla gelen banka logosu → banka favicon'u.
@MainActor
enum AccountLogo {
    enum Source: Equatable {
        case own(String), asset(String), domain(String)
        var key: String {
            switch self {
            case .own(let s): "own:\(s.count):\(s.hashValue)"
            case .asset(let a): "asset:" + a
            case .domain(let d): "fav:" + d
            }
        }
    }

    static func source(_ a: Account, online: Bool) -> Source? {
        if let s = a.icon, s.hasPrefix("data:image/") { return .own(s) }
        if Logos.isImageSource(a.icon), let s = a.icon, s.hasPrefix("http"), let host = URL(string: s)?.host {
            return online ? .domain(host) : nil
        }
        let bank = Logos.bank(a.name)
        if let asset = bank?.asset { return .asset(asset) }
        if let d = bank?.domain, online { return .domain(d) }
        return nil
    }

    /// Bellekte/diskte hazır görsel (indirme yapmaz)
    static func cachedImage(_ src: Source) -> UIImage? {
        switch src {
        case .own(let s): LogoAnalysis.shared.ownImage(s)
        case .asset(let a): UIImage(named: a)
        case .domain(let d): LogoCache.shared.cached(d)
        }
    }

    static func image(_ src: Source) async -> UIImage? {
        if let i = cachedImage(src) { return i }
        if case .domain(let d) = src { return await LogoCache.shared.load(d) }
        return nil
    }

    /// Kartın ana rengi: logodaki baskın renkten; logo yoksa ya da renksizse
    /// bankanın bilinen rengi, o da yoksa hesabın rengi (okunur aralığa çekilmiş).
    static func tint(_ a: Account, src: Source?, image: UIImage?) -> String {
        let extracted = (src.flatMap { s in image.map { LogoAnalysis.shared.colors($0, key: s.key) } }) ?? []
        let seeds = extracted.isEmpty ? [Logos.bank(a.name)?.colorHex, a.color].compactMap { $0 } : extracted
        return LogoColors.buildPalette(seeds, count: 1).first ?? a.color
    }
}

/// Baş harf rozeti (logo yokken)
struct MonogramTile: View {
    let name: String
    let color: Color
    var size: CGFloat = 36
    var filled = false
    @Environment(\.roundIcons) private var round
    var body: some View {
        let letter = String(name.trimmingCharacters(in: .whitespaces).first ?? "?").uppercased(with: Locale(identifier: "tr_TR"))
        Text(letter)
            .font(.system(size: size * 0.42, weight: .semibold))
            .foregroundStyle(filled ? .white : color)
            .frame(width: size, height: size)
            .background(filled ? color : color.opacity(0.14),
                        in: RoundedRectangle(cornerRadius: round ? size / 2 : size * 0.28, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// Hesap ikonu (web AccountAvatar / resolveAccountIcon): kendi görseli →
/// uygulamayla gelen banka logosu → banka favicon'u → hesap renginde baş harf.
/// Kendi görseli ve uygulamayla gelen logo zeminsiz ve çerçevesiz çizilir.
struct AccountAvatar: View {
    let account: Account
    var size: CGFloat = 36

    var body: some View {
        let bank = Logos.bank(account.name)
        let color = Color(hex: account.color)
        if let own = LogoAnalysis.shared.ownImage(account.icon) {
            LogoImage(image: own, size: size, transparent: true)
        } else if Logos.isImageSource(account.icon), let s = account.icon, s.hasPrefix("http"),
                  let host = URL(string: s)?.host {
            LogoTile(domain: host, size: size) { fallback(color) }
        } else if let asset = bank?.asset, let img = UIImage(named: asset) {
            LogoImage(image: img, size: size, transparent: true)
        } else if let domain = bank?.domain {
            LogoTile(domain: domain, size: size) { fallback(color) }
        } else {
            fallback(color)
        }
    }

    @ViewBuilder private func fallback(_ color: Color) -> some View {
        if account.type == .cash || account.type == .investment || account.type == .loan {
            IconBadge(symbol: Icons.account(account.type), color: color, size: size)
        } else {
            MonogramTile(name: account.name, color: color, size: size, filled: true)
        }
    }
}
