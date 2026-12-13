import Testing
@testable import FinTrackCore

/* Web src/lib/reports/period.ts ve src/lib/utils/period-compare.ts karşılığı:
   raporların hazır dönemleri ve kıyas aralığı. */
@Suite("rapor dönemleri")
struct ReportPeriodTests {
    /// 13 Aralık 2026, Pazar (hafta Pzt 7 Ara – Paz 13 Ara)
    let today = "2026-12-13"

    /// "başlangıç→bitiş"; aralık yoksa nil
    private func range(_ p: ReportPeriod.Preset, _ offset: Int = 0) -> String? {
        ReportPeriod(p, offset: offset).range(today: today).map { "\($0.from)→\($0.to)" }
    }

    @Test func hazirDonemAraliklari() {
        #expect(range(.today) == "2026-12-13→2026-12-13")
        #expect(range(.thisWeek) == "2026-12-07→2026-12-13")
        #expect(range(.thisMonth) == "2026-12-01→2026-12-31")
        #expect(range(.lastMonth) == "2026-11-01→2026-11-30")
        #expect(range(.threeMonths) == "2026-10-01→2026-12-31")
        #expect(range(.thisYear) == "2026-01-01→2026-12-31")
        #expect(range(.allTime) == nil)
    }

    @Test func gezintiCapayiKaydirir() {
        #expect(range(.today, -1) == "2026-12-12→2026-12-12")
        #expect(range(.thisWeek, -1) == "2026-11-30→2026-12-06")
        #expect(range(.thisMonth, -1) == "2026-11-01→2026-11-30")
        // "Geçen ay" bir adım geri: ekimin tamamı
        #expect(range(.lastMonth, -1) == "2026-10-01→2026-10-31")
        #expect(range(.threeMonths, -1) == "2026-09-01→2026-11-30")
        #expect(range(.thisYear, -1) == "2025-01-01→2025-12-31")
        // "Tümü" gezilemez: offset aralığı değiştirmez
        #expect(ReportPeriod(.allTime, offset: -3).range(today: today) == nil)
        #expect(ReportPeriod(.allTime).canNavigate == false)
        #expect(ReportPeriod(.thisMonth).canNavigate == true)
    }

    @Test func baslik() {
        #expect(ReportPeriod(.today).title(today: today) == "Bugün")
        #expect(ReportPeriod(.today, offset: -1).title(today: today) == "Dün")
        #expect(ReportPeriod(.thisMonth).title(today: today) == "Aralık 2026")
        #expect(ReportPeriod(.lastMonth).title(today: today) == "Kasım 2026")
        #expect(ReportPeriod(.thisYear).title(today: today) == "2026")
        #expect(ReportPeriod(.allTime).title(today: today) == "Tüm zamanlar")
        // Üç ay ve hafta aralık gösterir
        #expect(ReportPeriod(.threeMonths).title(today: today).contains("–"))
        #expect(ReportPeriod(.thisWeek).title(today: today).contains("–"))
    }

    @Test func grafikAylari() {
        // Kısa dönemlerde en az 6 ay geriye uzatılır
        let gun = ReportPeriod(.today).months(today: today)
        #expect(gun.count == ReportPeriod.minMonths)
        #expect(gun.last == MonthYear(month: 12, year: 2026))
        #expect(gun.first == MonthYear(month: 7, year: 2026))

        // Üç ay tam üç ay
        #expect(ReportPeriod(.threeMonths).months(today: today).count == ReportPeriod.minMonths)

        // Bu yıl: ocaktan aralığa 12 ay
        let yil = ReportPeriod(.thisYear).months(today: today)
        #expect(yil.count == 12 && yil.first == MonthYear(month: 1, year: 2026))

        // Tümü: tavan
        #expect(ReportPeriod(.allTime).months(today: today).count == ReportPeriod.maxMonths)

        // Geçmiş aya gidildiğinde seri o ayda biter
        #expect(ReportPeriod(.thisMonth, offset: -2).months(today: today).last == MonthYear(month: 10, year: 2026))
    }
}

@Suite("kıyas dönemi")
struct PeriodCompareTests {
    private func full(_ from: String, _ to: String) -> String {
        let r = PeriodCompare.full((from, to)); return "\(r.from)→\(r.to)"
    }
    private func prev(_ from: String, _ to: String, asOf: String) -> String {
        let r = PeriodCompare.previous((from, to), asOf: asOf); return "\(r.from)→\(r.to)"
    }

    @Test func tamAylarAyniSayidaOncekiTamAy() {
        // Aralık → Kasım (gün sayısıyla kaydırmak 1–30 Kasım yerine kayma verirdi)
        #expect(full("2026-12-01", "2026-12-31") == "2026-11-01→2026-11-30")
        // Üç ay → önceki üç ay
        #expect(full("2026-10-01", "2026-12-31") == "2026-07-01→2026-09-30")
        // Yıl → önceki yıl
        #expect(full("2026-01-01", "2026-12-31") == "2025-01-01→2025-12-31")
        // Şubat gibi kısa ay: ay sonuna oturur
        #expect(full("2026-03-01", "2026-03-31") == "2026-02-01→2026-02-28")
    }

    @Test func digerAraliklarGunSayisiyla() {
        // Bir hafta → önceki yedi gün
        #expect(full("2026-12-07", "2026-12-13") == "2026-11-30→2026-12-06")
        // Tek gün → dün
        #expect(full("2026-12-13", "2026-12-13") == "2026-12-12→2026-12-12")
    }

    @Test func surenDonemKiyasiKirpilir() {
        // Ayın 10'undayız: 1–31 Aralık ↔ 1–10 Kasım (tamamı değil)
        #expect(prev("2026-12-01", "2026-12-31", asOf: "2026-12-10") == "2026-11-01→2026-11-10")

        // Ay bittiyse kırpılmaz
        #expect(prev("2026-11-01", "2026-11-30", asOf: "2026-12-10") == "2026-10-01→2026-10-31")

        // 30 Mart'tayız: şubat ay sonunda biter (31 Şubat yok)
        #expect(prev("2026-03-01", "2026-03-31", asOf: "2026-03-30") == "2026-02-01→2026-02-28")

        // Hafta: geçen gün sayısı kadar (Pzt–Per ↔ Pzt–Per)
        #expect(prev("2026-12-07", "2026-12-13", asOf: "2026-12-10") == "2026-11-30→2026-12-03")
    }

    @Test func yuzdeDegisim() {
        #expect(PeriodCompare.pctChange(150, 100) == 50)
        #expect(PeriodCompare.pctChange(50, 100) == -50)
        #expect(PeriodCompare.pctChange(0, 0) == 0)
        #expect(PeriodCompare.pctChange(100, 0) == nil)   // "yeni"
    }
}
