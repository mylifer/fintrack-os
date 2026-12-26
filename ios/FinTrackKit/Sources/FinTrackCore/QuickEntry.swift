import Foundation

/// Tek cümleyle işlem — web src/lib/quick-entry.ts birebir (ortak test setinde
/// "quick"): "Migros 250 Bonus", "dün Shell 1.500 Axess", "Bonus'tan Nakit'e 500"
/// gibi bir cümleyi form alanlarına ayırır. Kategori ve kişi burada seçilmez, form
/// onları geçmişten bulur.
///
/// İlke: emin olunmayan şey uydurulmaz. İki hesaba uyan ad hesabı seçmez
/// (`ambiguous`), anlaşılmayan kelime açıklamada kalır; kaydeden kullanıcıdır.
public struct QuickEntry: Equatable, Sendable {
    public struct AccountRef: Sendable {
        public var id: String
        public var name: String
        public var currency: CurrencyCode
        public init(id: String, name: String, currency: CurrencyCode) {
            self.id = id; self.name = name; self.currency = currency
        }
    }

    /// nil = cümlede tür ipucu yok (form gider sayar)
    public var type: TransactionType?
    /// "iade": eksi gider
    public var refund = false
    public var amount: Double?
    /// Yalnız cümlede yazıyorsa
    public var currency: CurrencyCode?
    public var date: String?
    public var accountId: String?
    public var toAccountId: String?
    public var installments: Int?
    public var description = ""
    /// Birden çok hesaba uyan kelime ("Garanti")
    public var ambiguous: String?

    /// `places`: kullanıcının daha önce yazdığı açıklamalar (foldText'li). Hem hesap
    /// hem yer olabilen adı ("Getir" kartı / Getir) ayırt eder.
    public static func parse(_ text: String, accounts: [AccountRef], today: String = DateUtil.today(),
                             places: Set<String> = []) -> QuickEntry {
        var p = Parser(text)
        return p.run(accounts: accounts, today: today, places: places)
    }

    public static func fold(_ s: String) -> String { BankRules.foldText(s) }
}

private struct Parser {
    enum Dir { case from, to }
    struct Match { var start: Int; var end: Int; var ids: [String]; var dir: Dir?; var full: Bool }
    struct Amount { var value: Double; var currency: CurrencyCode?; var from: Int; var to: Int }

    static let months = ["ocak", "subat", "mart", "nisan", "mayis", "haziran", "temmuz", "agustos", "eylul", "ekim", "kasim", "aralik"]
    static let weekdays = ["pazar", "pazartesi", "sali", "carsamba", "persembe", "cuma", "cumartesi"]
    static let currencies: [(String, CurrencyCode)] = [
        ("₺", .TRY), ("tl", .TRY), ("try", .TRY), ("lira", .TRY),
        ("$", .USD), ("usd", .USD), ("dolar", .USD),
        ("€", .EUR), ("eur", .EUR), ("euro", .EUR), ("avro", .EUR),
        ("£", .GBP), ("gbp", .GBP), ("sterlin", .GBP),
    ]
    static let from = ["dan", "den", "tan", "ten"], to = ["a", "e", "ya", "ye"]
    static let suffixes = Set(from + to + ["da", "de", "ta", "te", "la", "le", "yla", "yle", "lik", "luk", "dir", "nin", "in", "un", "i", "u"])
    /// Hesap adında geçse de tek başına hesabı anlatmayan kelimeler
    static let generic: Set<String> = ["kart", "karti", "kredi", "banka", "bankasi", "hesap", "hesabi", "para", "tl", "usd", "eur", "gbp", "ve", "ile"]
    static let verbs: Set<String> = ["aldim", "odedim", "harcadim", "verdim", "yaptim", "cektim", "ekle", "harcama"]

    let raw: [String]
    let f: [String]
    var used: [Bool]

    // MARK: Kelimeler

    static func has(_ s: String, _ pattern: String) -> Bool { s.range(of: pattern, options: .regularExpression) != nil }

