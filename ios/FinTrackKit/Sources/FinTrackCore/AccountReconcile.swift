import Foundation

/* ── Hesap mutabakatı ────────────────────────────────────────────────────────
   Web karşılığı: src/lib/utils/account-reconcile.ts (#248, #251, #256).

   Muhasebedeki banka mutabakatının karşılığı: "şu tarih itibarıyla bakiye şu
   kadardı ve bankayla tuttu". Üç ayrı bilgi birbirine karıştırılmadan tutulur:

   1. MUTABAKAT (`ReconcileStamp`) — kullanıcının elle onayladığı an. Bakiye
      Eşitle penceresinden gelir; fark SIFIR olsa bile damga düşer (eskiden
      fark yoksa hiç iz kalmıyordu, "kontrol ettim, tutuyor" bilgisi
      kayboluyordu). Hesabın `reconciliations` sütununda saklanır (bulutta
      jsonb, migration 0041) — yani web ile iOS aynı defteri görür.
   2. SON İŞLEM — hesapta kayıtlı en geç işlem tarihi. "Aylarca bir şey
      girmedim mi, yoksa gerçekten hareket yok mu" sorusunu ayırır.
   3. KAPSAMA — webde yüklenmiş ekstrelerden türetilir. iOS'ta ekstre içe
      aktarma olmadığı için burada YOKTUR; webdeki `Coverage` karşılığı
      bilinçli olarak taşınmadı.

   Neden önemli: fark analizinde aramanın başlangıç noktası budur. Mutabakat
   30 Kasım'daysa bugün çıkan uyuşmazlık 30 Kasım SONRASINDAKİ kayıtlardan
   gelir; binlerce işlemin tamamı şüpheli olmaktan çıkar.

   Modül saftır: `Date()` yalnız çağıran `asOf` vermediyse kullanılır.
──────────────────────────────────────────────────────────────────────────── */

/// Tek bir mutabakat kaydı. Bakiye hesabın kendi para biriminde ve uygulamanın
/// işaret kuralındadır (kredi kartı borcu negatif).
public struct ReconcileStamp: Hashable, Sendable {
    /// Damganın atıldığı an (ISO 8601, saat dahil)
    public let at: String
    /// Mutabakatın geçerli olduğu tarih (yyyy-MM-dd)
    public let through: String
    /// O tarihte mutabık kalınan gerçek bakiye
    public let balance: Double
    /// Gerçek − uygulama farkı. 0 ise kayıt yalnız "kontrol ettim, tutuyor"dur.
    public let diff: Double

    public init(at: String, through: String, balance: Double, diff: Double) {
        self.at = at
        self.through = through
        self.balance = balance
        self.diff = diff
    }

    init?(raw: JSONObject) {
        guard let at = raw.str("at"), let through = raw.str("through"),
              let balance = raw.num("balance") else { return nil }
        self.at = at
        self.through = String(through.prefix(10))
        self.balance = balance
        self.diff = raw.num("diff") ?? 0
    }

    var json: JSONValue {
        .object(["at": .string(at), "through": .string(through),
                 "balance": .number(balance), "diff": .number(diff)])
    }
}

public enum AccountReconcile {
    /// Bu kadar günden eski mutabakat "tazeliğini yitirmiş" sayılır (ayda bir
    /// mutabakat pratiğine göre bir ay + payda).
    public static let staleDays = 45

    /// Hesapta saklanan en fazla damga: geçmiş defteri sınırsız büyümesin.
    public static let stampLimit = 24

    public enum Status: String, Sendable {
        /// hiç mutabakat yok
        case none
        /// eskimiş
        case stale
        /// taze
        case ok
    }

    public struct State: Sendable {
        /// En son mutabakat damgası
        public let stamp: ReconcileStamp?
        /// Hesaptaki en geç (gelecek tarihli olmayan) işlem tarihi
        public let lastEntry: String?
        /// "Buraya kadar doğrulanmış" noktası — fark analizi bundan sonrasına bakar
        public let verifiedThrough: String?
        /// `verifiedThrough` üstünden geçen gün; doğrulama hiç yoksa nil
        public let staleDays: Int?
        public let status: Status
    }

    /// En son (en yeni) mutabakat damgası. Liste sırasına güvenilmez: `through`
    /// en ileri olan seçilir, eşitlikte daha sonra atılan damga kazanır.
    public static func lastStamp(_ list: [ReconcileStamp]) -> ReconcileStamp? {
        var best: ReconcileStamp?
        for s in list {
            guard let b = best else { best = s; continue }
            if s.through > b.through || (s.through == b.through && s.at > b.at) { best = s }
        }
        return best
    }

