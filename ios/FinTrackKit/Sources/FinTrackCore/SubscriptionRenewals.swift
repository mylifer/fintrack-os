import Foundation

/* ── Abonelik yenileme günleri — web src/lib/utils/subscription-renewals.ts ──
   Yenileme günü kayıtlı değil, türetilir:
   1. Aboneliğe denk gelen AKTİF tekrarlayan şablon varsa tarih ve tutar ondandır.
   2. Yoksa her ödeme kendi döneminden (1/3/6/12 ay) sonraya uzatılır. Beklenen
      günün ±6 gününde yeni bir ödeme varsa eskisi "devam etmiş" sayılır.
   3. Dönem aylık sayılır; uzun dönem kanıt ister (`period`).
   Beklenen günü 45 günden çok geçmiş ödeme bitmiş aboneliktir.
   Kural değişirse önce web + testi, sonra burası ve SubscriptionRenewalsTests. */

public struct SubscriptionCalendarItem: Hashable, Sendable, Identifiable {
    /// paid: kayıtlı ödeme · planned: tekrarlayan şablondan ya da ileri tarihli · estimate: son ödemeye göre
    public enum Kind: Hashable, Sendable { case paid, planned, estimate }
    public let id: String
    public let groupKey: String
    public let name: String
    public let date: String
    public let amount: Double
    public let currency: CurrencyCode
    public let amountTry: Double
    public let kind: Kind
}

public enum SubscriptionRenewals {
    static let matchDays = 6
    static let staleDays = 45

    private static func parts(_ iso: String) -> (y: Int, m: Int, d: Int) {
        let p = iso.prefix(10).split(separator: "-").map { Int($0) ?? 1 }
        return (p.first ?? 1970, p.count > 1 ? p[1] : 1, p.count > 2 ? p[2] : 1)
    }

