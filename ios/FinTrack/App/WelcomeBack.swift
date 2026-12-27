import SwiftUI
import UIKit
import FinTrackCore

/* ── Uygulamaya dönüş ekranı: "Günün özeti" (kullanıcı seçimi, 27 Ara 2026) ───
   Örneği ve süreleri: tasarim/donus/index.html, 10 numara. İlk açılışta logo
   animasyonu (SplashLogo) oynar; ondan sonra uygulamayı örten sayfa budur.

   Üç hâl:
     dinlenme  Arka planda ve uygulama değiştiricide duran kare. Tutar kapalıdır
               (₺•••,••); selam yazmaz, çünkü dönünceye kadar günün saati değişebilir.
     selam     Uygulama öne gelince: gökyüzü şimdiki saate geçer, selam belirir.
     açılış    Kilit açılınca: bugünkü harcama açılır, selam ana sayfadaki yerine uçar.

   Core Animation ile yazıldı: dönüşte veri tazelenirken ana akış meşgul olabilir,
   bu katmanları sistem ayrı süreçte oynatır. */

private extension DayPart {
    var sky: [CGColor] {
        let hex = switch self {
        case .morning: ["#FFE3C4", "#FFB08C"]
        case .day: ["#A9C8FF", "#E6F0FF"]
        case .evening: ["#24336B", "#C2543A"]
        case .night: ["#0D1433", "#2F4391"]
        }
        return hex.map { UIColor(Color(hex: $0)).cgColor }
    }
    var sun: CGColor {
        let hex = switch self {
        case .morning: "#FF7A4F"
        case .day: "#FFC845"
        case .evening: "#FFB27A"
        case .night: "#F1EAD0"
        }
        return UIColor(Color(hex: hex)).cgColor
    }
    var ink: UIColor { isDark ? .white : UIColor(Color(hex: "#131C42")) }
}

extension DayPart {
    /// Gökyüzü koyu: üstündeki yazı ve düğme açık renk olur
    var isDark: Bool { self == .evening || self == .night }
}

/// Ana sayfadaki selam satırı (Ferah görünüm). Dönüş ekranının selamı buraya uçar.
struct HomeGreeting: View {
    /// Satırın penceredeki yeri; kaydırınca güncellenir
    static private(set) var frame: CGRect?
    /// Uygulama öne gelince yeniden çizilir: selam ve tarih eski saatte kalmasın
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let _ = scenePhase
        Text("\(DayPart.now().greeting) · \(DateUtil.display(DateUtil.today(), "d MMMM EEEE"))")
            .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { Self.frame = $0 }
    }
}

struct WelcomeScreen: UIViewRepresentable {
    let view: WelcomeView

    func makeUIView(context: Context) -> WelcomeView { view }
    func updateUIView(_ view: WelcomeView, context: Context) {}
}

final class WelcomeView: UIView {
    /// Açılışta kartta görünecekler. Tutar yoksa ("Tutarları gizle") noktalar kalır.
    struct Summary {
        var amount: String?
        var note: String

        init(_ s: DaySpending) {
            amount = Fmt.amountsHidden ? nil : Fmt.currency(s.amount)
            note = s.note
        }
    }

    private enum Stage { case resting, greeted, opening }

    /// Örtünün solma süresi
    static let fade: TimeInterval = 0.32
    private static let maskedAmount = "₺•••,••"

    /// Doluysa animasyon o saniyede durur (ekran görüntüsüyle denetim için)
    private let frozenAt: CFTimeInterval?
    private let sky = CAGradientLayer()
    private let stars = CAShapeLayer()
    private let sun = CALayer()
    /// Uçan selam: üst üste iki yazı, yolda ana sayfadaki satırın rengine döner
    private let hello = UIView()
    private let word = UILabel()
    private let landedWord = UILabel()
    private let dateLine = UILabel()
    private let card = UIView()
    private let title = UILabel()
    private let masked = UILabel()
    private let amount = UILabel()
    private let note = UILabel()

    private(set) var part = DayPart.now()
    private var stage = Stage.resting
    private var greetedAt: CFTimeInterval = 0
    /// Dokunuş: açılış oynuyorsa atlanır
    var onTap: (() -> Void)?

