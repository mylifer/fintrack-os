import Foundation

/// Para biçimleri — web src/lib/utils/currency.ts karşılığı.
public enum Fmt {
    private static let locales: [CurrencyCode: String] = [.TRY: "tr_TR", .USD: "en_US", .EUR: "de_DE", .GBP: "en_GB"]

    private static func make(_ c: CurrencyCode, digits: Int) -> NumberFormatter {
        let f = NumberFormatter()
        f.numberStyle = .currency
        f.locale = Locale(identifier: locales[c]!)
        f.currencyCode = c.rawValue
        f.minimumFractionDigits = digits
        f.maximumFractionDigits = digits
        return f
    }

    nonisolated(unsafe) private static let full: [CurrencyCode: NumberFormatter] =
        Dictionary(uniqueKeysWithValues: CurrencyCode.allCases.map { ($0, make($0, digits: 2)) })
    nonisolated(unsafe) private static let whole: [CurrencyCode: NumberFormatter] =
        Dictionary(uniqueKeysWithValues: CurrencyCode.allCases.map { ($0, make($0, digits: 0)) })

    /// "Tutarları gizle" — açıkken tüm tutarlar "₺•••".
    nonisolated(unsafe) public static var amountsHidden = false

    public static func currency(_ amount: Double, _ c: CurrencyCode = .TRY) -> String {
        if amountsHidden { return "\(c.symbol)•••" }
        return full[c]!.string(from: NSNumber(value: amount.isFinite ? amount : 0)) ?? ""
    }

    /// Kayda yazılan metin için: "Tutarları gizle" açıkken de gerçek tutar.
    public static func currencyStored(_ amount: Double, _ c: CurrencyCode = .TRY) -> String {
        full[c]!.string(from: NSNumber(value: amount.isFinite ? amount : 0)) ?? ""
    }

    public static func whole(_ amount: Double, _ c: CurrencyCode = .TRY) -> String {
        if amountsHidden { return "\(c.symbol)•••" }
        return whole[c]!.string(from: NSNumber(value: amount.isFinite ? amount : 0)) ?? ""
    }

    /// İşaretli tutar: negatifte U+2212 (−), pozitif/sıfırda +.
    public static func signed(_ v: Double, _ c: CurrencyCode = .TRY) -> String {
        "\(v < 0 ? "−" : "+")\(currency(abs(v), c))"
    }

    /// Tutar girişi: "1.234,56" (TR) / "1234.56" (EN) → 1234.56. Web parseCurrencyInput.
    public static func parseAmount(_ raw: String) -> Double {
        let n = parseNumber(raw)
        let rounded = (abs(n) * 100).rounded() / 100
        return n < 0 ? -rounded : rounded
    }

    /// `parseAmount` ile aynı ayrıştırma, ama kuruşa YUVARLAMADAN — miktar ve
    /// birim fiyat gibi 2 haneden fazla küsurat taşıyan değerler için (fon payı,
    /// kripto, 6 haneli fon fiyatı; web parseFloat).
    public static func parseNumber(_ raw: String) -> Double {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        let negative = trimmed.hasPrefix("-")
        let abs = String(trimmed.drop(while: { $0 == "-" })).trimmingCharacters(in: .whitespaces)
        let normalized: String
        if abs.contains(",") {
            normalized = abs.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
        } else if abs.range(of: #"^\d{1,3}(\.\d{3})+$"#, options: .regularExpression) != nil {
            normalized = abs.replacingOccurrences(of: ".", with: "")
        } else {
            normalized = abs
        }
        guard let n = Double(normalized), n.isFinite else { return 0 }
        return negative ? -n : n
    }

    /// Kayıtlı sayıyı düzenleme alanına yazar: ondalık virgül, BİNLİK AYRAÇ YOK
    /// ("1234,56"). Ayraçlı "5.000" yazım dönüştürücüden geçince "5,000" = 5
    /// olarak okunuyordu — düzenlenen tutar bozuluyordu.
    public static func amountInput(_ n: Double) -> String {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "tr_TR")
        f.numberStyle = .decimal
        f.usesGroupingSeparator = false
        f.maximumFractionDigits = 2
        f.minimumFractionDigits = 0
        return f.string(from: NSNumber(value: n)) ?? ""
    }

    /// Miktar (web fmtQty): tam sayıda gruplu, küsuratta en çok 4 hane — "1.000", "2,5", "0,1234"
    public static func quantity(_ q: Double) -> String {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "tr_TR")
        f.numberStyle = .decimal
        f.usesGroupingSeparator = true
        f.minimumFractionDigits = 0
        f.maximumFractionDigits = q.truncatingRemainder(dividingBy: 1) == 0 ? 0 : 4
        f.roundingMode = .halfUp   // JS toLocaleString yarımı yukarı yuvarlar
        return f.string(from: NSNumber(value: q)) ?? "\(q)"
    }

    /// Tutar alanına yazılırken (web toRawAmountInput / formatCurrencyInputLive
    /// kuralı). Ayrıştırma her yerde `parseAmount` ile yapılır; bu yalnız yazılan
    /// metni o kurala uygun tutar:
    ///   • virgül varsa ya da "." binlik biçimindeyse ("1.250", "1.234.567") dokunulmaz
    ///     (`parseAmount` binlik okur),
    ///   • kısa tam kısımlı nokta-ondalık ("12.5", "12.50", "0.99") olduğu gibi kalır
    ///     (`parseAmount` ondalık okur); bir hane daha gelirse ("1.250") binliğe döner —
    ///     TR usulü noktalı yazım bozulmaz,
    ///   • uzun tam kısımlı nokta-ondalık ("1234.56") virgüle çevrilir,
    ///   • başka noktalı yazımda ("1.2345") noktalar atılır (web gibi),
    ///   • yalnız ".5" gibi baştaki nokta ondalık sayılır (",5").
    /// Eskiden her tek nokta hemen virgüle çevriliyordu: tek tek yazılan "1.250"
    /// 1,25 oluyordu.
    public static func normalizeTypedAmount(_ v: String) -> String {
        if v.contains(",") { return v }
        let negative = v.hasPrefix("-")
        let body = negative ? String(v.dropFirst()) : v
        guard body.contains(".") else { return v }
        if body.range(of: #"^\d{1,3}(\.\d{3})+$"#, options: .regularExpression) != nil { return v }
        let sign = negative ? "-" : ""
        if body.range(of: #"^\d+\.\d{0,2}$"#, options: .regularExpression) != nil {
            let parts = body.split(separator: ".", omittingEmptySubsequences: false)
            let intPart = String(parts[0])
            let decPart = parts.count > 1 ? String(parts[1]) : ""
            let significant = intPart.drop(while: { $0 == "0" })
            return significant.count > 3 ? sign + intPart + "," + decPart : v
        }
        if body.range(of: #"^\.\d{0,2}$"#, options: .regularExpression) != nil {
            return sign + "," + String(body.dropFirst())
        }
        return sign + body.replacingOccurrences(of: ".", with: "")
    }
}
