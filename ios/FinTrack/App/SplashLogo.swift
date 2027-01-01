import SwiftUI
import UIKit

/* ── Açılış animasyonu: "Yelpaze ve isim" (kullanıcı seçimi, 26 Ara 2026) ────
   Örneği ve süreleri: tasarim/acilis/index.html, 6 numara. Sistem açılışta kendi
   DURAN logosunu gösterir (Info.plist UILaunchScreen); ilk kare onun aynısıdır.

   Core Animation ile yazıldı: açılışta sekmeler kurulurken ana akış meşguldür,
   SwiftUI animasyonu takılırdı. Bu katmanları sistem ayrı süreçte oynatır.

   Açılışta logo üç ayrı yerde görünebilir (başlangıç, kilit/gizlilik penceresi,
   sekmelerin ön kurulum perdesi). Hepsi aynı saate bakar (SplashClock), biri
   ötekine geçerken animasyon kaldığı yerden sürer. Bittikten sonra hepsi aynı son
   kareyi gösterir. Uygulamaya sonraki dönüşlerde bu sayfa çıkmaz (WelcomeBack). */

@MainActor
enum SplashClock {
    /// Kartlar yerine oturdu, isim tamamlandı
    static let duration: CFTimeInterval = 1.2
    /// Sistemin duran logosundan geçiş payı
    private static let hold: CFTimeInterval = 0.2
    private static var start: CFTimeInterval?

    /// Animasyonun başladığı an; ilk soran başlatır (süreç başına bir kez)
    static func begin() -> CFTimeInterval {
        if let start { return start }
        let t = CACurrentMediaTime() + hold
        start = t
        return t
    }

    /// Bitmesine kalan süre. "Hareketi Azalt" açıksa animasyon yoktur, beklenmez.
    static var remaining: CFTimeInterval {
        guard !UIAccessibility.isReduceMotionEnabled else { return 0 }
        return max(0, begin() + duration - CACurrentMediaTime())
    }

    static func waitUntilDone() async {
        let left = remaining
        if left > 0 { try? await Task.sleep(for: .seconds(left)) }
    }
}

/// Açılış ekranı: sistemin duran açılış ekranıyla aynı zemin ve yer, üstünde canlı logo.
struct SplashView: View {
    var label = "FinTrack açılıyor"

    var body: some View {
        ZStack {
            Color("LaunchBackground")
            SplashLogo()
        }
        // Sistem logoyu ekranın tam ortasına koyar (UIImageRespectsSafeAreaInsets = false)
        .ignoresSafeArea()
        .accessibilityElement()
        .accessibilityLabel(label)
    }
}

struct SplashLogo: UIViewRepresentable {
    /// Doluysa animasyon o saniyede durur (ekran görüntüsüyle denetim için)
    var frozenAt: CFTimeInterval?

    func makeUIView(context: Context) -> SplashLogoView { SplashLogoView(frozenAt: frozenAt) }
    func updateUIView(_ view: SplashLogoView, context: Context) {}
}

final class SplashLogoView: UIView {
    /// İkonun 1024 birimlik çizimi 120 noktaya iner (LaunchMark ile aynı boy)
    private static let k: CGFloat = 120.0 / 1024
    private static func u(_ v: CGFloat) -> CGFloat { v * k }

    private let frozenAt: CFTimeInterval?
    private let logo = CALayer()
    private let back = CALayer()
    private let front = CALayer()
    private var letters: [CATextLayer] = []
    private var letterX: [CGFloat] = []
    private var wordWidth: CGFloat = 0
    private let font = UIFont.systemFont(ofSize: 36, weight: .bold)
    private var started = false

