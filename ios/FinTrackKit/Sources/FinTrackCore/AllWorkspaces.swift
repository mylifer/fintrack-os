import Foundation

/* ── "Tüm alanlar" birleşik görünümü — web src/lib/all-workspaces.ts karşılığı ──
   Alan menüsünde "Tüm alanlar" seçilince AppModel bütün alanların satırlarını
   gösterir; bu modül onları tek bir alanmış gibi okunur hâle getirir. Sonuç
   YALNIZ bellekte yaşar: görünüm salt okunurdur (AppModel write/writeUnit),
   bu satırlar hiçbir zaman yazılmaz.

   1. Alanlar arası transfer çifti (kaynakta 'expense', hedefte 'income')
      sıradan bir transfere (tek satır, accountId → toAccountId) çevrilir:
      liste tek satır gösterir, bakiyeler aynı kalır, akışa girmez.
   2. Aynı türde, aynı üst kategori altında, aynı adı taşıyan kategoriler
      birleşir; kalan kategori sıradaki ilk alanınkidir (varsayılan alan önce).
─────────────────────────────────────────────────────────────────────────── */

public enum AllWorkspaces {
    /// Alan menüsündeki "Tüm alanlar" seçiminin kimliği (web ALL_WORKSPACES ile aynı).
    /// Alan kimlikleri UUID olduğu için gerçek bir alanla çakışmaz.
    public static let id = "all-workspaces"

    public static let readOnlyMessage =
        "Tüm alanlar görünümü salt okunur — değişiklik kaydedilmedi. Kayıt eklemek ya da düzenlemek için alan menüsünden bir alan seç."

    /// Alanlar arası transfer çiftlerini tek transfer satırına çevirir. Tanınmayan
    /// (eksik/bozuk) kümeler ve hedef alandaki borç ödemesi bacağı olduğu gibi kalır.
    public static func mergeTransfers(_ txs: [Transaction]) -> [Transaction] {
        var groups: [String: [Transaction]] = [:]
        for t in txs {
            if let link = t.workspaceTransferId { groups[link, default: []].append(t) }
        }
        guard !groups.isEmpty else { return txs }

        var replaced: [String: Transaction] = [:]
        var dropped = Set<String>()
        for group in groups.values {
            let outs = group.filter { $0.type == .expense && $0.debtId == nil }
            let ins = group.filter { $0.type == .income && $0.debtId == nil }
            let pays = group.filter { $0.type == .transfer && $0.debtId != nil }
            // web classifyCrossWsLegs ile aynı kural: beklenmeyen küme tanınmaz
            guard outs.count == 1, ins.count == 1, pays.count <= 1,
                  outs.count + ins.count + pays.count == group.count else { continue }
            let out = outs[0], inc = ins[0]
            guard out.workspaceId != inc.workspaceId else { continue }
            if let p = pays.first, p.workspaceId != inc.workspaceId { continue }

            var raw = out.raw
            raw["type"] = .string(TransactionType.transfer.rawValue)
            raw["toAccountId"] = .string(inc.accountId)
            raw["categoryId"] = .null
            raw["categorySplits"] = .null
            raw["workspaceTransferId"] = .null
            raw["peerWorkspaceId"] = .null
            replaced[out.id] = Transaction(raw: raw)
            dropped.insert(inc.id)
        }
        return txs.compactMap { t in dropped.contains(t.id) ? nil : (replaced[t.id] ?? t) }
    }

    /// Aynı türde, aynı üst kategori altında, aynı adlı kategorileri birleştirir.
    /// `order`: alanların sırası (öndekinin kategorisi kalır); `defaultWorkspaceId`:
    /// workspaceId'siz (eski) satırların alanı. `alias`: birleşen → kalan kimlik.
    public static func mergeCategories(_ categories: [Category], order: [String], defaultWorkspaceId: String?)
        -> (categories: [Category], alias: [String: String]) {
        let byId = Dictionary(categories.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var keys: [String: String] = [:]
        func key(_ c: Category, _ seen: Set<String> = []) -> String {
            if let k = keys[c.id] { return k }
            var parentKey = ""
            if let pid = c.parentId, let p = byId[pid], !seen.contains(p.id) {
                parentKey = key(p, seen.union([c.id]))
            }
            let name = c.name.trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased(with: Locale(identifier: "tr_TR"))
            let k = "\(c.scope.rawValue)|\(parentKey)|\(name)"
            keys[c.id] = k
            return k
        }
        func rank(_ c: Category) -> Int {
            order.firstIndex(of: c.workspaceId ?? defaultWorkspaceId ?? "") ?? order.count
        }

        var keep: [String: Category] = [:]
        for c in categories {
            let k = key(c)
            if let cur = keep[k], rank(cur) <= rank(c) { continue }
            keep[k] = c
        }
        var alias: [String: String] = [:]
        for c in categories {
            if let k = keep[key(c)], k.id != c.id { alias[c.id] = k.id }
        }
        let kept = Set(keep.values.map(\.id))
        let merged = categories.filter { kept.contains($0.id) }.map { c -> Category in
            guard let pid = c.parentId, let to = alias[pid] else { return c }
            var raw = c.raw
            raw["parentId"] = .string(to)
            return Category(raw: raw)
        }
        return (merged, alias)
    }

    /// İşlemlerin kategori bağlarını (tekli ve çoklu pay) birleşmiş kategorilere yönlendirir.
    public static func remapCategories(_ txs: [Transaction], alias: [String: String]) -> [Transaction] {
        guard !alias.isEmpty else { return txs }
        return txs.map { t in
            let cat = t.categoryId.flatMap { alias[$0] }
            let splitsHit = t.categorySplits?.contains { alias[$0.categoryId] != nil } ?? false
            guard cat != nil || splitsHit else { return t }
            var raw = t.raw
            if let cat { raw["categoryId"] = .string(cat) }
            if splitsHit, let splits = raw["categorySplits"]?.array {
                raw["categorySplits"] = .array(splits.map { v in
                    guard var o = v.object, let c = o.str("categoryId"), let to = alias[c] else { return v }
                    o["categoryId"] = .string(to)
                    return .object(o)
                })
            }
            return Transaction(raw: raw)
        }
    }

    /// Tekrarlayan kayıtların kategori bağını yönlendirir.
    public static func remapCategories(_ rows: [RecurringTransaction], alias: [String: String]) -> [RecurringTransaction] {
        guard !alias.isEmpty else { return rows }
        return rows.map { r in
            guard let c = r.categoryId, let to = alias[c] else { return r }
            var raw = r.raw
            raw["categoryId"] = .string(to)
            return RecurringTransaction(raw: raw)
        }
    }
}
