import SwiftUI
import FinTrackCore
import FinTrackData

/// Yatırımlarda bir grubun (Altın, Döviz, Fonlar …) toplam sayfası: tüm türlerin
/// birlikte değeri, zaman içinde değer grafiği (net varlık grafiği gibi tek çizgi),
/// altında gram karşılığı, altta türler (her biri kendi detayına gider).
/// Kullanıcı seçimi A (11 Ara 2026, yalnız iOS).
struct InvestmentGroupView: View {
    @Environment(AppModel.self) private var model
    let kind: AssetKind

    private var holdings: [Holding] {
        model.holdings.filter { $0.kind == kind }.sorted { $0.currentValue > $1.currentValue }
    }
    private var priced: [Holding] { holdings.filter(\.hasPrice) }
    private var value: Double { Money.sum(priced) { $0.currentValue } }
    private var cost: Double { Money.sum(priced) { $0.totalCost } }
    private var pnl: Double { Money.sub(value, cost) }
    private var groupAssets: [String] { InvestmentGroup.assets(model.investments, kind: kind) }

    var body: some View {
        List {
            Section { header }
            Section { InvestmentHistoryCard(assets: Set(groupAssets)) }
            Section {
                ForEach(holdings, id: \.asset) { h in
                    NavigationLink(value: InvestmentAssetRoute(asset: h.asset)) {
                        HoldingRow(h: h, weight: value > 0 && h.hasPrice ? h.currentValue / value * 100 : nil)
                    }
                }
            } header: {
                Text("Türler")
            } footer: {
                if kind == .gold, holdings.contains(where: { $0.asset != "GOLD_GRAM" }) {
                    Text("Gram karşılığı: çeyrek, yarım, tam ve diğer ziynetler gram ağırlığıyla (22 ayar) çevrilir.")
                }
            }
        }
        .homeList()
        .navigationTitle(kind.label)
        .navigationBarTitleDisplayMode(.inline)
    }

    // MARK: Özet

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Tüm \(kind.label.lowercased(with: Locale(identifier: "tr_TR"))) · \(holdings.count) tür")
                .font(.caption.weight(.medium)).foregroundStyle(.secondary)
            Text(Fmt.currency(value))
                .font(.largeTitle.weight(.bold).monospacedDigit())
                .lineLimit(1).minimumScaleFactor(0.6)
            if cost > 0 {
                Text("\(Fmt.signed(pnl)) \(percent(pnl, of: cost)) toplam")
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(pnl >= 0 ? Theme.income : Theme.expense)
            }
            if let grams = InvestmentGroup.goldGrams(holdings), grams > 0 {
                HStack(spacing: 16) {
                    stat("Gram karşılığı", "\(grams.formatted(.number.precision(.fractionLength(0...2)).locale(Locale(identifier: "tr_TR")))) gr")
                    if cost > 0 { stat("Ort. maliyet", "\(Fmt.currency(cost / grams)) / gr") }
                }
                .padding(.top, 4)
            } else if cost > 0 {
                stat("Toplam maliyet", Fmt.currency(cost)).padding(.top, 4)
            }
            if holdings.count != priced.count {
                Text("Fiyatı alınamayan türler toplama katılmadı.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit())
        }
    }
}

/// Yatırımlarda grup sayfası (kökte kayıtlı, InvestmentAssetRoute gibi)
struct InvestmentGroupRoute: Hashable {
    var kind: AssetKind
}