    static func daysIn(_ y: Int, _ m: Int) -> Int {
        switch m {
        case 2: (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 ? 29 : 28
        case 4, 6, 9, 11: 30
        default: 31
        }
    }

    /// 1970'ten bu yana gün (takvim günü farkı için; saat dilimi yok)
    static func dayNo(_ iso: String) -> Int {
        let p = parts(iso)
        let y = p.m <= 2 ? p.y - 1 : p.y
        let era = y / 400, yoe = y - era * 400
        let doy = (153 * (p.m + (p.m > 2 ? -3 : 9)) + 2) / 5 + p.d - 1
        return era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
    }

    /// `anchor` gününü koruyarak n ay ileri (kısa ayda ay sonu)
    public static func addMonths(_ iso: String, _ n: Int, anchor: Int) -> String {
        let p = parts(iso)
        let idx = p.y * 12 + (p.m - 1) + n
        let y = idx / 12, m = idx % 12 + 1
        return String(format: "%04d-%02d-%02d", y, m, min(anchor, daysIn(y, m)))
    }

    /// "bugün" / "yarın" / "12 gün sonra" / "3 gün önce"
    public static func untilLabel(_ iso: String, today: String) -> String {
        let n = dayNo(iso) - dayNo(today)
        switch n {
        case 0: return "bugün"
        case 1: return "yarın"
        default: return n > 0 ? "\(n) gün sonra" : "\(-n) gün önce"
        }
    }

    private static func near(_ a: String, _ b: String) -> Bool { abs(dayNo(a) - dayNo(b)) <= matchDays }
    private static func day(_ t: Transaction) -> String { String(t.date.prefix(10)) }

    private struct Lead {
        let tx: Transaction
        let months: Int
        let anchor: Int
        let next: String
    }

    /// Aynı aboneliğin ücreti mi: aynı para birimi, en çok iki kat fark (zam payı)
    private static func similar(_ a: Transaction, _ b: Transaction) -> Bool {
        a.currency == b.currency && a.amount <= b.amount * 2 && b.amount <= a.amount * 2
    }

    /// Dönem ve o dönemin önceki ödemesi. Aylık için tek eşleşme yeter. Uzun dönemde
    /// tutar benzemeli ve arada benzer ödeme olmamalı; 3 ve 6 aylıkta aralık iki kez
    /// üst üste görülmeli. Kanıt yoksa aylık.
    private static func period(_ tx: Transaction, _ txs: [Transaction]) -> (months: Int, prev: Transaction?) {
        let date = day(tx), anchor = parts(date).d
        func back(_ n: Int, _ ok: (Transaction) -> Bool) -> Transaction? {
            let expected = addMonths(date, -n, anchor: anchor)
            return txs.first { $0.id != tx.id && day($0) < date && near(day($0), expected) && ok($0) }
        }
        for p in [1, 3, 6, 12] {
            guard let prev = back(p, { p == 1 || similar($0, tx) }) else { continue }
            if p > 1 {
                if txs.contains(where: { $0.date > prev.date && $0.date < tx.date && similar($0, tx) }) { continue }
                if p < 12, back(2 * p, { similar($0, tx) }) == nil { continue }
            }
            return (p, prev)
        }
        return (1, nil)
    }

    /// Ödemenin bir sonraki beklenen günü
    private static func lead(_ tx: Transaction, _ txs: [Transaction]) -> Lead {
        let date = day(tx), p = parts(date)
        let (months, prev) = period(tx, txs)
        var anchor = p.d
        if let prev {
            // 31'inde yenilenen abonelik şubatta 28'inde çekilir; sonraki ay 31'ine döner
            let prevDay = parts(day(prev)).d
            if p.d == daysIn(p.y, p.m), prevDay > p.d { anchor = prevDay }
        }
        return Lead(tx: tx, months: months, anchor: anchor, next: addMonths(date, months, anchor: anchor))
    }

    /// Sonrası gelmemiş (hâlâ süren) ödemeler; iade ve taksit dilimi yenileme değildir
    private static func activeLeads(_ g: SubscriptionGroup, today: String) -> [Lead] {
        let txs = g.txs.filter { $0.amount > 0 && !$0.isInstallment }
        // En uzun dönem 12 ay + pay: daha eski ödeme süren abonelik olamaz (boşuna taranmaz)
        let oldest = addMonths(today, -14, anchor: 1)
        return txs.filter { $0.date >= oldest }.map { lead($0, txs) }.filter { l in
            dayNo(today) - dayNo(l.next) <= staleDays
                && !txs.contains { $0.id != l.tx.id && day($0) > day(l.tx) && near(day($0), l.next) }
        }
    }

    /// Tekrarlayan şablon ↔ abonelik (web linkRecurringToSubscriptions): yalnız gider
    static func groupKey(of r: RecurringTransaction, in keys: Set<String>) -> String? {
        guard r.type == .expense else { return nil }
        for text in [r.description, r.name] where !Subscriptions.jsTrim(text).isEmpty {
            let key: String
            if let b = Subscriptions.detectBrand(text, r.notes) {
                key = "brand:\(b.key)"
            } else {
                let n = Subscriptions.normalize(text)
                key = "desc:\(n.isEmpty ? "diger" : n)"
            }
            if keys.contains(key) { return key }
        }
        return nil
    }

    /// Bugünden `to`'ya (dahil) beklenen yenilemeler, tarih sırasıyla
    public static func upcoming(_ groups: [SubscriptionGroup], recurring: [RecurringTransaction],
                                today: String, to: String, fx: FX) -> [SubscriptionCalendarItem] {
        let keys = Set(groups.map(\.key))
        var templates: [String: [RecurringTransaction]] = [:]
        for r in recurring where r.isActive {
            if let k = groupKey(of: r, in: keys) { templates[k, default: []].append(r) }
        }
        var out: [SubscriptionCalendarItem] = []
        for g in groups {
            var leads = activeLeads(g, today: today)
            for r in templates[g.key] ?? [] {
                // Şablon, tutarı en yakın ödemenin yerini alır (iki kez görünmesin)
                let target = fx.toBaseTry(abs(r.amount(at: today)), r.currency)
                func gap(_ l: Lead) -> Double { abs(fx.toBaseTry(l.tx.amount, l.tx.currency) - target) }
                let taken = leads.min { gap($0) < gap($1) }
                if let taken { leads.removeAll { $0.tx.id == taken.tx.id } }
                for date in Recurrence.occurrences(r, asOf: to) where date >= today {
                    // Bu dönemin ödemesi elle ya da ekstreyle zaten girilmiş
                    if let taken, near(day(taken.tx), date) { continue }
                    let a = abs(r.amount(at: date))
                    out.append(.init(id: "r:\(r.id):\(date)", groupKey: g.key, name: g.name, date: date, amount: a,
                                     currency: r.currency, amountTry: fx.toBaseTry(a, r.currency), kind: .planned))
                }
            }
            for l in leads {
                var i = 1
                while true {
                    let date = addMonths(day(l.tx), l.months * i, anchor: l.anchor)
                    i += 1
                    if date > to { break }
                    if date < today { continue }
                    out.append(.init(id: "e:\(l.tx.id):\(date)", groupKey: g.key, name: g.name, date: date,
                                     amount: l.tx.amount, currency: l.tx.currency,
                                     amountTry: fx.toBaseTry(l.tx.amount, l.tx.currency), kind: .estimate))
                }
            }
        }
        return out.sorted(by: order)
    }

    private static func order(_ a: SubscriptionCalendarItem, _ b: SubscriptionCalendarItem) -> Bool {
        if a.date != b.date { return a.date < b.date }
        if a.amountTry != b.amountTry { return a.amountTry > b.amountTry }
        return a.id < b.id
    }

    private static func recorded(_ g: SubscriptionGroup, _ t: Transaction, today: String, fx: FX) -> SubscriptionCalendarItem {
        .init(id: "t:\(t.id)", groupKey: g.key, name: g.name, date: day(t), amount: t.amount, currency: t.currency,
              amountTry: fx.baseAmount(t), kind: day(t) > today ? .planned : .paid)
    }

    /// Bir ayın takvimi (YYYY-MM): kayıtlı ödemeler + bugünden sonraki yenilemeler
    public static func calendar(_ groups: [SubscriptionGroup], recurring: [RecurringTransaction],
                                month: String, today: String, fx: FX) -> [SubscriptionCalendarItem] {
        let paid = groups.flatMap { g in
            g.txs.filter { $0.date.hasPrefix(month) && $0.amount > 0 }.map { recorded(g, $0, today: today, fx: fx) }
        }
        let next = upcoming(groups, recurring: recurring, today: today, to: addMonths("\(month)-01", 0, anchor: 31), fx: fx)
            .filter { $0.date.hasPrefix(month) }
        return (paid + next).sorted(by: order)
    }

    /// Grup anahtarı → sıradaki yenileme (13 ay ileriye bakar, yıllıklar da görünsün)
    public static func next(_ groups: [SubscriptionGroup], recurring: [RecurringTransaction],
                            today: String, fx: FX) -> [String: SubscriptionCalendarItem] {
        var items = upcoming(groups, recurring: recurring, today: today, to: addMonths(today, 13, anchor: 31), fx: fx)
        // İleri tarihli girilmiş ödeme de sıradaki yenilemedir
        for g in groups {
            items += g.txs.filter { day($0) > today && $0.amount > 0 }.map { recorded(g, $0, today: today, fx: fx) }
        }
        return Dictionary(items.map { ($0.groupKey, $0) }, uniquingKeysWith: { a, b in b.date < a.date ? b : a })
    }
}