    static func groups(_ s: String, _ pattern: String, _ options: NSRegularExpression.Options = []) -> [String?]? {
        guard let re = try? NSRegularExpression(pattern: pattern, options: options),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        return (0..<m.numberOfRanges).map { Range(m.range(at: $0), in: s).map { String(s[$0]) } }
    }

    /// "250tl", "₺250", "$20" → sayı ve para birimi ayrı kelime; baştaki/sondaki noktalama atılır.
    init(_ text: String) {
        let head = Set<Character>("(\"“”'’+-"), tail = Set<Character>(".,;:!?)\"“”'’")
        var words: [String] = []
        for w in text.split(whereSeparator: \.isWhitespace) {
            var s = w.drop { head.contains($0) }
            while let c = s.last, tail.contains(c) { s = s.dropLast() }
            guard !s.isEmpty else { continue }
            let word = String(s)
            if let g = Self.groups(word, #"^([₺$€£]?)([0-9][0-9.,]*)([₺$€£]|tl|try|lira|usd|eur|gbp)?$"#, .caseInsensitive),
               let number = g[2], let unit = (g[1]?.isEmpty == false ? g[1] : g[3]) {
                words += [number, unit]
            } else {
                words.append(word)
            }
        }
        raw = words
        f = words.map { QuickEntry.fold($0).replacingOccurrences(of: "’", with: "'") }
        used = Array(repeating: false, count: words.count)
    }

    private func word(_ i: Int) -> String? { f.indices.contains(i) ? f[i] : nil }
    private mutating func take(_ a: Int, _ b: Int) { for i in a...b { used[i] = true } }

    /// `s`, `word`'ün kendisi ya da ekli hâli mi ("bonustan", "bonus'la")? Eki döner.
    static func suffix(_ s: String, _ word: String) -> String? {
        if s == word { return "" }
        guard word.count >= 3, s.hasPrefix(word) else { return nil }
        var rest = s.dropFirst(word.count)
        if rest.first == "'" { rest = rest.dropFirst() }
        return suffixes.contains(String(rest)) ? String(rest) : nil
    }

    static func dir(_ suffix: String) -> Dir? { from.contains(suffix) ? .from : to.contains(suffix) ? .to : nil }

    private func currency(_ i: Int) -> CurrencyCode? {
        guard f.indices.contains(i), !used[i] else { return nil }
        return Self.currencies.first { Self.suffix(f[i], $0.0) != nil }?.1
    }

    static let number = #"^([0-9]{1,3}(\.[0-9]{3})+(,[0-9]{1,2})?|[0-9]{1,9}([.,][0-9]{1,2})?)$"#
    private func isNumber(_ i: Int) -> Bool { f.indices.contains(i) && !used[i] && Self.has(f[i], Self.number) }

    // MARK: Tarih (saat dilimsiz gün hesabı)

    static func dayNumber(_ y: Int, _ m: Int, _ d: Int) -> Int {
        let y = m <= 2 ? y - 1 : y
        let era = y / 400, yoe = y - era * 400
        let doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1
        return era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
    }

    static func iso(_ day: Int) -> String {
        let z = day + 719_468, era = z / 146_097, doe = z - era * 146_097
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153
        let m = mp < 10 ? mp + 3 : mp - 9
        return String(format: "%04d-%02d-%02d", yoe + era * 400 + (m <= 2 ? 1 : 0), m, doy - (153 * mp + 2) / 5 + 1)
    }

    static func isoDay(_ y: Int, _ m: Int, _ d: Int) -> String? {
        guard (1...12).contains(m), (1...31).contains(d) else { return nil }
        let s = iso(dayNumber(y, m, d))
        return s == String(format: "%04d-%02d-%02d", y, m, d) ? s : nil
    }

    static func dayNumber(_ iso: String) -> Int {
        let p = iso.prefix(10).split(separator: "-").compactMap { Int($0) }
        return p.count == 3 ? dayNumber(p[0], p[1], p[2]) : 0
    }

    /// Yılsız tarih: bugüne en yakın olan ("5 ocak" aralık sonunda gelecek ayın 5'i).
    static func nearest(_ m: Int, _ d: Int, _ today: String) -> String? {
        let y = Int(today.prefix(4)) ?? 0, t = dayNumber(today)
        var best: String?
        for s in [isoDay(y, m, d), isoDay(y - 1, m, d), isoDay(y + 1, m, d)].compactMap({ $0 }) {
            if best == nil || abs(dayNumber(s) - t) < abs(dayNumber(best!) - t) { best = s }
        }
        return best
    }

    private mutating func takeDate(_ today: String) -> String? {
        let t = Self.dayNumber(today)
        for i in f.indices {
            let w = f[i], next = word(i + 1)
            if w == "bugun" { take(i, i); return today }
            if w == "dun" { take(i, i); return Self.iso(t - 1) }
            if w == "evvelsi" || w == "onceki", next == "gun" { take(i, i + 1); return Self.iso(t - 2) }

            // "26 aralık", "26 aralık 2025"
            if Self.has(w, "^[0-9]{1,2}$"), let next,
               let month = Self.months.firstIndex(where: { Self.suffix(next, $0) != nil }) {
                let year = word(i + 2).flatMap { Self.has($0, "^20[0-9]{2}$") ? Int($0) : nil }
                if let date = year.map({ Self.isoDay($0, month + 1, Int(w)!) }) ?? Self.nearest(month + 1, Int(w)!, today) {
                    take(i, i + (year == nil ? 1 : 2))
                    return date
                }
            }
            // "26.12.2025", "26/12"; "26.12" ancak başka bir tutar varsa tarihtir
            if let g = Self.groups(w, #"^([0-9]{1,2})([./])([0-9]{1,2})(?:[./](20[0-9]{2}))?$"#),
               let d = g[1].flatMap({ Int($0) }), let m = g[3].flatMap({ Int($0) }) {
                let year = g[4].flatMap { Int($0) }
                if year != nil || g[2] == "/" || f.indices.contains(where: { $0 != i && isNumber($0) }) {
                    if let date = year.map({ Self.isoDay($0, m, d) }) ?? Self.nearest(m, d, today) {
                        take(i, i)
                        return date
                    }
                }
            }
            // "geçen cuma", "cuma günü", "Migros 250 cuma". "Pazar" tek başına tarih değil (pazar alışverişi).
            if let wd = Self.weekdays.firstIndex(of: w) {
                let past = word(i - 1) == "gecen", day = next == "gunu"
                if past || day || (w != "pazar" && i > 0 && (next == nil || isNumber(i + 1))) {
                    let back = ((t + 4) % 7 - wd + 7) % 7
                    take(past ? i - 1 : i, day ? i + 1 : i)
                    return Self.iso(t - (back == 0 && past ? 7 : back))
                }
            }
        }
        return nil
    }

    // MARK: Hesap

    static func isWordCharacter(_ c: Character) -> Bool { c.isASCII && (c.isLetter || c.isNumber) }

    private func findAccounts(_ accounts: [QuickEntry.AccountRef]) -> [Match] {
        let names = accounts.map { a in
            (id: a.id, words: QuickEntry.fold(a.name).split { !Self.isWordCharacter($0) }.map(String.init))
        }
        var out: [Match] = []
        var i = 0
        while i < f.count {
            defer { i += 1 }
            // Tutarın birimi ("20 dolar") hesap adı ("Dolar") sayılmaz
            if used[i] || Self.has(f[i], "^[0-9]") || (isNumber(i - 1) && currency(i) != nil) { continue }
            var best = (len: 0, full: false, ids: [String](), dir: Dir?.none)
            for (id, words) in names {
                var left = words, len = 0, strong = false, dir: Dir?
                while i + len < f.count, !used[i + len] {
                    guard let w = left.firstIndex(where: { Self.suffix(f[i + len], $0) != nil }) else { break }
                    dir = Self.dir(Self.suffix(f[i + len], left[w]) ?? "")
                    if !Self.generic.contains(left[w]) && left[w].count >= 3 { strong = true }
                    left.remove(at: w)
                    len += 1
                }
                let full = len > 0 && left.isEmpty
                // Yalnız "kart", "iş" gibi bir kelime hesabı anlatmaz; ad ondan ibaretse anlatır
                guard len > 0, strong || full || (len >= 2 && words.contains { !Self.generic.contains($0) }) else { continue }
                if len > best.len || (len == best.len && full && !best.full) { best = (len, full, [id], dir) }
                else if len == best.len && full == best.full { best.ids.append(id) }
            }
            guard best.len > 0 else { continue }
            var end = i + best.len - 1, dir = best.dir
            // "Bonus kartımdan", "Garanti hesabına", "Bonus ile"
            while end + 1 < f.count, !used[end + 1], Self.has(f[end + 1], "^(kart|hesa[bp]|ile$)") {
                end += 1
                if Self.has(f[end], "[dt][ae]n$") { dir = .from }
                else if Self.has(f[end], "(na|ne|[bt]a)$") { dir = .to }
            }
            out.append(Match(start: i, end: end, ids: best.ids, dir: dir, full: best.full))
            i = end
        }
        return out
    }

    // MARK: Tutar

    /// `hidden`: hesap adına ait kelimeler (tutar sayılmaz)
    private func findAmount(hidden: Set<Int>) -> Amount? {
        var p = self
        for i in hidden { p.used[i] = true }
        var all: [Amount] = []
        var i = 0
        while i < f.count {
            defer { i += 1 }
            guard p.isNumber(i) else { continue }
            var value = Fmt.parseAmount(f[i]), to = i
            if to + 1 < f.count, !p.used[to + 1], let scale = ["bin": 1000, "milyon": 1_000_000][f[to + 1]] {
                value = Money.toMajor(Money.toMinor(value) * scale)
                to += 1
            }
            let currency = p.currency(to + 1)
            if currency != nil { to += 1 }
            // "15 lira 50 kuruş"
            if currency != nil, p.isNumber(to + 1), word(to + 2)?.hasPrefix("kurus") == true {
                value = Money.toMajor(Money.toMinor(value) + Fmt.parseAmount(f[to + 1]).rounded().safeInt)
                to += 2
            }
            if value > 0 { all.append(Amount(value: value, currency: currency, from: i, to: to)) }
            i = to
        }
        // Birimi yazılan sayı, yoksa en büyüğü ("2 kahve 180" → 180)
        let marked = all.filter { $0.currency != nil }
        var best: Amount?
        for a in marked.isEmpty ? all : marked where best == nil || a.value > best!.value { best = a }
        return best
    }

    // MARK: Cümle

    mutating func run(accounts: [QuickEntry.AccountRef], today: String, places: Set<String>) -> QuickEntry {
        var out = QuickEntry()
        guard !f.isEmpty else { return out }

        var installments: Int?
        for i in f.indices.dropLast() {
            if Self.has(f[i], "^[0-9]{1,2}$"), f[i + 1].hasPrefix("taksit"), let n = Int(f[i]), (2...60).contains(n) {
                installments = n
                take(i, i + 1)
                break
            }
        }

        out.date = takeDate(today)
        let found = findAccounts(accounts)
        // "Migros'a verdim": ek, adın tamamı hesap değilse yön sayılmaz
        func isPlace(_ m: Match) -> Bool {
            if m.dir != nil && m.full { return false }
            let bare: [String] = f[m.start...m.end].map { String($0.prefix { $0 != "'" }) }
            return places.contains(bare.joined(separator: " "))
        }
        // Hepsi yer olabiliyorsa cümlenin başındaki yerdir: "Getir 250 kahve" / "kahve 250 Getir"
        let first = f.indices.first { !used[$0] && !isNumber($0) && currency($0) == nil }
        let allPlaces = found.allSatisfy { isPlace($0) }
        let matches = found.filter { allPlaces ? $0.start != first : !isPlace($0) }

        let amount = findAmount(hidden: Set(matches.filter { $0.ids.count == 1 }.flatMap { Array($0.start...$0.end) }))
        if let amount { take(amount.from, amount.to) }

        // Tür
        func others(_ i: Int) -> Bool {
            f.indices.contains { j in j != i && !used[j] && !matches.contains { j >= $0.start && j <= $0.end } }
        }
        for i in f.indices where !used[i] {
            let w = f[i], next = word(i + 1) ?? ""
            if Self.has(w, "^(transfer|havale|virman|aktar)") { out.type = .transfer; take(i, i) }
            else if out.type == .transfer { continue }
            else if w == "geldi" || w == "yatti" { out.type = .income; take(i, i) }
            else if w.hasPrefix("gelir") && !next.hasPrefix("vergi") {
                out.type = .income
                if w == "gelir" && others(i) { take(i, i) }
            } else if Self.suffix(w, "maas") != nil || w == "maasim" {
                if !Self.has(next, "^(ode|avans|ver)") { out.type = .income }
            } else if w == "gider" { out.type = .expense; if others(i) { take(i, i) } }
            else if w == "iade" || w == "iadesi" { out.type = .expense; out.refund = true; if others(i) { take(i, i) } }
            else if Self.verbs.contains(w) { take(i, i) }
        }

        // Hesap(lar)
        let clear = matches.filter { $0.ids.count == 1 }
        if out.type != .income, Set(clear.map { $0.ids[0] }).count >= 2,
           out.type == .transfer || clear.contains(where: { $0.dir != nil }),
           let to = clear.first(where: { $0.dir == .to }) ?? clear.last(where: { $0.dir != .from }),
           let from = clear.first(where: { $0.dir == .from && $0.ids[0] != to.ids[0] }) ?? clear.first(where: { $0.ids[0] != to.ids[0] }) {
            // "Bonus'tan Nakit'e", "Vadesiz Nakit transfer": ek yoksa yazılış sırası
            out.type = .transfer
            out.accountId = from.ids[0]
            out.toAccountId = to.ids[0]
            take(from.start, from.end)
            take(to.start, to.end)
        } else if let m = matches.last(where: { $0.dir != nil }) ?? matches.last {
            // Tek kelime kaldıysa o yerin adıdır ("Migros 250", hesap "Migros Kart" olsa da)
            let rest = f.indices.contains { !used[$0] && ($0 < m.start || $0 > m.end) }
            if rest || m.dir != nil || out.type != nil {
                if m.dir == .to && out.type != .income && !rest { out.type = .transfer }
                if m.ids.count > 1 { out.ambiguous = raw[m.start...m.end].joined(separator: " ") }
                else if out.type == .transfer && m.dir != .from { out.toAccountId = m.ids[0] }
                else { out.accountId = m.ids[0] }
                take(m.start, m.end)
            }
        }
        // Dövizi yazılmış tutar: o para biriminde tek hesap varsa odur
        if let c = amount?.currency, c != .TRY, out.accountId == nil, out.ambiguous == nil, out.type != .transfer {
            let same = accounts.filter { $0.currency == c }
            if same.count == 1 { out.accountId = same[0].id }
        }

        // Açıklama: "Migros'ta" → "Migros" ("Domino's" olduğu gibi)
        let text = f.indices.filter { !used[$0] }.map { i -> String in
            let parts = f[i].split(separator: "'", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
            guard parts.count == 2, parts[0].count >= 2, Self.suffixes.contains(parts[1]) else { return raw[i] }
            return String(raw[i].prefix(parts[0].count))
        }.joined(separator: " ")
        let initial = String(text.prefix(1)).uppercased(with: Locale(identifier: "tr_TR"))
        out.description = initial + String(text.dropFirst())
        out.amount = amount?.value
        out.currency = amount?.currency
        out.installments = out.type == nil || (out.type == .expense && !out.refund) ? installments : nil
        return out
    }
}
