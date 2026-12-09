import SwiftUI
import QuartzCore
import FinTrackCore

/// Web ile aynı görünüm dili (`src/app/globals.css`, "Zinc New York"): arayüz
/// mürekkep tonunda (açıkta neredeyse-siyah, koyuda neredeyse-beyaz), kırık-beyaz
/// sayfa üstünde beyaz kartlar. Renk yalnız anlam taşır: gelir yeşili, gider
/// kırmızısı, gelecek/planlı mavisi, uyarı turuncusu.
enum Theme {
    private static func dynamic(_ light: String, _ dark: String) -> Color {
        Color(UIColor { t in UIColor(Color(hex: t.userInterfaceStyle == .dark ? dark : light)) })
    }

    /// Birincil aksan (web --primary): dolgu ve vurgulu düğmeler
    static let accent = dynamic("#18181B", "#FAFAFA")
    /// Metin ve düğme tonu (tint) — aksanla aynı mürekkep
    static let tint = accent
    /// Aksan zeminindeki yazı (web --primary-foreground)
    static let onAccent = dynamic("#FFFFFF", "#0A0A0A")
    /// Sayfa zemini (web --background)
    static let background = dynamic("#F7F7F6", "#0A0A0A")
    /// Kart yüzeyi (web --card)
    static let card = dynamic("#FFFFFF", "#151515")
    /// İnce kenarlık (web --border)
    static let border = Color(UIColor { t in
        t.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.14) : UIColor(red: 0.894, green: 0.894, blue: 0.906, alpha: 1)
    })
    /// Soluk yüzey (web --secondary / --muted): rozet, çubuk zemini, seçili olmayan gün
    static let muted = dynamic("#F4F4F5", "#27272A")
    /// Ekran zemini (eski adıyla) — artık düz, web --background
    static var backdrop: Color { background }
    /// Gelir / pozitif (web --cf-income; koyuda "Nane")
    static let income = dynamic("#16A34A", "#6EE7B7")
    /// Gider / negatif / aşım (web --cf-expense)
    static let expense = dynamic("#DC2626", "#FB7185")
    /// Gelecek / planlı (web sky-500)
    static let planned = Color(hex: "#0EA5E9")
    /// Uyarı / onay bekliyor (web amber/orange-500)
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
    @Environment(\.roundIcons) private var round

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: round ? size / 2 : size * 0.28, style: .continuous).fill(color.opacity(0.14))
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
    /// Ekran zemini (web --background); listelerin kendi zemini gizlenir.
    /// Uygulama genelindeki liste görünümü: ana sayfa zemini, belirgin başlıklar, ferah bölüm aralığı
    func homeList() -> some View {
        listStyle(.insetGrouped)
            .listSectionSpacing(20)
            .orbitBackdrop()
    }

    func orbitBackdrop() -> some View {
        scrollContentBackground(.hidden)
            .background(Theme.background.ignoresSafeArea())
            // Liste bölüm başlıkları ana sayfadaki gibi belirgin (kalın, büyük)
            .headerProminence(.increased)
    }

    /// Kenarlıklı, 16 pt köşeli yüzey (telefon ana sayfası, bütçe ve ödeme ekranları; web
    /// `rounded-2xl border bg-card`). İç boşluk çağıranda.
    /// Yeni tasarımda ana sayfa kartıyla aynı: dolgu, çerçevesiz, büyük yuvarlak köşe.
    func panel(radius: CGFloat = 20) -> some View {
        background(Theme.card, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }

    /// Katmanlı kart yüzeyi (web --card).
    func card() -> some View {
        padding(16)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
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


// MARK: Hareket (web AnimatedNumber, chart-reveal, SmoothHeight)

extension View {
    /// Tutar değişince rakamlar yuvarlanarak geçer (web AnimatedNumber)
    func countUp(_ value: Double) -> some View {
        contentTransition(.numericText(value: value))
            .animation(.smooth(duration: 0.6), value: value)
    }

    /// İlk görünüşte hafif yükselerek belirir (web .chart-reveal: 0.5 sn, 10 px)
    func reveal(delay: Double = 0) -> some View { modifier(Reveal(delay: delay)) }

    /// Sayfa her göründüğünde (sekme geçişi, geri dönüş) içerik hafifçe yükselerek belirir
    func pageEntrance() -> some View { modifier(PageEntrance(moves: true)) }
    /// İç sayfa: kendi hareketi yok (iPhone'un sağdan geçişi yeterli), yalnız
    /// tutarların açılışta yuvarlanması için sayfanın açıldığı anı bildirir
    func pageAppear() -> some View { modifier(PageEntrance(moves: false)) }
}

/// Son sayfa açılışının anı: tutarlar yalnız açılıştan hemen sonra yuvarlanır,
/// kaydırırken ekrana gelen satırlar yuvarlanmaz
@MainActor enum PageClock {
    static var appearedAt: CFTimeInterval = CACurrentMediaTime()
    static var isFresh: Bool { CACurrentMediaTime() - appearedAt < 0.7 }
}

private struct PageEntrance: ViewModifier {
    let moves: Bool
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        let on = shown || reduceMotion || !moves
        content
            .opacity(on ? 1 : 0)
            .offset(y: on ? 0 : 10)
            // Büyük başlık yok: iOS 26'da büyük başlıklı sayfaya iç sayfadan geri
            // dönülünce gezinme çubuğu kaydırma alanının iç boşluğunu değiştiriyor,
            // kaydırma alanı da çubuğu yeniden güncelletiyordu; bu döngü (iOS'un
            // "feedback loop" uyarısı) ana akışı kilitleyip uygulamayı kapatıyordu.
            // İçerik yüksekliği ekrana yakın sayfada çıkıyordu (Bütçe → Yemek → geri;
            // simülatörde 1 MB yığınla kanıtlandı, küçük başlıkla 4/4 temiz).
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                PageClock.appearedAt = CACurrentMediaTime()
                guard moves else { return }
                withAnimation(.spring(response: 0.45, dampingFraction: 0.9)) { shown = true }
            }
            .onDisappear { shown = false }
    }
}

