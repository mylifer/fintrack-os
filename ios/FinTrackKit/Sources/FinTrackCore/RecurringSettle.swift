import Foundation

/* ── Tekrarlayanın ödenmiş dönemleri — web src/lib/utils/recurring-settle.ts ──
   Defterdeki ödemeler (elle ya da ekstreyle girilmiş) bekleyen dönemlere EN
   ESKİDEN başlayarak dağıtılır; tek ödeme tutarı tam denk geliyorsa birden çok
   dönemi kapatır. Yoksa "Kaydet" aynı gideri ikinci kez yazardı. Sonuç
   TÜRETİLİR, veriye yazılmaz: dönen şablonun nextDueDate'i ilk ödenmemiş
   dönemdir. Web ile aynı kural; biri değişirse öteki de değişir.

   Eşleşme iki turdur, bir ödeme yalnız bir şablona sayılır:
     1. Güçlü: aynı alıcı ya da açıklama şablonun adıyla başlıyor. Tutar tam
        denk olmalı; aynı hesapta tek dönem için %25'e kadar fark kabul edilir.
     2. Zayıf: aynı kategori ya da ortak ayırt edici bir kelime. Tutar mutlaka
        tam denk olmalı.
─────────────────────────────────────────────────────────────────────────── */

public enum RecurringSettle {
    public struct Result: Sendable {
        public var recurring: [RecurringTransaction]
        /// Şablon kimliği → ödemesi bulunan dönem sayısı
        public var periods: [String: Int]
    }

    static let exact = 0.01, loose = 0.25
    static let maxPeriods = 24

    /// Ödeme, kapattığı ilk dönemden en çok bu kadar gün önce olabilir
    static func earlyDays(_ f: RecurringFrequency) -> Int {
        switch f {
        case .daily: 0
        case .weekly: 2
        case .monthly: 7
        case .yearly: 15
        }
    }

    /// Her ödemede geçebilen, tek başına bir şey söylemeyen kelimeler
    static let generic: Set<String> = [
        "odeme", "odemesi", "odemeler", "ucret", "ucreti", "fatura", "faturasi", "aylik", "yillik", "haftalik", "havale",
        "gonderilen", "gonderim", "giden", "gelen", "para", "transfer", "transferi", "banka", "bankasi", "kredi", "karti",
        "hesap", "hesabi", "islem", "islemi", "internet", "mobil", "sube", "taksit", "taksidi", "toplam", "tutar", "tutari",
        "ocak", "subat", "mart", "nisan", "mayis", "haziran", "temmuz", "agustos", "eylul", "ekim", "kasim", "aralik",
    ]

    static func words(_ s: String) -> Set<String> {
        Set(BankRules.foldText(s).split { !($0 >= "a" && $0 <= "z" && $0.isASCII) }
            .map(String.init).filter { $0.count >= 4 && !generic.contains($0) })
    }

    /// Kelime kelime önek eşleşmesi (web templateTextMatches)
    static func textMatches(_ templates: [String], _ text: String) -> Bool {
        if text.isEmpty { return false }
        let w = text.split(separator: " ")
        return templates.contains { t in
            let tw = t.split(separator: " ")
            let n = min(tw.count, w.count)
            return n > 0 && tw.prefix(n).elementsEqual(w.prefix(n))
        }
    }

    static func shift(_ day: String, _ days: Int) -> String {
        guard let d = DateUtil.parseDay(day),
              let s = DateUtil.calendar.date(byAdding: .day, value: days, to: d) else { return day }
        return DateUtil.day(s)
    }

    private struct State {
        let r: RecurringTransaction
        var cursor: String
        let anchor: Int?
        let texts: [String]
        let words: Set<String>
        var periods = 0

        func live(_ occ: String) -> Bool { r.endDate.map { occ <= $0 } ?? true }
        func next(_ occ: String) -> String { Recurrence.advance(occ, r.frequency, anchor: anchor) }
        func ownId(_ occ: String) -> String { Recurrence.transactionId(templateId: r.id, date: occ) }

        /// Ödemenin tam denk geldiği dönem sayısı ve sonraki imleç; denk değilse nil
        func fit(_ amount: Double, loose allowLoose: Bool) -> (periods: Int, next: String)? {
            let paid = Money.toMinor(amount)
            var sum = 0
            var occ = cursor
            var k = 1
            while k <= RecurringSettle.maxPeriods && live(occ) {
                sum += Money.toMinor(r.amount(at: occ))
                if sum <= 0 { return nil }
                occ = next(occ)
                if Double(abs(paid - sum)) <= Double(sum) * RecurringSettle.exact { return (k, occ) }
                if sum > paid { break }
                k += 1
            }
            let one = Money.toMinor(r.amount(at: cursor))
            guard allowLoose, one > 0, Double(abs(paid - one)) <= Double(one) * RecurringSettle.loose else { return nil }
            return (1, next(cursor))
        }
    }