    init(frozenAt: CFTimeInterval?) {
        self.frozenAt = frozenAt
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        buildLogo()
        buildWord()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: SplashLogoView, _: UITraitCollection) in
            view.colorWord()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("kullanılmıyor") }

    // MARK: Çizim (tasarim/ikonlar/06-cuzdan.svg)

    private static func color(_ hex: String) -> CGColor { UIColor(Color(hex: hex)).cgColor }

    private static func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
        CGRect(x: u(x), y: u(y), width: u(w), height: u(h))
    }

    private func gradient(_ frame: CGRect, _ radius: CGFloat, _ top: String, _ bottom: String) -> CAGradientLayer {
        let g = CAGradientLayer()
        g.frame = frame
        g.cornerRadius = Self.u(radius)
        g.masksToBounds = true
        g.colors = [Self.color(top), Self.color(bottom)]
        return g
    }

    private func buildLogo() {
        logo.bounds = Self.box(0, 0, 1024, 1024)
        logo.addSublayer(gradient(Self.box(0, 0, 1024, 1024), 230, "#EAF0FF", "#C9D8FF"))

        let bodyRect = Self.box(196, 404, 632, 396)
        let shadow = CALayer()
        shadow.shadowPath = UIBezierPath(roundedRect: bodyRect, cornerRadius: Self.u(84)).cgPath
        shadow.shadowColor = Self.color("#22336F")
        shadow.shadowOpacity = 0.35
        shadow.shadowRadius = Self.u(30)
        shadow.shadowOffset = CGSize(width: 0, height: Self.u(26))
        logo.addSublayer(shadow)

        let cards: [(CALayer, CGRect, CGFloat, String)] = [
            (back, Self.box(272, 244, 480, 300), 52, "#FF8A65"),
            (front, Self.box(236, 318, 552, 300), 56, "#3E72FF"),
        ]
        for (card, rect, radius, hex) in cards {
            // Kartlar cüzdanın içindeki bir noktanın çevresinde döner
            let pivot = CGPoint(x: Self.u(512), y: Self.u(700))
            card.bounds = CGRect(origin: .zero, size: rect.size)
            card.anchorPoint = CGPoint(x: (pivot.x - rect.minX) / rect.width, y: (pivot.y - rect.minY) / rect.height)
            card.position = pivot
            card.cornerRadius = Self.u(radius)
            card.backgroundColor = Self.color(hex)
            card.allowsEdgeAntialiasing = true
            logo.addSublayer(card)
        }

        logo.addSublayer(gradient(bodyRect, 84, "#24336B", "#131C42"))

        let clasp = CAShapeLayer()
        let path = UIBezierPath()
        path.move(to: CGPoint(x: Self.u(828), y: Self.u(520)))
        path.addLine(to: CGPoint(x: Self.u(700), y: Self.u(520)))
        path.addArc(withCenter: CGPoint(x: Self.u(700), y: Self.u(602)), radius: Self.u(82),
                    startAngle: -.pi / 2, endAngle: .pi / 2, clockwise: false)
        path.addLine(to: CGPoint(x: Self.u(828), y: Self.u(684)))
        path.close()
        clasp.path = path.cgPath
        clasp.fillColor = Self.color("#3A4C90")
        clasp.contentsScale = 3
        logo.addSublayer(clasp)

        let dot = CALayer()
        dot.frame = Self.box(674, 570, 64, 64)
        dot.cornerRadius = Self.u(32)
        dot.backgroundColor = UIColor.white.cgColor
        logo.addSublayer(dot)

        layer.addSublayer(logo)
    }

    /// Her harf ayrı katman: sırayla belirirler
    private func buildWord() {
        let attributes: [NSAttributedString.Key: Any] = [.font: font, .kern: -1.0]
        var x: CGFloat = 0
        for ch in "FinTrack" {
            let width = NSAttributedString(string: String(ch), attributes: attributes).size().width
            let t = CATextLayer()
            t.string = String(ch)
            t.font = font
            t.fontSize = font.pointSize
            t.contentsScale = 3
            t.bounds = CGRect(x: 0, y: 0, width: ceil(width) + 4, height: ceil(font.lineHeight))
            t.anchorPoint = .zero
            t.opacity = 0
            letters.append(t)
            letterX.append(x)
            layer.addSublayer(t)
            x += width
        }
        wordWidth = x
        colorWord()
    }

    private func colorWord() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let c = UIColor.label.resolvedColor(with: traitCollection).cgColor
        for t in letters { t.foregroundColor = c }
        CATransaction.commit()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        logo.position = CGPoint(x: bounds.midX, y: bounds.midY)
        for (t, x) in zip(letters, letterX) {
            t.position = CGPoint(x: bounds.midX - wordWidth / 2 + x, y: bounds.midY + 36)
        }
        CATransaction.commit()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, !started else { return }
        started = true
        // "Hareketi Azalt": logo sistemin gösterdiği gibi durur
        guard frozenAt != nil || !UIAccessibility.isReduceMotionEnabled else { return }
        settle()
        if frozenAt != nil || SplashClock.remaining > 0 { animate() }
    }

    /// Katmanların asıl hâli son karedir: animasyon bitince, hiç oynamayınca ya da
    /// sistem onu arka planda silince logo ve isim hep aynı yerde durur.
    private func settle() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        logo.transform = CATransform3DScale(CATransform3DMakeTranslation(0, Self.u(-300), 0), 0.92, 0.92, 1)
        for t in letters { t.opacity = 1 }
        CATransaction.commit()
    }

    // MARK: Hareket

    private static let out = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1)
    private static let spring = CAMediaTimingFunction(controlPoints: 0.3, 1.7, 0.5, 1)
    private static let inOut = CAMediaTimingFunction(name: .easeInEaseOut)
    private static let linear = CAMediaTimingFunction(name: .linear)

    /// Kare: (saniye, değer, sonraki kareye geçiş)
    private typealias Key = (at: CFTimeInterval, value: CGFloat, ease: CAMediaTimingFunction)

    private func add(_ target: CALayer, _ keyPath: String, begin: CFTimeInterval, _ keys: [Key]) {
        guard let first = keys.first, let last = keys.last else { return }
        let total = last.at - first.at
        let a = CAKeyframeAnimation(keyPath: keyPath)
        a.values = keys.map { $0.value }
        a.keyTimes = keys.map { NSNumber(value: ($0.at - first.at) / total) }
        a.timingFunctions = keys.dropLast().map { $0.ease }
        a.duration = total
        a.beginTime = begin + first.at
        a.fillMode = .both
        a.isRemovedOnCompletion = false
        target.add(a, forKey: keyPath)
    }

    private func animate() {
        let begin: CFTimeInterval
        if let frozenAt {
            // Zaman durur ve istenen ana ayarlanır (0 "şimdi" demektir, bu yüzden 1 sn kaydırılır)
            layer.speed = 0
            layer.timeOffset = 1 + frozenAt
            begin = 1
        } else {
            begin = layer.convertTime(SplashClock.begin(), from: nil)
        }
        let u = Self.u, out = Self.out, spring = Self.spring, inOut = Self.inOut, hold = Self.linear
        func deg(_ d: CGFloat) -> CGFloat { d * .pi / 180 }

        // Logo yukarı kayar
        add(logo, "transform.translation.y", begin: begin, [(0.10, 0, out), (0.62, u(-300), hold)])
        add(logo, "transform.scale", begin: begin, [(0.10, 1, out), (0.62, 0.92, hold)])

        // Kartlar içeri çekilir, yelpaze gibi açılır, isim tamamlanırken yerine oturur
        let cards: [(CALayer, [CFTimeInterval], CGFloat, CGFloat, CGFloat, CGFloat)] = [
            (back, [0.12, 0.52, 0.68, 1.05], 90, -60, -120, -17),
            (front, [0.17, 0.56, 0.72, 1.08], 60, 70, -70, 13),
        ]
        for (card, t, dip, x, y, angle) in cards {
            func keys(_ dipped: CGFloat, _ open: CGFloat) -> [Key] {
                [(0, 0, out), (t[0], dipped, spring), (t[1], open, hold), (t[2], open, inOut), (t[3], 0, hold)]
            }
            add(card, "transform.translation.x", begin: begin, keys(0, u(x)))
            add(card, "transform.translation.y", begin: begin, keys(u(dip), u(y)))
            add(card, "transform.rotation.z", begin: begin, keys(0, deg(angle)))
        }

        // Harfler sırayla
        for (i, t) in letters.enumerated() {
            let s = 0.42 + Double(i) * 0.045
            add(t, "opacity", begin: begin, [(s, 0, out), (s + 0.34, 1, hold)])
            add(t, "transform.translation.y", begin: begin, [(s, 24, out), (s + 0.34, 0, hold)])
        }
    }
}

#if DEBUG
/// `-splashstrip`: animasyonun altı anı tek karede (iOS denetiminin ekran görüntüsü)
struct SplashStrip: View {
    static let enabled = ProcessInfo.processInfo.arguments.contains("-splashstrip")

    var body: some View {
        LazyVGrid(columns: [GridItem(spacing: 0), GridItem(spacing: 0)], spacing: 0) {
            ForEach([0.0, 0.12, 0.45, 0.65, 0.85, 1.2], id: \.self) { t in
                SplashLogo(frozenAt: t).frame(height: 260)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color("LaunchBackground").ignoresSafeArea())
        .task {
            guard let doc = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
            try? "ok".write(to: doc.appendingPathComponent("hazir.txt"), atomically: true, encoding: .utf8)
        }
    }
}
#endif
