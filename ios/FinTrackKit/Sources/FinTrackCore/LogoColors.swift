import Foundation

/* ── Logo renkleri — web src/lib/colors/logoEdge.ts + palette.ts ───────────────
   SAF fonksiyonlar (UIKit yok, test edilebilir). Görseli piksel dizisine çeviren
   katman uygulamada (LogoViews.swift).

   Kenar: küçük favicon'lar bir zeminin ortasına konur. Zemin eskiden hep
   beyazdı; logonun etrafında beyaz çerçeve gibi görünüyordu (kullanıcı, Ara 2026).
   - Kenar çoğunlukla saydamsa logo kendi şeklini taşır → zemin çizilmez.
   - Kenar opak ve tek renkse → zemin o renk; logo kutuya kesintisiz yayılır.
   - Kenar karışıksa → nil (beyaz zemin).

   Palet: hesabın rengi banka logosundan (web useAccountPalette). Saydam,
   beyaza/siyaha yakın ve grimsi pikseller sayılmaz; ton × açıklık kovalarının
   en kalabalığı ana renktir. Renk açık ve koyu temada okunur aralığa çekilir.
─────────────────────────────────────────────────────────────────────────── */

public struct RGB: Hashable, Sendable {
    public var r: Int, g: Int, b: Int
    public init(_ r: Int, _ g: Int, _ b: Int) { self.r = r; self.g = g; self.b = b }
}

public enum LogoEdge: Hashable, Sendable {
    case transparent
    case solid(RGB)
}

public struct HSL: Hashable, Sendable {
    public var h: Double, s: Double, l: Double
    public init(h: Double, s: Double, l: Double) { self.h = h; self.s = s; self.l = l }
}

public enum LogoColors {
    /// RGBA piksel dizisinden (w×h) kenar türü (web analyzeLogoEdge); karışık kenarda nil.
    public static func analyzeEdge(_ data: [UInt8], width w: Int, height h: Int) -> LogoEdge? {
        guard w >= 4, h >= 4, data.count >= w * h * 4 else { return nil }
        var idx: [Int] = []
        for x in 0..<w { idx.append(x); idx.append((h - 1) * w + x) }
        for y in 1..<(h - 1) { idx.append(y * w); idx.append(y * w + w - 1) }
        var clear = 0
        var opaque: [RGB] = []
        for i in idx {
            if data[i * 4 + 3] < 128 { clear += 1 }
            else { opaque.append(RGB(Int(data[i * 4]), Int(data[i * 4 + 1]), Int(data[i * 4 + 2]))) }
        }
        if Double(clear) / Double(idx.count) >= 0.25 { return .transparent }
        guard !opaque.isEmpty else { return nil }
        func med(_ k: KeyPath<RGB, Int>) -> Int { opaque.map { $0[keyPath: k] }.sorted()[opaque.count >> 1] }
        let c = RGB(med(\.r), med(\.g), med(\.b))
        let near = opaque.filter { abs($0.r - c.r) + abs($0.g - c.g) + abs($0.b - c.b) <= 36 }.count
        guard Double(near) / Double(idx.count) >= 0.85 else { return nil }
        return .solid(c)
    }

    // MARK: Renk dönüşümleri

