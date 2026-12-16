import SwiftUI
import Charts
import FinTrackCore
import FinTrackData

/// İstatistikler (web /statistics): dönem toplamı ve ortalamalar, işlem
/// sayıları, en çok harcanan / gelen kategoriler ve alıcılar.
struct StatisticsView: View {
    @Environment(AppModel.self) private var model
    @AppStorage("fintrack.includeFundGain") private var includeFundGain = true   // web varsayılanı
    @State private var preset: Statistics.Preset = .allTime                               // web varsayılanı
    @State private var customFrom = Date()
    @State private var customTo = Date()
    @State private var accountId: String?

    var body: some View {
        let r = Statistics.range(preset, customFrom: DateUtil.day(customFrom), customTo: DateUtil.day(customTo),
                                 transactions: model.transactions)
        let s = Statistics.compute(reportTransactions: model.reportTransactions, from: r.from, to: r.to,
                                   accountId: accountId, categories: model.categories, people: model.people,
                                   fx: model.fx, includeFundGain: includeFundGain)
        List {
            Section {
                Picker("Dönem", selection: $preset) {
                    ForEach(Statistics.Preset.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                if preset == .custom {
                    DatePicker("Başlangıç", selection: $customFrom, displayedComponents: .date)
                    DatePicker("Bitiş", selection: $customTo, in: customFrom..., displayedComponents: .date)
                }
                Picker("Hesap", selection: $accountId) {
                    Text("Tüm hesaplar").tag(String?.none)
                    ForEach(model.activeAccounts) { Text($0.name).tag(Optional($0.id)) }
                }
                Toggle("Fon getirileri dahil", isOn: $includeFundGain)
            } footer: {
                Text("\(DateUtil.display(s.from)) – \(DateUtil.display(s.to)) · \(s.days) gün")
            }
            .environment(\.locale, Locale(identifier: "tr_TR"))

            Section("Dönem toplamı") {
                averages("Gider", s.expense, Theme.expense)
                averages("Gelir", s.income, Theme.income)
                netRow(Money.sub(s.income.total, s.expense.total))
            }

            Section("İşlem sayısı") {
                LabeledContent("Gider", value: "\(s.counts.expense)")
                LabeledContent("Gelir", value: "\(s.counts.income)")
                LabeledContent("Transfer", value: "\(s.counts.transfer)")
                if s.counts.refund > 0 { LabeledContent("İade", value: "\(s.counts.refund)") }
                LabeledContent("Toplam", value: "\(s.counts.total)").bold()
            }

            netWorthSection

            ranks("En çok harcanan kategoriler", s.topExpenseCategories)
            ranks("En çok gelir getiren kategoriler", s.topIncomeCategories)
            ranks("En çok ödeme yapılan alıcılar", s.topExpensePayees)
            ranks("En çok gelir gelen kişiler", s.topIncomePayees)
        }
        .homeList()
        .navigationTitle("İstatistikler")
        .navigationBarTitleDisplayMode(.inline)
    }

    /// Net varlık trendi (web panosu, tüm zamanlar): ilk kayıttan bugüne
    @ViewBuilder private var netWorthSection: some View {
        let pts = NetWorthHistory.allTime(accounts: model.accounts, balances: model.balances,
                                          transactions: model.transactions, investments: model.investments,
                                          prices: model.prices, debts: model.debts, fx: model.fx, histories: model.priceHistories)
        if pts.count > 1, let lo = pts.map(\.value).min(), let hi = pts.map(\.value).max() {
            Section {
                Chart {
                    ForEach(Array(pts.enumerated()), id: \.offset) { _, p in
                        if let d = DateUtil.parseDay(p.date) {
                            AreaMark(x: .value("Tarih", d), yStart: .value("Alt", lo), yEnd: .value("Net", p.value))
                                .foregroundStyle(Theme.tint.opacity(0.15))
                            LineMark(x: .value("Tarih", d), y: .value("Net", p.value))
                                .foregroundStyle(Theme.tint)
                        }
                    }
                }
                .chartYScale(domain: lo...(hi == lo ? lo + 1 : hi))
                .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) }
                .frame(height: 160)
                .environment(\.locale, Locale(identifier: "tr_TR"))
                HStack {
                    VStack(alignment: .leading) {
                        Text("En yüksek").font(.footnote).foregroundStyle(.secondary)
                        RollingText(value: hi, format: { Fmt.whole($0) }, alignment: .leading)
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                    }
                    Spacer()
                    VStack(alignment: .trailing) {
                        Text("Bugün").font(.footnote).foregroundStyle(.secondary)
                        RollingText(value: pts.last?.value ?? 0, format: { Fmt.whole($0) })
                            .font(.headline.monospacedDigit())
                    }
                }
            } header: {
                Text("Net varlık (tüm zamanlar)")
            } footer: {
                Text("Hesaplar + yatırımlar − kalan borç − kredi kartının vadesi gelmemiş taksitleri. Yatırımlar her gün o günün fiyatıyla değerlenir (web ile aynı).")
            }
        }
    }

    /// Net: gelir ve gider gibi renkli ve belirgin (soluk gri okunmuyordu)
    private func netRow(_ net: Double) -> some View {
        LabeledContent("Net") {
            Text(Fmt.signed(net))
                .font(.subheadline.bold().monospacedDigit())
                .foregroundStyle(net < 0 ? Theme.expense : Theme.income)
        }
    }

    private func averages(_ title: String, _ a: Statistics.Average, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title).font(.subheadline.bold())
                Spacer()
                RollingText(value: a.total, format: { Fmt.currency($0) }).font(.headline.monospacedDigit()).foregroundStyle(color)
            }
            HStack {
                stat("Günlük", a.daily)
                Spacer()
                stat("Aylık", a.monthly)
                Spacer()
                stat("Yıllık", a.yearly)
            }
        }
        .padding(.vertical, 2)
    }

    private func stat(_ label: String, _ v: Double) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label).font(.footnote).foregroundStyle(.secondary)
            RollingText(value: v, format: { Fmt.whole($0) }, alignment: .leading)
                .font(.subheadline.weight(.semibold).monospacedDigit())
        }
    }

    @ViewBuilder private func ranks(_ title: String, _ items: [Statistics.Rank]) -> some View {
        if !items.isEmpty {
            Section(title) {
                ForEach(items) { it in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Circle().fill(Color(hex: it.color)).frame(width: 8, height: 8)
                            Text(it.name).lineLimit(1)
                            Spacer()
                            RollingText(value: it.amount, format: { Fmt.currency($0) }).monospacedDigit()
                        }
                        ProgressView(value: min(it.pct, 100), total: 100).tint(Color(hex: it.color))
                        Text(String(format: "%%%.1f", it.pct).replacingOccurrences(of: ".", with: ","))
                            .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }
}