    /// Yeni damgayı listeye ekler: en yenisi başta, sınır aşılırsa en eskisi
    /// düşer. Aynı `through` için ikinci damga eskisinin YERİNE geçer — aynı gün
    /// iki kez mutabakat yapınca defter aynı tarihten iki satırla şişmesin.
    public static func pushStamp(_ list: [ReconcileStamp], _ stamp: ReconcileStamp) -> [ReconcileStamp] {
        let rest = list.filter { $0.through != stamp.through }
        let sorted = ([stamp] + rest)
            .sorted { a, b in a.through == b.through ? a.at > b.at : a.through > b.through }
        return Array(sorted.prefix(stampLimit))
    }

    /// Bir damgayı defterden çıkarır. Kimlik `at` + `through` ikilisidir.
    public static func removeStamp(_ list: [ReconcileStamp], _ stamp: ReconcileStamp) -> [ReconcileStamp] {
        list.filter { !($0.at == stamp.at && $0.through == stamp.through) }
    }

    /// Bu damganın oluşturduğu düzeltme ("hayalet") işlemi — varsa.
    ///
    /// Fark sıfırsa düzeltme yoktur. Fark varsa Bakiye Eşitle penceresi
    /// mutabakat GÜNÜNE, farkın büyüklüğü kadar bir mutabakat satırı yazar;
    /// burada aynı üçlüyle (hesap + gün + tutar) geri bulunur. Tutar
    /// karşılaştırması kuruşta yapılır: ondalık toplamada kaymalar olur.
    public static func stampCorrection(_ txs: [Transaction], accountId: String,
                                       stamp: ReconcileStamp) -> Transaction? {
        guard stamp.diff != 0 else { return nil }
        let want = Money.toMinor(abs(stamp.diff))
        return txs.first { t in
            t.isLive && t.accountId == accountId && t.date.prefix(10) == stamp.through.prefix(10)
                && Calc.isReconciliation(t) && Money.toMinor(abs(t.amount)) == want
        }
    }

    /// Hesaptaki en geç işlem tarihi. Gelecek tarihli (planlanmış) kayıtlar
    /// sayılmaz: onlar "girdiğim son işlem" değil, henüz olmamış işlemdir.
    public static func lastEntryDate(_ txs: [Transaction], accountId: String,
                                     asOf: String = DateUtil.today()) -> String? {
        var best: String?
        for t in txs where t.isLive && Calc.touchesAccount(t, accountId) {
            let d = String(t.date.prefix(10))
            if d > asOf { continue }
            if best == nil || d > best! { best = d }
        }
        return best
    }

    public static func state(_ account: Account, _ txs: [Transaction],
                             asOf: String = DateUtil.today()) -> State {
        let stamp = lastStamp(account.reconciliations)
        let lastEntry = lastEntryDate(txs, accountId: account.id, asOf: asOf)
        let verified = stamp?.through
        let days = verified.map { max(0, Deposit.daysBetween($0, asOf)) }
        let status: Status = days == nil ? .none : (days! > staleDays ? .stale : .ok)
        return State(stamp: stamp, lastEntry: lastEntry, verifiedThrough: verified,
                     staleDays: days, status: status)
    }

    /// Mutabakat farkı (hesabın para biriminde, web ile aynı yuvarlama).
    public static func delta(actual: Double, balance: Double) -> Double {
        round2(actual - balance)
    }

    /// İki haneye yuvarlama — web `Math.round(x * 100) / 100` ile birebir.
    public static func round2(_ x: Double) -> Double {
        Money.jsRound(x * 100) / 100
    }
}

extension Account {
    /// Mutabakat damgaları, en yenisi başta (bkz. AccountReconcile).
    public var reconciliations: [ReconcileStamp] {
        (raw["reconciliations"]?.array ?? []).compactMap { $0.object.flatMap(ReconcileStamp.init(raw:)) }
    }

    /// Defteri değiştirmiş kopya — yazma yolu ham satırı koruduğu için
    /// webin bilmediğimiz sütunlarına dokunmaz.
    public func withReconciliations(_ list: [ReconcileStamp]) -> Account {
        var r = raw
        r["reconciliations"] = .array(list.map(\.json))
        return Account(raw: r)
    }
}