    init(frozenAt: CFTimeInterval? = nil) {
        self.frozenAt = frozenAt
        super.init(frame: .zero)
        clipsToBounds = true
        if let frozenAt {
            // Zaman durur ve istenen ana ayarlanır (0 "şimdi" demektir, bu yüzden 1 sn kaydırılır)
            layer.speed = 0
            layer.timeOffset = 1 + frozenAt
        }
        for l in [sky, stars, sun] as [CALayer] { layer.addSublayer(l) }
        stars.fillColor = UIColor.white.cgColor
        for v in [word, landedWord] { hello.addSubview(v) }
        for v in [title, masked, amount, note] { card.addSubview(v) }
        for v in [hello, dateLine, card] { addSubview(v) }
        card.backgroundColor = UIColor(Theme.card)
        card.layer.cornerCurve = .continuous
        landedWord.textColor = .secondaryLabel
        title.textColor = .secondaryLabel
        note.textColor = .secondaryLabel
        amount.textColor = .label
        masked.textColor = .label
        title.text = "Bugünkü harcaman"
        masked.text = Self.maskedAmount
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
        rest()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("kullanılmıyor") }

    @objc private func tapped() { onTap?() }

    // MARK: Yerleşim (örnekteki gibi ekran eninin yüzdesiyle)

    /// Ekran eninin yüzde biri; geniş ekranda büyümez
    private var u: CGFloat { min(bounds.width > 0 ? bounds.width : 393, 430) / 100 }

    private static func place(_ v: UIView, _ rect: CGRect) {
        v.bounds = CGRect(origin: .zero, size: rect.size)
        v.center = CGPoint(x: rect.midX, y: rect.midY)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0 else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let u = self.u, w = bounds.width, h = bounds.height
        sky.frame = bounds
        stars.frame = bounds
        stars.path = Self.starPath(in: bounds.size)
        let sunSize = 74 * u
        sun.bounds = CGRect(x: 0, y: 0, width: sunSize, height: sunSize)
        sun.cornerRadius = sunSize / 2
        sun.position = CGPoint(x: w - 11 * u, y: 23 * u)

        // Kart yazıları telefonun yazı boyutu ayarıyla büyür (sınırlı)
        let grow = min(1.3, max(1, UIFontMetrics.default.scaledValue(for: 100) / 100))
        let small = UIFont.systemFont(ofSize: 4 * u * grow)
        title.font = small
        note.font = small
        for v in [masked, amount] {
            v.font = .monospacedDigitSystemFont(ofSize: 9.5 * u * grow, weight: .bold)
            v.adjustsFontSizeToFitWidth = true
            v.minimumScaleFactor = 0.5
        }
        let inner = min(w, 100 * u) - 20 * u
        let line = ceil(small.lineHeight), big = ceil(amount.font.lineHeight)
        let cardHeight = 10 * u + line * 2 + big + 4
        Self.place(title, CGRect(x: 5 * u, y: 5 * u, width: inner, height: line))
        for v in [masked, amount] { Self.place(v, CGRect(x: 5 * u, y: 5 * u + line + 2, width: inner, height: big)) }
        Self.place(note, CGRect(x: 5 * u, y: 5 * u + line + big + 4, width: inner, height: line))
        card.layer.cornerRadius = 6 * u
        // Kısa ekranda kart kilit düğmesinin üstüne binmesin
        let top = min(0.64 * h, h - safeAreaInsets.bottom - 38 * u - cardHeight)
        Self.place(card, CGRect(x: 5 * u, y: top, width: inner + 10 * u, height: cardHeight))

        word.font = .systemFont(ofSize: 13 * u, weight: .bold)
        landedWord.font = .systemFont(ofSize: 13 * u, weight: .medium)
        dateLine.font = .systemFont(ofSize: 4.6 * u * grow)
        writeHello()
        let helloHeight = ceil(word.font.lineHeight)
        Self.place(hello, CGRect(x: 8 * u, y: top - 0.17 * h, width: w - 16 * u, height: helloHeight))
        for v in [word, landedWord] { Self.place(v, hello.bounds) }
        Self.place(dateLine, CGRect(x: 8.6 * u, y: top - 0.085 * h, width: w - 16 * u, height: ceil(dateLine.font.lineHeight)))
    }

    private static func starPath(in size: CGSize) -> CGPath {
        let path = CGMutablePath()
        // (x %, y %, yarıçap): ekranın üst yarısı
        let points: [(CGFloat, CGFloat, CGFloat)] = [
            (12, 10, 0.5), (30, 6.5, 0.35), (47, 11, 0.45), (66, 24, 0.35), (8, 29, 0.4), (36, 33, 0.35),
            (88, 34, 0.5), (55, 28.5, 0.3), (22, 40.5, 0.45), (72, 42, 0.35), (44, 20, 0.35), (16, 20, 0.3),
        ]
        for (x, y, r) in points {
            let radius = r * size.width / 100
            path.addEllipse(in: CGRect(x: x * size.width / 100 - radius, y: y * size.height / 100 - radius,
                                       width: radius * 2, height: radius * 2))
        }
        return path
    }