    public static func settle(_ recurring: [RecurringTransaction], transactions: [Transaction], asOf: String) -> Result {
        let pending = recurring.filter { r in
            r.isActive && r.isLive && !r.nextDueDate.isEmpty
                && !(r.endDate.map { r.nextDueDate > $0 } ?? false)
                && r.nextDueDate <= shift(asOf, earlyDays(r.frequency))
        }
        guard !pending.isEmpty else { return Result(recurring: recurring, periods: [:]) }

        let earliest = min(asOf, pending.map(\.nextDueDate).min() ?? asOf)
        let floor = shift(earliest, -earlyDays(.yearly))
        var ledger = Set<String>()
        var pays: [(t: Transaction, day: String)] = []
        for t in transactions where t.isLive {
            let d = String(t.date.prefix(10))
            if d < floor || !Calc.isPosted(t, asOf: asOf) { continue }
            ledger.insert(t.id)
            if t.isInstallment || t.installGroupId != nil || t.debtId != nil || t.debtPrincipalId != nil || t.icon != nil { continue }
            if Calc.isReconciliation(t) || !(t.amount > 0) { continue }
            pays.append((t, d))
        }
        // Aynı günde web'deki gibi defter sırası korunur (Swift sort'u kararlı değil sayılır)
        pays = pays.enumerated()
            .sorted { $0.element.day != $1.element.day ? $0.element.day < $1.element.day : $0.offset < $1.offset }
            .map(\.element)

        // "Onayla" ile üretilmiş kayıt kendi dönemine aittir, başka döneme sayılmaz
        var used = Set<String>()
        func skipGenerated(_ s: inout State) {
            while s.live(s.cursor) {
                let id = s.ownId(s.cursor)
                guard ledger.contains(id) else { return }
                used.insert(id)
                s.cursor = s.next(s.cursor)
            }
        }
        var state = pending.map { r in
            State(r: r, cursor: r.nextDueDate, anchor: Recurrence.anchorDay(r),
                  texts: [RecurringDetect.keyText(r.name), RecurringDetect.keyText(r.description)].filter { !$0.isEmpty },
                  words: words("\(r.name) \(r.description)"))
        }
        for i in state.indices {
            var occ = state[i].r.nextDueDate
            var n = 0
            while occ <= asOf && n < Recurrence.cap {
                let id = state[i].ownId(occ)
                if ledger.contains(id) { used.insert(id) }
                occ = state[i].next(occ)
                n += 1
            }
            skipGenerated(&state[i])
        }

        for strong in [true, false] {
            for (t, day) in pays where !used.contains(t.id) {
                var key: String?
                var tWords: Set<String>?
                for i in state.indices {
                    let s = state[i]
                    if t.type != s.r.type || t.currency != s.r.currency || !s.live(s.cursor) { continue }
                    if t.type == .transfer && (t.accountId != s.r.accountId || t.toAccountId != s.r.toAccountId) { continue }
                    if day < shift(s.cursor, -earlyDays(s.r.frequency)) { continue }
                    let match: Bool
                    if strong {
                        if let rec = s.r.recipientId, rec == t.recipientId {
                            match = true
                        } else {
                            let k = key ?? RecurringDetect.keyText(t.description)
                            key = k
                            match = textMatches(s.texts, k)
                        }
                    } else if let c = s.r.categoryId, c == t.categoryId {
                        match = true
                    } else {
                        let w = tWords ?? words("\(t.description) \(t.merchant ?? "")")
                        tWords = w
                        match = !w.isDisjoint(with: s.words)
                    }
                    guard match, let f = s.fit(t.amount, loose: strong && t.accountId == s.r.accountId) else { continue }
                    state[i].cursor = f.next
                    state[i].periods += f.periods
                    used.insert(t.id)
                    skipGenerated(&state[i])
                    break
                }
            }
        }

        var cursors: [String: String] = [:]
        var periods: [String: Int] = [:]
        for s in state {
            if s.cursor != s.r.nextDueDate { cursors[s.r.id] = s.cursor }
            if s.periods > 0 { periods[s.r.id] = s.periods }
        }
        let out = recurring.map { r -> RecurringTransaction in
            guard let c = cursors[r.id] else { return r }
            var x = r
            x.nextDueDate = c
            return x
        }
        return Result(recurring: out, periods: periods)
    }
}