/// Tutar metni: sayfa açılırken (sekme geçişi, iç sayfa, geri dönüş) sıfırdan
/// yuvarlanarak gerçek değere gelir, değer değişince de yuvarlanır. Kaydırırken
/// ekrana gelen satırlar yuvarlanmaz; yazının son genişliği baştan ayrılır, yanındaki
/// hiçbir şey kaymaz (kullanıcı: "geliş yönleri doğal olmalı").
struct RollingText: View {
    let value: Double
    var format: (Double) -> String = { Fmt.currency($0) }
    /// Yuvarlanırken yazı bu kenara yaslanır; son genişlik baştan ayrıldığı için
    /// çevresindeki hiçbir şey kaymaz
    var alignment: Alignment = .trailing
    @State private var shown: Double?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // İlk karede: sayfa yeni açıldıysa sıfırdan başlar, değilse son değer
        let v = shown ?? (!reduceMotion && PageClock.isFresh ? 0 : value)
        Text(format(value))
            .monospacedDigit()
            .hidden()
            .overlay(alignment: alignment) {
                Text(format(v))
                    .monospacedDigit()
                    .contentTransition(.numericText(value: v))
                    .lineLimit(1)
            }
            .onAppear {
                // Yalnız sayfa açılırken sıfırdan yuvarlan; kaydırınca gelen satır olduğu gibi
                guard !reduceMotion, PageClock.isFresh, value != 0 else { shown = value; return }
                shown = 0
                withAnimation(.smooth(duration: 0.8).delay(0.08)) { shown = value }
            }
            .onDisappear { shown = nil }
            .onChange(of: value) { _, new in withAnimation(.smooth(duration: 0.6)) { shown = new } }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(format(value))
    }
}

private struct Reveal: ViewModifier {
    let delay: Double
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .opacity(shown || reduceMotion ? 1 : 0)
            .offset(y: shown || reduceMotion ? 0 : 10)
            .onAppear {
                guard !shown else { return }
                withAnimation(.easeOut(duration: 0.5).delay(delay)) { shown = true }
            }
    }
}

extension View {
    /// Grafik soldan sağa çizilerek belirir (web net varlık çizgi animasyonu)
    func drawIn(duration: Double = 0.9) -> some View { modifier(DrawIn(duration: duration)) }
}

private struct DrawIn: ViewModifier {
    let duration: Double
    @State private var drawn = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .mask { Rectangle().scaleEffect(x: drawn || reduceMotion ? 1 : 0.001, anchor: .leading) }
            .onAppear {
                guard !drawn else { return }
                withAnimation(.easeOut(duration: duration).delay(0.15)) { drawn = true }
            }
    }
}

extension EnvironmentValues {
    /// İkonlar daire çizilir (yeni ana sayfa görünümleri; diğer ekranlar köşeli kare)
    @Entry var roundIcons = false
}
