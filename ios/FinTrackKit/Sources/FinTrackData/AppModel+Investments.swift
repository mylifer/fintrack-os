import Foundation
import FinTrackCore

// Yatırımlar

extension AppModel {
    // MARK: Yatırımlar (web investment.store)

    /// Alım / satım ekle ya da düzenle: yatırım satırı + hesaba bağlı defter satırları.
    /// `seed`: formun bir kez ürettiği kimlik tohumu (tekrar denemede aynı satırlar).
    public func saveInvestment(_ input: InvestmentTrade.Input, editing: InvestmentTransaction?,
                               seed: String = UUID().uuidString.lowercased()) async throws {
        try await UserAction.run {
            guard userId != nil else { throw ServiceError.notSignedIn }
            let acc = input.accountId.flatMap { account($0) }
            let now = Self.nowISO()
            let current = editing.flatMap { e in all.investments.first { $0.id == e.id } } ?? editing
            let ids = (0..<4).map { DeterministicID.uuid("inv:\(seed):\($0)") }
            let out = try InvestmentTrade.make(input, editing: current, account: acc, investments: investments,
                                               fundTax: fundTax, categories: categories, fx: fx,
                                               workspaceId: activeWorkspaceId, now: now, ids: ids)
            // Değişiklik başka bir satışı o gün elde olandan fazla yapıyorsa hiçbir şey yazılmaz
            let before = investments.filter(\.isLive)
            let after = before.filter { $0.id != out.investment.id } + [out.investment]
            var assets: Set<String> = [input.asset]
            if let c = current { assets.insert(c.asset) }
            if let p = InvestmentTrade.findNewOversell(before: before, after: after, assets: assets) {
                throw InvestmentTrade.TradeError.oversell(InvestmentTrade.oversellMessage(p, changedId: out.investment.id))
            }
            let stale = current.map { InvestmentTrade.linkedLedgerIds($0, in: all.transactions) } ?? []
            let isNewAsset = !all.investments.contains { $0.isLive && $0.asset == input.asset }
            try await batched {
                try await write(out.investment, in: \.investments)
                for id in stale where !out.ledger.contains(where: { $0.id == id }) {
                    if let t = all.transactions.first(where: { $0.id == id && $0.isLive }) {
                        await writeFollowUp(t.tombstoned(at: now), in: \.transactions)
                    }
                }
                for l in out.ledger { await writeFollowUp(l, in: \.transactions) }
            }
            var from = out.investment
            if let c = current, InvestmentTrade.isEarlier(c, than: from) { from = c }
            await resyncLaterSales(assets: assets, from: from, skipId: out.investment.id)
            if isNewAsset { Task { await refreshPrices() } }
        }
    }

    /// Değişen noktadan SONRAKİ aynı varlık satışlarının defter satırlarını yeniden
    /// hesaplar (web resyncLaterSales): alım değişince satışın maliyeti ve K/Z'si de
    /// değişir. Tetikleyen düzenlemenin parçası; hata asıl kaydı geri almaz.
    private func resyncLaterSales(assets: Set<String>, from: InvestmentTransaction, skipId: String) async {
        let now = Self.nowISO()
        let ctx = InvestmentTrade.SellResyncContext(
            investments: investments, ledger: all.transactions, fx: fx, fundTax: fundTax,
            categories: categories, newId: { UUID().uuidString.lowercased() }, now: now)
        let fixes = InvestmentTrade.laterSaleFixes(assets: assets, fromDate: from.date,
                                                   fromCreatedAt: from.createdAt, skipId: skipId, ctx)
        for f in fixes {
            var unit: [UnitRow] = []
            for c in f.changes {
                switch c {
                case .patch(_, let after): unit.append(unitRow(after, in: \.transactions))
                case .create(let row): unit.append(unitRow(row, in: \.transactions))
                case .delete(let row): unit.append(unitRow(row.tombstoned(at: now), in: \.transactions))
                }
            }
            if !f.linkPatch.isEmpty {
                var raw = f.sale.raw
                for (k, v) in f.linkPatch { raw[k] = v }
                unit.append(unitRow(InvestmentTransaction(raw: raw), in: \.investments))
            }
            do { try await batched { try await writeUnit(unit) } } catch {
                // Asıl kayıt yazıldı; bu satış Ayarlar'daki onarımla ya da sonraki düzenlemede düzelir
                continue
            }
        }
    }

    /// Yatırım işlemini ve bağlı defter satırlarını sil (web removeTransaction).
    public func deleteInvestment(_ t: InvestmentTransaction) async throws {
        try await UserAction.run {
            guard userId != nil else { throw ServiceError.notSignedIn }
            let now = Self.nowISO()
            let current = all.investments.first { $0.id == t.id } ?? t
            let before = investments.filter(\.isLive)
            if let p = InvestmentTrade.findNewOversell(before: before, after: before.filter { $0.id != current.id },
                                                       assets: [current.asset]) {
                throw InvestmentTrade.TradeError.oversell(InvestmentTrade.oversellMessage(p, changedId: current.id))
            }
            let ledger = InvestmentTrade.linkedLedgerIds(current, in: all.transactions)
            try await batched {
                try await write(current.tombstoned(at: now), in: \.investments)
                for id in ledger {
                    if let row = all.transactions.first(where: { $0.id == id && $0.isLive }) {
                        await writeFollowUp(row.tombstoned(at: now), in: \.transactions)
                    }
                }
            }
            await resyncLaterSales(assets: [current.asset], from: current, skipId: current.id)
        }
    }

    /// Bir varlığın işlemleri (yeni → eski)
    public func investmentTransactions(_ asset: String) -> [InvestmentTransaction] {
        investments.filter { $0.asset == asset }
            .sorted { $0.date != $1.date ? $0.date > $1.date : $0.createdAt > $1.createdAt }
    }
}