    public static func hexToRGB(_ hex: String) -> RGB? {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 3 || s.count == 6, s.allSatisfy(\.isHexDigit) else { return nil }
        if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
        guard let v = Int(s, radix: 16) else { return nil }
        return RGB((v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF)
    }

    public static func rgbToHSL(_ r0: Double, _ g0: Double, _ b0: Double) -> HSL {
        let r = r0 / 255, g = g0 / 255, b = b0 / 255
        let mx = max(r, g, b), mn = min(r, g, b)
        let l = (mx + mn) / 2
        if mx == mn { return HSL(h: 0, s: 0, l: l) }
        let d = mx - mn
        let s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
        var h: Double
        if mx == r { h = (g - b) / d + (g < b ? 6 : 0) }
        else if mx == g { h = (b - r) / d + 2 }
        else { h = (r - g) / d + 4 }
        return HSL(h: h * 60, s: s, l: l)
    }

    public static func hslToHex(_ c: HSL) -> String {
        let h = (c.h.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
        let ch = (1 - abs(2 * c.l - 1)) * c.s
        let x = ch * (1 - abs((h / 60).truncatingRemainder(dividingBy: 2) - 1))
        let m = c.l - ch / 2
        let (r, g, b): (Double, Double, Double) =
            h < 60 ? (ch, x, 0) : h < 120 ? (x, ch, 0) : h < 180 ? (0, ch, x)
            : h < 240 ? (0, x, ch) : h < 300 ? (x, 0, ch) : (ch, 0, x)
        func to(_ v: Double) -> String { String(format: "%02x", Int(((v + m) * 255).rounded())) }
        return "#\(to(r))\(to(g))\(to(b))"
    }

    public static func hexToHSL(_ hex: String) -> HSL? {
        hexToRGB(hex).map { rgbToHSL(Double($0.r), Double($0.g), Double($0.b)) }
    }

    static func hueDist(_ a: Double, _ b: Double) -> Double {
        let d = abs(a - b).truncatingRemainder(dividingBy: 360)
        return d > 180 ? 360 - d : d
    }

    static func distinct(_ a: HSL, _ b: HSL) -> Bool {
        if a.s < 0.15 || b.s < 0.15 { return abs(a.l - b.l) > 0.18 || abs(a.s - b.s) > 0.3 }
        return hueDist(a.h, b.h) >= 28 || abs(a.l - b.l) >= 0.2
    }

    /// Okunur aralığa çek: açık ve koyu temada da görünsün (web normalizeForUi)
    public static func normalizeForUi(_ c: HSL) -> HSL {
        HSL(h: c.h, s: c.s < 0.15 ? c.s : min(0.85, max(0.45, c.s)), l: min(0.62, max(0.42, c.l)))
    }

    /// Logonun piksellerinden baskın renkler (web extractDominant)
    public static func extractDominant(_ px: [UInt8], max maxCount: Int = 4) -> [String] {
        var buckets: [Int: (n: Int, r: Double, g: Double, b: Double)] = [:]
        var i = 0
        while i + 3 < px.count {
            let r = Double(px[i]), g = Double(px[i + 1]), b = Double(px[i + 2]), a = px[i + 3]
            i += 4
            if a < 128 { continue }
            let c = rgbToHSL(r, g, b)
            if c.l > 0.93 || c.l < 0.08 || c.s < 0.2 { continue }
            let key = Int(c.h / 15) * 3 + min(2, Int(c.l * 3))
            var k = buckets[key] ?? (0, 0, 0, 0)
            k.n += 1; k.r += r; k.g += g; k.b += b
            buckets[key] = k
        }
        let total = buckets.values.reduce(0) { $0 + $1.n }
        guard total > 0 else { return [] }
        // Eşit kalabalıkta kova anahtarıyla sabit sıra (JS Map ekleme sırasına yakın, belirli)
        let ranked = buckets.sorted { $0.value.n != $1.value.n ? $0.value.n > $1.value.n : $0.key < $1.key }
            .filter { Double($0.value.n) / Double(total) >= 0.03 }
            .map { k in rgbToHSL(k.value.r / Double(k.value.n), k.value.g / Double(k.value.n), k.value.b / Double(k.value.n)) }
        var out: [HSL] = []
        for c in ranked {
            if out.allSatisfy({ distinct($0, c) }) { out.append(c) }
            if out.count >= maxCount { break }
        }
        return out.map(hslToHex)
    }

    /// Tohum renklerden `count` renkli palet; ilki ana renk (web buildPalette)
    public static func buildPalette(_ seeds: [String], count: Int = 6) -> [String] {
        let base = seeds.compactMap(hexToHSL).map(normalizeForUi)
        var out: [HSL] = []
        for c in base {
            if out.allSatisfy({ distinct($0, c) }) { out.append(c) }
            if out.count >= count { break }
        }
        if out.isEmpty { out.append(HSL(h: 220, s: 0.45, l: 0.52)) }
        let primary = out.first { $0.s >= 0.15 } ?? HSL(h: out[0].h, s: 0.45, l: out[0].l)
        let steps: [(Double, Double)] = [
            (35, 0.08), (-35, -0.06), (70, -0.02), (-70, 0.1), (150, 0.04), (-150, -0.08),
            (0, 0.16), (0, -0.14), (105, 0.12), (-105, 0), (180, 0), (20, -0.16),
        ]
        for (dh, dl) in steps {
            if out.count >= count { break }
            let c = normalizeForUi(HSL(h: primary.h + dh, s: primary.s, l: primary.l + dl))
            if out.allSatisfy({ distinct($0, c) }) { out.append(c) }
        }
        var i = 1
        while out.count < count {
            out.append(normalizeForUi(HSL(h: primary.h + Double(i) * 47, s: primary.s,
                                          l: 0.42 + (Double(i) * 0.07).truncatingRemainder(dividingBy: 0.2))))
            i += 1
        }
        return Array(out.prefix(count)).map(hslToHex)
    }
}
