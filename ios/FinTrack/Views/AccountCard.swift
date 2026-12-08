import SwiftUI
import UIKit
import FinTrackCore
import FinTrackData

/// Kart şeridinin ölçüleri (web MobileDashboard: h-44, rounded-3xl, w-[85%])
enum CardMetrics {
    static let height: CGFloat = 176
    static let radius: CGFloat = 24
    static let widthRatio: CGFloat = 0.85
}

extension AccountType {
    /// Kart üzerindeki kısa tür adı (web MobileDashboard ACCOUNT_TYPE)
    var cardLabel: String {
        switch self {
        case .cash: "Nakit"
        case .checking: "Vadesiz"
        case .savings: "Vadeli"
        case .credit_card: "Kredi kartı"
        case .investment: "Yatırım"
        case .loan: "Kredi"
        }
    }
}

/// Hesabın renginde kart: üstte ad + tür, altta alt yazı ve büyük bakiye.
/// Renk banka logosundan çıkarılır (web useAccountPalette): kart ikonuyla aynı
/// tonda olsun. Logo yoksa bankanın bilinen rengi, o da yoksa hesabın rengi.
/// Ana Sayfa kart şeridinde ve hesap detayının başlığında aynı görünüm.
struct AccountCardView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(LogoPrefs.key) private var online = true
    let account: Account
    @State private var loaded: (key: String, image: UIImage)?

    var body: some View {
        let balance = model.balances[account.id] ?? account.initialBalance
        let src = AccountLogo.source(account, online: online)
        let image = src.flatMap { s in loaded?.key == s.key ? loaded?.image : AccountLogo.cachedImage(s) }
        let color = Color(hex: AccountLogo.tint(account, src: src, image: image))
        CardShell(background: LinearGradient(colors: [color, color.opacity(0.8)],
                                             startPoint: .topLeading, endPoint: .bottomTrailing)) {
            HStack(alignment: .center, spacing: 8) {
                AccountAvatar(account: account, size: 28)
                Text(account.name).font(.headline).lineLimit(1)
                Spacer(minLength: 4)
                Text(account.type.cardLabel).font(.subheadline).opacity(0.85).fixedSize()
            }
        } bottom: {
            Text(subtitle(balance)).font(.subheadline).opacity(0.85).lineLimit(1)
            Text(Fmt.currency(balance, account.currency))
                .font(.system(size: 30, weight: .bold).monospacedDigit())
                .lineLimit(1).minimumScaleFactor(0.5)
                .countUp(balance)
        }
        .accessibilityElement(children: .combine)
        .task(id: src?.key) {
            // Favicon henüz inmemişse indirilir; gelince renk logodan güncellenir
            guard let src, AccountLogo.cachedImage(src) == nil, let img = await AccountLogo.image(src) else { return }
            loaded = (src.key, img)
        }
    }

    /// Kredi kartında "Borç" / "Bakiye" + limit varsa kullanılabilir (web AccountCard)
    private func subtitle(_ balance: Double) -> String {
        guard account.type == .credit_card else { return "Bakiye" }
        var s = balance < 0 ? "Borç" : "Bakiye"
        if let limit = account.creditLimit, limit != 0 {
            s += " · kullanılabilir \(Fmt.currency(max(0, Money.add(limit, balance)), account.currency))"
        }
        return s
    }
}

/// Şeridin ilk kartı: tüm hesaplar ve net varlık (hesaplar + portföy − borç yükü).
struct TotalCardView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        CardShell(background: LinearGradient(colors: [Color(hex: "#18181B"), Color(hex: "#3F3F46")],
                                             startPoint: .topLeading, endPoint: .bottomTrailing)) {
            HStack(alignment: .top) {
                Text("Toplam").font(.headline)
                Spacer()
                Text("\(model.activeAccounts.count) hesap").font(.subheadline).opacity(0.8)
            }
        } bottom: {
            Text("Net varlık").font(.subheadline).opacity(0.8)
            Text(Fmt.currency(model.netWorth))
                .font(.system(size: 30, weight: .bold).monospacedDigit())
                .lineLimit(1).minimumScaleFactor(0.5)
                .countUp(model.netWorth)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Kartların ortak kabuğu: degrade zemin, beyaz yazı, üst ve alt blok.
struct CardShell<Top: View, Bottom: View>: View {
    var background: LinearGradient
    @ViewBuilder var top: () -> Top
    @ViewBuilder var bottom: () -> Bottom

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            top()
            Spacer(minLength: 8)
            VStack(alignment: .leading, spacing: 2, content: bottom)
        }
        .foregroundStyle(.white)
        .padding(20)
        .frame(maxWidth: .infinity, minHeight: CardMetrics.height, maxHeight: CardMetrics.height, alignment: .leading)
        .background(background, in: RoundedRectangle(cornerRadius: CardMetrics.radius, style: .continuous))
    }
}
