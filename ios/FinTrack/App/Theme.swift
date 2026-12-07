import SwiftUI
import FinTrackCore

/// Orbit görünümü uygulama simgesinden (Mercek, ios/Design): grafik mavisi aksan
/// (#3B6CF6), üstte açık mavi, aşağı doğru nötre inen zemin. Gelir yeşil, gider
/// kırmızı, planlı/gelecek sky.
enum Theme {
    /// Dolgu/ikon/ray için simgedeki grafik mavisi; üstündeki yazı beyaz.
    static let accent = Color(hex: "#3B6CF6")
    /// Metin ve düğme tonu (tint): açık zeminde koyu mavi, koyu zeminde açık mavi.
    static let tint = Color("AccentColor")
    static let onAccent = Color.white
    /// Zeminin üst tonu (simgedeki açık mavi); koyu modda gece mavisi.
    static let backdropTop = Color(UIColor { t in
        t.userInterfaceStyle == .dark ? UIColor(red: 0.07, green: 0.10, blue: 0.22, alpha: 1)
                                      : UIColor(red: 0.88, green: 0.92, blue: 0.99, alpha: 1)
    })
    /// Ekran zemini: üstte açık mavi, ortadan sonra sistemin gruplu zemini (alt ekranlarla uyumlu).
    static var backdrop: LinearGradient {
        LinearGradient(colors: [backdropTop, Color(.systemGroupedBackground)], startPoint: .top, endPoint: .center)
    }
    static let income = Color(red: 0.13, green: 0.66, blue: 0.36)
    static let expense = Color(red: 0.86, green: 0.24, blue: 0.24)
    static let planned = Color(hex: "#0EA5E9")
    static let warning = Color(hex: "#F59E0B")
}

extension Color {
    init(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
        let v = UInt64(s, radix: 16) ?? 0x6B7280
        self.init(red: Double((v >> 16) & 0xFF) / 255,
                  green: Double((v >> 8) & 0xFF) / 255,
                  blue: Double(v & 0xFF) / 255)
    }
}

/// Web kategori ikonları Tabler adlarıdır ('shopping-cart'); eski satırlarda emoji
/// olabilir. SF Symbols karşılığı yoksa etiket ikonu.
enum Icons {
    private static let tabler: [String: String] = [
        "tools-kitchen-2": "fork.knife", "shopping-cart": "cart", "coffee": "cup.and.saucer",
        "car": "car", "home": "house", "shopping-bag": "bag", "receipt": "doc.text",
        "refresh": "arrow.triangle.2.circlepath", "movie": "film", "building-hospital": "cross.case",
        "shield": "shield", "trending-up": "chart.line.uptrend.xyaxis", "scale": "scalemass",
        "building-bank": "building.columns", "tool": "wrench.and.screwdriver", "smoking": "smoke",
        "sparkles": "sparkles", "package": "shippingbox", "bolt": "bolt", "droplet": "drop",
        "road": "road.lanes", "parking": "parkingsign", "sofa": "sofa", "hammer": "hammer",
        "key": "key", "device-tv": "tv", "spray": "bubbles.and.sparkles", "device-laptop": "laptopcomputer",
        "hanger": "tshirt", "plane": "airplane", "pencil": "pencil", "beer": "mug",
        "device-desktop": "desktopcomputer", "building": "building.2", "flame": "flame",
        "wifi": "wifi", "phone-call": "phone", "briefcase": "briefcase", "arrow-up-right": "arrow.up.right",
        "gift": "gift", "gas-station": "fuelpump", "heart": "heart", "book": "book", "school": "graduationcap",
        "paw": "pawprint", "baby-carriage": "stroller", "cash": "banknote", "credit-card": "creditcard",
        "wallet": "wallet.bifold", "pig-money": "banknote", "music": "music.note", "gamepad": "gamecontroller",
        "barbell": "dumbbell", "pill": "pills", "dental": "mouth", "stethoscope": "stethoscope",
        "bus": "bus", "train": "tram", "bike": "bicycle", "world": "globe", "users": "person.2",
        "user": "person", "tag": "tag", "star": "star", "cake": "birthday.cake", "pizza": "fork.knife",
    ]

    /// Kategori formundaki simge seçicisi (web Tabler adları)
    static let tablerNames: [String] = tabler.keys.sorted()

