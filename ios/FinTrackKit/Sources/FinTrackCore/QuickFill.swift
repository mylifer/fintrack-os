import Foundation

/// "Tek cümleyle yaz" alanının formu doldurma kuralı (web quick-fill.ts). Cümle her
/// tuşta yeniden okunur; form alanı ancak son dolduran cümleyse (ya da hiç
/// dokunulmadıysa) değişir — kullanıcının elle seçtiği değer ezilmez.
public struct QuickFill: Equatable, Sendable {
    public var type: TransactionType
    public var amountText: String
    /// "yyyy-MM-dd"
    public var day: String
    public var accountId: String?
    public var toAccountId: String?
    public var description: String
    public var categoryId: String?
    public var familyMemberId: String?
    public var recipientId: String?
    /// 1 = tek çekim
    public var installments: Int

    public init(_ d: TransactionDraft, installments: Int = 1) {
        type = d.type
        amountText = d.amountText
        day = DateUtil.day(d.date)
        accountId = d.accountId
        toAccountId = d.toAccountId
        description = d.description
        categoryId = d.categoryId
        familyMemberId = d.familyMemberId
        recipientId = d.recipientId
        self.installments = installments
    }

    public func write(to d: inout TransactionDraft) {
        d.type = type
        d.amountText = amountText
        if DateUtil.day(d.date) != day, let date = DateUtil.parseDay(day) { d.date = date }
        d.accountId = accountId
        d.toAccountId = toAccountId
        d.description = description
        d.categoryId = categoryId
        d.familyMemberId = familyMemberId
        d.recipientId = recipientId
    }

    /// `self`: formun şu anki hâli, `last`: cümlenin formda bıraktığı son hâl. Ondan
    /// farklı olan alanı kullanıcı değiştirmiştir, `next` onu ezmez.
    public func merged(last: QuickFill, next: QuickFill) -> QuickFill {
        var out = self
        func take<T: Equatable>(_ k: WritableKeyPath<QuickFill, T>) {
            if self[keyPath: k] == last[keyPath: k] { out[keyPath: k] = next[keyPath: k] }
        }
        take(\.type); take(\.amountText); take(\.day); take(\.accountId); take(\.toAccountId); take(\.description)
        take(\.categoryId); take(\.familyMemberId); take(\.recipientId); take(\.installments)
        return out
    }

    /// Cümle dışında gereken her şey: hesaplar, geçmiş ve kişiler.
    public struct Context: Sendable {
        public var accounts: [Account]
        public var categories: [Category]
        /// Etkin alanın seçilebilir kişileri
        public var people: [Person]
        public var index: Suggestions.Index
        public init(accounts: [Account], categories: [Category], people: [Person], index: Suggestions.Index) {
            self.accounts = accounts; self.categories = categories; self.people = people; self.index = index
        }

        public func parse(_ text: String, today: String = DateUtil.today()) -> QuickEntry {
            let recipients = people.filter { $0.role == .recipient }.map { QuickEntry.fold($0.name) }
            return QuickEntry.parse(text, accounts: accounts.map { .init(id: $0.id, name: $0.name, currency: $0.currency) },
                                    today: today, places: index.places.union(recipients))
        }
    }

    /// Cümlenin tutarı seçili hesabın para birimiyle uyuşmuyorsa tutar yazılmaz.
    static func clashes(_ e: QuickEntry, _ account: Account?) -> Bool {
        e.currency != nil && account != nil && e.currency != account?.currency
    }

    public static func hint(_ e: QuickEntry, account: Account?) -> String? {
        if clashes(e, account), let c = e.currency, let a = account?.currency {
            return "Cümledeki tutar \(c.symbol), seçili hesap \(a.symbol). Doğru hesabı seçip tutarı kendin yaz."
        }
        return e.ambiguous.map { "“\($0)” birden çok hesabına uyuyor. Hesabı aşağıdan seç." }
    }

    /// Ayrıştırılan cümle + geçmiş → doldurulacak alanlar. Cümlede olmayan alan `base`'teki gibi kalır.
    public static func build(_ e: QuickEntry, base: QuickFill, _ ctx: Context) -> QuickFill {
        let known = e.description.isEmpty ? nil : ctx.index.known(e.description)
        let type = e.type ?? known?.type ?? base.type
        let item = known?.type == type ? known : nil
        var out = base
        out.type = type
        if let d = known?.description ?? (e.description.isEmpty ? nil : e.description) { out.description = d }
        if let day = e.date { out.day = day }
        if let a = e.accountId { out.accountId = a }
        if type == .transfer {
            out.toAccountId = e.toAccountId ?? base.toAccountId
            // "Nakit'e 500": kaynak son kullanılan hesaptır, hedefle aynıysa boş bırakılır
            if e.accountId == nil, out.accountId == out.toAccountId { out.accountId = nil }
            if out.toAccountId == out.accountId { out.toAccountId = nil }
            out.categoryId = nil
        } else {
            out.toAccountId = nil
            let scope: CategoryScope = type == .income ? .income : .expense
            func usable(_ id: String?) -> String? {
                ctx.categories.contains { $0.id == id && $0.scope == scope && !$0.isArchived } ? id : nil
            }
            func person(_ id: String?, _ role: Person.Role) -> String? {
                ctx.people.contains { $0.id == id && $0.role == role } ? id : nil
            }
            out.categoryId = usable(item?.categoryId) ?? usable(ctx.index.exactCategory(out.description, type: type)) ?? base.categoryId
            out.familyMemberId = person(item?.familyMemberId, .familyMember) ?? base.familyMemberId
            let named = QuickEntry.fold(out.description)
            out.recipientId = person(item?.recipientId, .recipient)
                ?? ctx.people.first { $0.role == .recipient && !named.isEmpty && QuickEntry.fold($0.name) == named }?.id
                ?? base.recipientId
        }
        if let amount = e.amount, !clashes(e, ctx.accounts.first { $0.id == out.accountId }) {
            out.amountText = Fmt.amountInput(e.refund ? -amount : amount)
        }
        out.installments = type == .expense ? e.installments ?? base.installments : 1
        return out
    }
}