    private func writeHello() {
        word.attributedText = NSAttributedString(string: part.greeting, attributes: [
            .font: word.font!, .kern: -0.035 * word.font.pointSize, .foregroundColor: part.ink,
        ])
        landedWord.text = part.greeting
        dateLine.text = DateUtil.display(DateUtil.today(), "d MMMM EEEE")
        dateLine.textColor = part.ink
    }

    // MARK: Hâller

    /// Duran kare. Arka plana geçerken çağrılır: tutar kapanır, selam gizlenir.
    func rest() {
        stage = .resting
        onTap = nil
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        for v in [hello, word, landedWord, dateLine, card, title, masked, amount, note] {
            v.layer.removeAllAnimations()
            v.layer.transform = CATransform3DIdentity
        }
        for l in [sky, stars, sun] as [CALayer] {
            l.removeAllAnimations()
            l.transform = CATransform3DIdentity
        }
        part = .now()
        paintSky()
        writeHelloIfReady()
        amount.text = nil
        note.text = nil
        for v in [hello, dateLine, landedWord, amount, note] { v.layer.opacity = 0 }
        for v in [word, card, title, masked] { v.layer.opacity = 1 }
    }

    private func writeHelloIfReady() { if bounds.width > 0 { writeHello() } }

    private func paintSky() {
        sky.colors = part.sky
        sun.backgroundColor = part.sun
        stars.opacity = Self.starOpacity(part)
    }

    private static func starOpacity(_ part: DayPart) -> Float { part == .night ? 0.85 : 0 }

    /// Uygulama öne geldi: gökyüzü şimdiki saate geçer, selam belirir. Yinelenen çağrı etkisizdir.
    func greet() {
        guard stage == .resting else { return }
        stage = .greeted
        greetedAt = CACurrentMediaTime()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let base = frozenAt == nil ? layer.convertTime(CACurrentMediaTime(), from: nil) : 1
        let now = DayPart.now()
        if now != part {
            let old = part
            part = now
            paintSky()
            blend(sky, "colors", from: old.sky, base: base)
            blend(sun, "backgroundColor", from: old.sun, base: base)
            blend(stars, "opacity", from: Self.starOpacity(old), base: base)
        }
        writeHelloIfReady()
        run(sun, .y, 0, 10 * u, base, for: 1.0)
        run(hello.layer, .opacity, 0, 1, base + 0.06, for: 0.46)
        run(hello.layer, .y, 9 * u, 0, base + 0.06, for: 0.46)
        run(dateLine.layer, .opacity, 0, 1, base + 0.18, for: 0.46)
        run(dateLine.layer, .y, 6 * u, 0, base + 0.18, for: 0.46)
        run(card.layer, .y, 6 * u, 0, base + 0.14, for: 0.62)
    }

    /// Kilit açıldı: harcama görünür, selam yerine uçar. Dönen değer: örtünün solmaya
    /// başlayacağı saniye. `landing`: ana sayfadaki selam satırı (pencere koordinatı);
    /// görünmüyorsa selam olduğu yerde solar.
    func open(_ s: Summary, landing: CGRect?) -> TimeInterval {
        guard stage == .greeted else { return 0 }
        stage = .opening
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        // Selam henüz belirirken kilit açıldıysa önce o tamamlanır
        let wait = frozenAt == nil ? max(0, greetedAt + 0.55 - CACurrentMediaTime()) : 0
        let base = (frozenAt == nil ? layer.convertTime(CACurrentMediaTime(), from: nil) : 1 + 1.2) + wait
        note.text = s.note
        run(note.layer, .opacity, 0, 1, base + 0.16, for: 0.22)
        if let text = s.amount {
            amount.text = text
            run(masked.layer, .opacity, 1, 0, base, for: 0.14)
            run(masked.layer, .y, 0, -3 * u, base, for: 0.14)
            run(amount.layer, .opacity, 0, 1, base + 0.09, for: 0.26)
            run(amount.layer, .y, 4 * u, 0, base + 0.09, for: 0.26)
        }
        // Tutarın okunma payı; tutar gizliyse daha kısa
        let hold = s.amount == nil ? 0.5 : 0.85
        run(dateLine.layer, .opacity, 1, 0, base + hold, for: 0.18)
        if let landing, !UIAccessibility.isReduceMotionEnabled || frozenAt != nil {
            let target = convert(landing, from: nil)
            let scale = UIFont.preferredFont(forTextStyle: .subheadline).pointSize / word.font.pointSize
            let dx = target.minX + hello.bounds.width * scale / 2 - hello.center.x
            let dy = target.midY - hello.center.y
            run(hello.layer, .x, 0, dx, base + hold, for: 0.44, Self.inOut)
            run(hello.layer, .y, 0, dy, base + hold, for: 0.44, Self.inOut)
            run(hello.layer, .scale, 1, scale, base + hold, for: 0.44, Self.inOut)
            run(word.layer, .opacity, 1, 0, base + hold + 0.31, for: 0.13)
            run(landedWord.layer, .opacity, 0, 1, base + hold + 0.31, for: 0.13)
        } else {
            run(hello.layer, .opacity, 1, 0, base + hold, for: 0.3)
            run(hello.layer, .y, 0, -8 * u, base + hold, for: 0.3, Self.inOut)
        }
        run(card.layer, .opacity, 1, 0, base + hold + 0.03, for: 0.32, Self.inOut)
        run(card.layer, .y, 0, -14 * u, base + hold + 0.03, for: 0.32, Self.inOut)
        run(card.layer, .scale, 1, 0.94, base + hold + 0.03, for: 0.32, Self.inOut)
        return wait + hold + 0.24
    }

