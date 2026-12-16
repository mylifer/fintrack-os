import Foundation

/* ── Net varlık trendi — web reports "Net Varlık Trendi" + calculations.ts
   buildDebtBurdenSeries ──────────────────────────────────────────────────
   Çıpa BUGÜNKÜ net değer (hesaplar + yatırım piyasa değeri − kalan borç);
   geriye doğru: o tarihten sonraki nakit ve yatırım hareketleri düşülür,
   o tarihteki borç yükü (sonraki ödemeler geri eklenerek) ve o tarihteki
   vadesi gelmemiş kart taksitleri çıkarılır.
   Yatırımlar o GÜNÜN fiyatıyla (PriceHistory; web NetWorthChart ile aynı).
─────────────────────────────────────────────────────────────────────────── */

public enum NetWorthHistory {
    /// Verilen tarihlerdeki borç yükü (TRY): kapanmamış 'owe' borçların o günkü kalanı.
    public static func debtBurdenSeries(_ debts: [Debt], _ txs: [Transaction], dates: [String], fx: FX) -> [Double] {
        var out = [Int](repeating: 0, count: dates.count)
        let owe = debts.filter { $0.owe && $0.isLive }
        guard !owe.isEmpty, !dates.isEmpty else { return out.map(Money.toMajor) }
        let ids = Set(owe.map(\.id))
        var pays: [String: [(date: String, amount: Double)]] = [:]
        for t in txs where t.isLive {
            guard let id = t.debtId, ids.contains(id) else { continue }
            pays[id, default: []].append((String(t.date.prefix(10)), fx.baseAmount(t)))
        }
        for k in pays.keys { pays[k]!.sort { $0.date > $1.date } }
        for d in owe {
            let list = pays[d.id] ?? []
            let total = Money.toMinor(d.totalAmount)
            let start = String(d.startDate.prefix(10))
            var rem = Money.toMinor(d.isSettled ? 0 : max(0, Money.sub(d.totalAmount, d.paidAmount)))
            var p = 0
            for i in stride(from: dates.count - 1, through: 0, by: -1) {
                let day = dates[i]
                while p < list.count && list[p].date > day { rem += Money.toMinor(list[p].amount); p += 1 }
                if start <= day { out[i] += min(total, max(0, rem)) }
            }
        }
        return out.map(Money.toMajor)
    }

    /// Grafiğin tarihleri: son `months` ayın ay sonları + bugün; eskiden yeniye.
    public static func sampleDates(months: Int = 12, today: String = DateUtil.today()) -> [String] {
        guard let t = DateUtil.parseDay(today) else { return [] }
        var dates: [String] = []
        var my = MonthYear.current(t)
        for _ in 0..<months {
            my = my.previous
            dates.insert(DateUtil.monthRange(my).to, at: 0)
        }
        dates.append(today)
        return dates
    }

    /// Ay sonu noktaları + bugün — web NetWorthChart dailyData ile BİREBİR aynı kural:
    ///  1. Nakit: bugünkü hesap bakiyelerinden (arşiv hariç, canlı kur) geriye;
    ///     o tarihten sonra (bugüne kadar) olan her işlemin TRY etkisi geri alınır
    ///     (Calc.scopeDelta — web netWorthDelta: gelir +, gider −, hesaplar arası
    ///     transfer etkisiz, hedefsiz transfer = borç ödemesi −, mutabakat dahil).
    ///     Kuru bilinmeyen döviz hesabı net varlıkta yok; onun hareketleri de kapsam dışı.
    ///  2. Yatırım: o günün sonundaki miktar × o GÜNÜN fiyatı (`histories`;
    ///     seri yoksa canlı fiyat). Canlı fiyatı HİÇ bilinmeyen varlık başlıkta
    ///     olduğu gibi seriden de çıkar (geçmişten fiyatlanırsa sahte düşüş çizerdi).
    ///  3. Borç yükü o günkü kalan.
    public static func monthly(accounts: [Account], balances: [String: Double], transactions: [Transaction],
                               investments: [InvestmentTransaction], prices: PriceBook, debts: [Debt], fx: FX,
                               histories: [String: [PricePoint]] = [:],
                               months: Int = 12, today: String = DateUtil.today()) -> [(date: String, value: Double)] {
        values(dates: sampleDates(months: months, today: today), accounts: accounts, balances: balances,
               transactions: transactions, investments: investments, prices: prices, debts: debts, fx: fx,
               histories: histories, today: today)
    }

    /// İlk kaydın günü (işlem ya da yatırım; gelecek tarihliler hariç)
    public static func firstDay(_ transactions: [Transaction], _ investments: [InvestmentTransaction],
                                today: String = DateUtil.today()) -> String? {
        var first: String?
        for t in transactions where t.isLive {
            let d = String(t.date.prefix(10))
            if d <= today, first.map({ d < $0 }) ?? true { first = d }
        }
        for i in investments where i.isLive {
            let d = String(i.date.prefix(10))
            if d <= today, first.map({ d < $0 }) ?? true { first = d }
        }
        return first
    }

