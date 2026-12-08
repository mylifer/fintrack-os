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
                LogoImage(image: image, size: size)
                    .transition(.opacity)
            } else {
                fallback()
            }
        }
        .frame(width: size, height: size)
        .animation(.easeOut(duration: 0.2), value: image != nil)
        .task(id: online ? domain : nil) {
            guard online, let domain else { image = nil; return }
            if let c = LogoCache.shared.cached(domain) { image = c; return }
            image = await LogoCache.shared.load(domain)
        }
    }
}

/// Görseli kutuya yerleştirir: küçükse beyaz zeminde ortada, büyükse doldurur.
struct LogoImage: View {
    let image: UIImage
    let size: CGFloat
    var body: some View {
        let px = image.size.width * image.scale
        let small = px < size * 2
        ZStack {
            Color.white
            Image(uiImage: image)
                .resizable()
                .interpolation(.high)
                .aspectRatio(contentMode: small ? .fit : .fill)
                .frame(width: small ? min(size * 0.6, px) : size, height: small ? min(size * 0.6, px) : size)
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous).strokeBorder(Color.black.opacity(0.06)))
        .accessibilityHidden(true)
    }
}

/// Baş harf rozeti (logo yokken)
struct MonogramTile: View {
    let name: String
    let color: Color
    var size: CGFloat = 36
    var filled = false
    var body: some View {
        let letter = String(name.trimmingCharacters(in: .whitespaces).first ?? "?").uppercased(with: Locale(identifier: "tr_TR"))
        Text(letter)
            .font(.system(size: size * 0.42, weight: .semibold))
            .foregroundStyle(filled ? .white : color)
            .frame(width: size, height: size)
            .background(filled ? color : color.opacity(0.14),
                        in: RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// Hesap ikonu (web AccountAvatar / resolveAccountIcon): kendi görseli →
/// uygulamayla gelen banka logosu → banka favicon'u → hesap renginde baş harf.
struct AccountAvatar: View {
    let account: Account
    var size: CGFloat = 36

    var body: some View {
        let bank = Logos.bank(account.name)
        let color = Color(hex: account.color)
        if let own = ownImage {
            LogoImage(image: own, size: size)
        } else if Logos.isImageSource(account.icon), let s = account.icon, s.hasPrefix("http"),
                  let host = URL(string: s)?.host {
            LogoTile(domain: host, size: size) { fallback(color) }
        } else if let asset = bank?.asset {
            Image(asset)
                .resizable()
                .interpolation(.high)
                .scaledToFill()
                .frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous).strokeBorder(Color.black.opacity(0.06)))
                .accessibilityHidden(true)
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

    /// data:image/…;base64,… — kullanıcının yüklediği görsel
    private var ownImage: UIImage? {
        guard let s = account.icon, s.hasPrefix("data:image/"), let comma = s.firstIndex(of: ",") else { return nil }
        guard let d = Data(base64Encoded: String(s[s.index(after: comma)...]), options: .ignoreUnknownCharacters) else { return nil }
        return UIImage(data: d)
    }
}
