import SwiftUI
import FinTrackCore

// Rakam kartlarının ortak tipografisi. Her kartta tek bir baş değer olur, gerisi
// ona bağlı ayrıntıdır. Dört seviye, uygulama genelinde aynı:
//   1. Baş değer   — kartın asıl sorusunun cevabı (büyük, kalın)
//   2. Ara değer   — baş değeri açıklayan 2–3 değer (orta, yarı kalın)
//   3. Etiket      — değerin ne olduğu (küçük, soluk, değerin ÜSTÜNDE)
//   4. Not         — yüzde, kaynak, açıklama (en küçük, soluk)
// Etiket ile değer arasında boyut farkı belirgin olmalı; ikisi aynı boyda olunca
// göz neye bakacağını bilemiyor (kullanıcı geri bildirimi, 9 Ara 2026).

/// Kartın baş değeri: etiket, büyük tutar ve altında isteğe bağlı değişim satırı
struct KeyFigure: View {
    let label: String
    let value: Double
    var delta: MetricDelta? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
            RollingText(value: value, alignment: .leading)
                .font(.largeTitle.weight(.bold).monospacedDigit())
                .minimumScaleFactor(0.6).lineLimit(1)
            if let delta { DeltaLine(delta: delta) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// "▼ −₺2.539,44 (−%0,3) bugün" — tutar ve yüzde renkli, bağlam soluk
struct MetricDelta {
    var amount: Double
    var percent: String?
    var context: String
}

struct DeltaLine: View {
    let delta: MetricDelta

    var body: some View {
        let color = MetricTone.of(delta.amount)
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Image(systemName: delta.amount < 0 ? "arrow.down.right" : "arrow.up.right")
                .font(.caption.weight(.bold))
                .foregroundStyle(color)
            Text(Fmt.signed(delta.amount) + (delta.percent.map { " (\($0))" } ?? ""))
                .foregroundStyle(color)
            Text(delta.context).foregroundStyle(.secondary)
        }
        .font(.subheadline.weight(.semibold).monospacedDigit())
        .lineLimit(1).minimumScaleFactor(0.8)
    }
}

/// Ara değer: etiket üstte, değer altta, not en altta. Yan yana dizilenler üstten hizalanır.
struct MetricCell: View {
    let label: String
    let value: String
    var color: Color = .primary
    var note: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.footnote).foregroundStyle(.secondary)
            Text(value).font(.headline.monospacedDigit()).foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.75)
            if let note { Text(note).font(.footnote.monospacedDigit()).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}

/// Döküm satırı: solda ad ve açıklama, sağda tutar. Baş değeri oluşturan kalemler için.
struct LedgerRow: View {
    let label: String
    var detail: String? = nil
    let value: String
    var color: Color = .primary

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.body)
                if let detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 8)
            Text(value).font(.body.weight(.semibold).monospacedDigit()).foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.8)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Küçük renkli rozet: "Yıllık −%4,3"
struct MetricChip: View {
    let label: String
    let value: String
    var color: Color

    var body: some View {
        HStack(spacing: 4) {
            Text(label).fontWeight(.medium)
            Text(value).fontWeight(.bold).monospacedDigit()
        }
        .font(.footnote)
        .foregroundStyle(color)
        .padding(.horizontal, 10).padding(.vertical, 5)
        .background(color.opacity(0.14), in: Capsule())
    }
}

enum MetricTone {
    static func of(_ v: Double?) -> Color {
        guard let v else { return .secondary }
        return v > 0 ? Theme.income : v < 0 ? Theme.expense : .primary
    }
}

/// `MetricCell`in sayfa açılışında yuvarlanan tutarlı hali
struct RollingMetricCell: View {
    let label: String
    let value: Double
    var format: (Double) -> String = { Fmt.currency($0) }
    var color: Color = .primary
    var note: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.footnote).foregroundStyle(.secondary)
            RollingText(value: value, format: format, alignment: .leading)
                .font(.headline.monospacedDigit()).foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.75)
            if let note { Text(note).font(.footnote.monospacedDigit()).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }
}