    /// "Tüm zamanlar" tarihleri (web varsayılan aralığı): ilk kayıttan bugüne.
    /// Web gün gün çizer; telefonda nokta sayısı sınırlı tutulur:
    /// ≤ 62 gün günlük, ≤ 400 gün haftalık, daha uzunsa ay sonları. Hep bugünle biter.
    public static func allTimeDates(first: String?, today: String = DateUtil.today()) -> [String] {
        guard let first, first < today, let a = DateUtil.parseDay(first), let b = DateUtil.parseDay(today) else {
            return sampleDates(months: 1, today: today)
        }
        let span = Int((b.timeIntervalSince(a) / 86_400).rounded())
        var dates: [String] = []
        if span <= 400 {
            let step = span <= 62 ? 1 : 7
            var d = first
            while d < today { dates.append(d); d = TRHolidays.addDaysIso(d, step) }
        } else {
            dates.append(first)
            var my = MonthYear.current(a)
            let end = MonthYear.current(b)
            while my != end {
                let e = DateUtil.monthRange(my).to
                if e > first { dates.append(e) }
                my = my.next
            }
        }
        dates.append(today)
        return dates
    }

    /// Tüm zamanlar serisi; baştaki düz kısım web gibi kırpılır (son düz nokta kalır).
    public static func allTime(accounts: [Account], balances: [String: Double], transactions: [Transaction],
                               investments: [InvestmentTransaction], prices: PriceBook, debts: [Debt], fx: FX,
                               histories: [String: [PricePoint]] = [:],
                               today: String = DateUtil.today()) -> [(date: String, value: Double)] {
        let dates = allTimeDates(first: firstDay(transactions, investments, today: today), today: today)
        let pts = values(dates: dates, accounts: accounts, balances: balances, transactions: transactions,
                         investments: investments, prices: prices, debts: debts, fx: fx, histories: histories, today: today)
        var start = 0
        while start < pts.count - 1 && pts[start + 1].value == pts[start].value { start += 1 }
        return start > 0 && pts.count - start >= 2 ? Array(pts[start...]) : pts
    }

    static func values(dates: [String], accounts: [Account], balances: [String: Double], transactions: [Transaction],
                       investments: [InvestmentTransaction], prices: PriceBook, debts: [Debt], fx: FX,
                       histories: [String: [PricePoint]], today: String) -> [(date: String, value: Double)] {
        guard !dates.isEmpty else { return [] }

        // 1. Nakit
        let cashNow = Money.toMinor(Calc.netWorth(accounts, balances: balances, fx: fx))
        var netByDay: [String: Int] = [:]
        // Kapsam: Calc.netWorth'ün saydığı hesaplar (kuru bilinmeyen döviz hesabı hariç)
        let unvalued = Set(accounts.filter { fx.rate($0.currency) == nil }.map(\.id))
        let inScope: (String) -> Bool = { !unvalued.contains($0) }
        // web excludeFuture: gelecek tarihli ve onay bekleyen işlemler bakiyede yok
        for tx in transactions where tx.isLive && Calc.isPosted(tx, asOf: today) {
            guard let delta = Calc.scopeDelta(tx, amountTry: fx.baseAmount(tx), inScope: inScope) else { continue }
            // Kuruş, işaretten bağımsız aynı yuvarlama (eski gelir +/gider − ile birebir)
            let minor = delta < 0 ? -Money.toMinor(-delta) : Money.toMinor(delta)
            netByDay[String(tx.date.prefix(10)), default: 0] += minor
        }
        let netDays = netByDay.sorted { $0.key < $1.key }

        // 2. Yatırım: gün bazında miktar değişimi (gelecek tarihliler hariç)
        var qtyByDay: [String: [String: Double]] = [:]
        for inv in investments where inv.isLive {
            let day = String(inv.date.prefix(10))
            guard day <= today, prices.price(inv.asset) > 0 else { continue }
            qtyByDay[day, default: [:]][inv.asset, default: 0] += inv.type == "buy" ? inv.quantity : -inv.quantity
        }
        let qtyDays = qtyByDay.keys.sorted()
        let priceAt = PriceHistory.resolver(histories: histories) { prices.price($0) }

        let burdens = debtBurdenSeries(debts, transactions, dates: dates, fx: fx)
        /* Kredi kartının vadesi gelmemiş taksitleri de borç sayılır (kullanıcı
           talebi, 15 Ara 2026 — web #269). Sabit tutar düşülmez: her gün O GÜNÜN
           taksit yükü çıkarılır, yoksa taksitin vadesi geldiği gün bakiye düşer
           ama yük sabit kalır ve grafikte sahte bir düşüş görünürdü. Son nokta
           böylece başlıktaki net varlıkla birebir aynı olur. */
        let pendings = Calc.pendingInstallmentSeries(accounts, transactions, dates: dates, fx: fx, today: today)
        var qty: [String: Double] = [:]
        var qi = 0
        return dates.enumerated().map { i, day in
            // Miktar: o günün sonuna kadar (web: aşırı satış negatife düşürmez)
            while qi < qtyDays.count && qtyDays[qi] <= day {
                for (a, dq) in qtyByDay[qtyDays[qi]]! { qty[a] = max(0, (qty[a] ?? 0) + dq) }
                qi += 1
            }
            var invest = 0.0
            for (a, q) in qty where q != 0 { invest += q * priceAt(a, day) }
            var after = 0
            for (d, m) in netDays where d > day { after += m }
            let cash = cashNow - after
            let value = cash + Money.toMinor(invest) - Money.toMinor(burdens[i]) - Money.toMinor(pendings[i])
            return (day, Money.toMajor(value))
        }
    }
}