    /// (SF Symbol, emoji) — ikisinden biri dolu.
    static func category(_ name: String?) -> (symbol: String?, emoji: String?) {
        guard let name, !name.isEmpty else { return ("tag", nil) }
        if let s = tabler[name] { return (s, nil) }
        if name.unicodeScalars.contains(where: { $0.properties.isEmojiPresentation || $0.value > 0x2000 }) {
            return (nil, name)
        }
        return ("tag", nil)
    }

    static func account(_ type: AccountType) -> String {
        switch type {
        case .cash: "banknote"
        case .checking: "building.columns"
        case .savings: "banknote.fill"
        case .credit_card: "creditcard"
        case .investment: "chart.line.uptrend.xyaxis"
        case .loan: "percent"
        }
    }
}

/// Renkli daire içinde kategori/hesap ikonu.
struct IconBadge: View {
    var symbol: String?
    var emoji: String?
    var color: Color
    var size: CGFloat = 36

    var body: some View {
        ZStack {
            Circle().fill(color.opacity(0.16))
            if let emoji {
                Text(emoji).font(.system(size: size * 0.5))
            } else {
                Image(systemName: symbol ?? "tag")
                    .font(.system(size: size * 0.42, weight: .semibold))
                    .foregroundStyle(color)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Uygulama simgesi (Mercek) — giriş, kilit, açılış ekranlarında marka işareti.
struct BrandMark: View {
    var size: CGFloat = 64

    var body: some View {
        Image("BrandMark")
            .resizable()
            .interpolation(.high)
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.2237, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: size * 0.2237, style: .continuous)
                .strokeBorder(.white.opacity(0.6), lineWidth: max(1, size / 90)))
            .shadow(color: Color(hex: "#1E2A6B").opacity(0.18), radius: size * 0.14, y: size * 0.07)
            .accessibilityHidden(true)
    }
}

/// Açılış ekranının (Info.plist UILaunchScreen) aynısı: veriler yüklenirken geçiş dikişsiz olsun.
struct SplashView: View {
    var body: some View {
        ZStack {
            Color("LaunchBackground").ignoresSafeArea()
            Image("LaunchMark")
        }
    }
}

extension View {
    /// Ana ekran zemini (simgeyle uyumlu açık mavi geçiş); listelerin kendi zemini gizlenir.
    func orbitBackdrop() -> some View {
        scrollContentBackground(.hidden)
            .background(Theme.backdrop.ignoresSafeArea())
    }

    /// Kenarlıklı, 16 pt köşeli yüzey (telefon ana sayfası, bütçe ve ödeme ekranları; web
    /// `rounded-2xl border bg-card`). İç boşluk çağıranda.
    func panel(radius: CGFloat = 16) -> some View {
        background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous)
                .strokeBorder(Color(.separator).opacity(0.6), lineWidth: 0.5))
    }

    /// Katmanlı kart yüzeyi (web --card).
    func card() -> some View {
        padding(16)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// Dokunsal geri bildirim (kaydet / sil / hata).
@MainActor
enum Haptics {
    static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    static func warning() { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
    static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
}

/// Yan yana öğeler; erişilebilirlik yazı boyutlarında alt alta (tutarlar
/// bölünemediği için yan yana satır ekrandan taşmasın).
struct AdaptiveStack<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    var spacing: CGFloat = 20
    @ViewBuilder var content: () -> Content

    var body: some View {
        if size.isAccessibilitySize {
            VStack(alignment: .leading, spacing: spacing / 2, content: content)
        } else {
            HStack(alignment: .top, spacing: spacing, content: content)
        }
    }
}

/// Satır: solda başlık bloğu, sağda tutar; erişilebilirlik boyutlarında tutar alta iner.
struct AmountRow<Leading: View, Title: View, Trailing: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    var spacing: CGFloat = 12
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var title: () -> Title
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        if size.isAccessibilitySize {
            HStack(alignment: .top, spacing: spacing) {
                leading()
                VStack(alignment: .leading, spacing: 4) {
                    title()
                    trailing()
                }
            }
        } else {
            HStack(spacing: spacing) {
                leading()
                title()
                Spacer(minLength: 8)
                trailing()
            }
        }
    }
}

/// Web uygulamasının adresleri (hesap oluşturma, şifre sıfırlama ve web'e özel işler).
enum WebLinks {
    static let base = URL(string: "https://fintrack-os-ten.vercel.app")!
    static let forgotPassword = base.appendingPathComponent("forgot-password")
    static let register = base.appendingPathComponent("register")
    static let cardCalendar = base.appendingPathComponent("kart-takvimi")
    static let payments = base.appendingPathComponent("payments")
}