    // MARK: Hareket

    private static let out = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1)
    private static let inOut = CAMediaTimingFunction(controlPoints: 0.65, 0, 0.25, 1)

    private enum Track: String {
        case opacity
        case x = "transform.translation.x"
        case y = "transform.translation.y"
        case scale = "transform.scale"
    }

    /// Katmanın asıl değeri son değerdir: animasyon bitince ya da sistem onu arka
    /// planda silince doğru yerde kalır. "Hareketi Azalt"ta yalnız solmalar oynar.
    private func run(_ l: CALayer, _ track: Track, _ from: CGFloat, _ to: CGFloat, _ begin: CFTimeInterval,
                     for duration: CFTimeInterval, _ ease: CAMediaTimingFunction = WelcomeView.out) {
        if track != .opacity && UIAccessibility.isReduceMotionEnabled && frozenAt == nil { return }
        l.setValue(to, forKeyPath: track.rawValue)
        let a = CABasicAnimation(keyPath: track.rawValue)
        a.fromValue = from
        a.toValue = to
        a.beginTime = begin
        a.duration = duration
        a.timingFunction = ease
        a.fillMode = .backwards
        l.add(a, forKey: "\(track.rawValue)-\(stage)")
    }

    private func blend(_ l: CALayer, _ keyPath: String, from: Any, base: CFTimeInterval) {
        let a = CABasicAnimation(keyPath: keyPath)
        a.fromValue = from
        a.duration = 0.45
        a.beginTime = base
        a.fillMode = .backwards
        l.add(a, forKey: keyPath)
    }
}

#if DEBUG
/// `-welcomestrip`: dönüş ekranının altı anı tek karede (iOS denetiminin ekran görüntüsü)
struct WelcomeStrip: View {
    static let enabled = ProcessInfo.processInfo.arguments.contains("-welcomestrip")

    private struct Tile: UIViewRepresentable {
        let at: CFTimeInterval

        final class Box: UIView {
            let view: WelcomeView
            let at: CFTimeInterval
            init(at: CFTimeInterval) {
                self.at = at
                view = WelcomeView(frozenAt: at)
                super.init(frame: .zero)
                addSubview(view)
            }
            @available(*, unavailable)
            required init?(coder: NSCoder) { fatalError("kullanılmıyor") }
            override func layoutSubviews() {
                super.layoutSubviews()
                guard bounds.width > 0, view.frame != bounds else { return }
                view.frame = bounds
                view.layoutIfNeeded()
                guard at > 0 else { return }
                view.greet()
                guard at >= 1.2 else { return }
                let w = bounds.width
                let line = view.convert(CGRect(x: w * 0.05, y: w * 0.16, width: w * 0.6, height: w * 0.05), to: nil)
                _ = view.open(.init(DaySpending(amount: 987.5, count: 2)), landing: line)
            }
        }

        func makeUIView(context: Context) -> Box { Box(at: at) }
        func updateUIView(_ view: Box, context: Context) {}
    }

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(spacing: 6), count: 3), spacing: 6) {
            // 1,2'den sonrası kilit açıldıktan sonrasıdır
            ForEach([0.0, 0.3, 1.1, 1.75, 2.3, 2.48], id: \.self) { t in
                Tile(at: t).aspectRatio(393.0 / 852, contentMode: .fit)
            }
        }
        .padding(6)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            guard let doc = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
            try? "ok".write(to: doc.appendingPathComponent("hazir.txt"), atomically: true, encoding: .utf8)
        }
    }
}
#endif
