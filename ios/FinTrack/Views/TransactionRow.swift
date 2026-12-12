import SwiftUI
import FinTrackCore
import FinTrackData

struct TransactionRow: View {
    @Environment(AppModel.self) private var model
    let t: Transaction
    /// Hesap detayında gösterilen hesap: transferin yönü buna göre işaretlenir.
    var perspectiveAccountId: String?
    /// "Onay bekliyor" kartında rozet tekrar olur; orada gizlenir.
    var showsBadge = true

    var body: some View {
        AmountRow {
            icon
        } title: {
            VStack(alignment: .leading, spacing: 2) {
                // Başlık + rozetler (web CardTxRow): İade, Tekrarlayan / Planlı, Onay bekliyor
                HStack(spacing: 6) {
                    Text(title).font(.subheadline.weight(.medium)).lineLimit(1)
                    if t.receipt != nil {
                        Image(systemName: "paperclip").font(.caption).foregroundStyle(.secondary)
                            .accessibilityLabel("Fiş ekli")
                    }
                    if isRefund { Pill(text: "İade", color: Theme.income) }
                    if showsBadge, let b = badge { Pill(text: b.0, color: b.1) }
                }
                if !meta.isEmpty {
                    Text(meta.joined(separator: " · "))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
        } trailing: {
            Text(amountText)
                .font(.subheadline.monospacedDigit().weight(.medium))
                .foregroundStyle(amountColor)
                .lineLimit(1)
        }
        .padding(.vertical, 2)
        .opacity(Calc.isPosted(t) ? 1 : 0.75)
        .accessibilityElement(children: .combine)
    }

    private var isRefund: Bool { t.type == .expense && t.amount < 0 }

    private var category: FinTrackCore.Category? { model.category(t.categoryId) }

    /// Web TxIcon sırası: transferde hedef hesabın logosu → abonelik markası →
    /// açıklamadaki bilinen marka → alıcının logosu → kategori simgesi.
    @ViewBuilder private var icon: some View {
        if t.type == .transfer {
            if let to = model.account(t.toAccountId) {
                AccountAvatar(account: to)
            } else {
                IconBadge(symbol: "arrow.left.arrow.right", color: .secondary)
            }
        } else if let b = Subscriptions.brand(forDescription: t.description),
                  let domain = Logos.subscriptionDomains[b.key] {
            LogoTile(domain: domain) { MonogramTile(name: b.name, color: Color(hex: b.colorHex)) }
        } else if let domain = Logos.brandDomain(t.description) {
            LogoTile(domain: domain) { categoryIcon }
        } else if let p = model.person(t.recipientId), let domain = Logos.personDomain(name: p.name, url: p.url) {
            LogoTile(domain: domain) { categoryIcon }
        } else {
            categoryIcon
        }
    }

    @ViewBuilder private var categoryIcon: some View {
        if let c = category {
            let i = Icons.category(c.icon)
            IconBadge(symbol: i.symbol, emoji: i.emoji, color: Color(hex: c.color))
        } else {
            IconBadge(symbol: t.type == .income ? "arrow.down.left" : "tag", color: .gray)
        }
    }

    /// Transferin yolu: "Kaynak → Hedef"
    private var transferPath: String {
        "\(model.account(t.accountId)?.name ?? "?") → \(model.account(t.toAccountId)?.name ?? "?")"
    }

    private var title: String {
        if !t.description.isEmpty { return t.description }
        if t.type == .transfer { return "Transfer" }
        return category?.name ?? t.type.label
    }

    /// Alt satır (web metaItems sırası): taksit · hesap (transferde kaynak → hedef) ·
    /// kategori · kişi. Planlı / onay bekleyende tarih en başta (gün başlığı yok).
    private var meta: [String] {
        var parts: [String] = []
        if !Calc.isPosted(t) || Calc.awaitsApproval(t) { parts.append(DateUtil.display(t.date, "d MMM")) }
        if let i = t.installIndex, let n = t.installTotal { parts.append("\(i)/\(n) taksit") }
        if t.type == .transfer {
            parts.append(transferPath)
        } else {
            if perspectiveAccountId == nil, let a = model.account(t.accountId) { parts.append(a.name) }
            if let c = category, !(t.description.isEmpty && title == c.name) {
                let n = t.categorySplits?.count ?? 0
                parts.append(n > 1 ? "\(c.name) +\(n - 1)" : c.name)
            }
            if let p = model.person(t.recipientId) { parts.append(p.name) }
            if let p = model.person(t.familyMemberId) { parts.append(p.name) }
        }
        return parts
    }

    private var badge: (String, Color)? {
        if t.plannedRecurringId != nil { return ("Tekrarlayan", Theme.planned) }
        if Calc.awaitsApproval(t) { return ("Onay bekliyor", Theme.warning) }
        if !Calc.isPosted(t) { return ("Planlı", Theme.planned) }
        return nil
    }

    /// Gelir ve iade +, gider −; transfer hesap bakış açısı yoksa işaretsiz (gelen +, giden −).
    private var sign: Double {
        switch t.type {
        case .income: 1
        case .expense: isRefund ? 1 : -1
        case .transfer:
            if let p = perspectiveAccountId { p == t.toAccountId ? 1 : -1 } else { 0 }
        }
    }

    private var amountText: String {
        sign == 0 ? Fmt.currency(abs(t.amount), t.currency) : Fmt.signed(sign * abs(t.amount), t.currency)
    }

    /// Web: gelir/iade yeşil, transfer soluk, gider metin rengi; planlı mavi
    private var amountColor: Color {
        if !Calc.isPosted(t) { return Theme.planned }
        if sign > 0 { return Theme.income }
        if t.type == .transfer && sign == 0 { return .secondary }
        return .primary
    }
}

/// Küçük rozet (web: rounded-sm bg-…/10 text-xs font-medium)
struct Pill: View {
    let text: String
    let color: Color
    var body: some View {
        Text(text)
            .font(.caption.weight(.medium))
            .foregroundStyle(color)
            .padding(.horizontal, 5).padding(.vertical, 1)
            .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            .lineLimit(1)
            .fixedSize()
    }
}
