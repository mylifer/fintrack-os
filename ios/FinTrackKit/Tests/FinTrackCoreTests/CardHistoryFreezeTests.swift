import Foundation
import Testing
@testable import FinTrackCore

/* Kesim günü değişince kapanmış döngüler korunur — ödeme denetimi #4. Web
   src/lib/payments/card-cycles.test.ts "freezeClosedCycles" ile AYNI girdiler.
   Kesim 24 → 10 (fark 10) yapılınca geçmiş ekstreler yeni günle kuruluyor,
   ödenmiş ekstreler "Gecikti" görünüyordu. */

@Suite("card-cycles — freezeClosedCycles")
struct FreezeClosedCyclesTests {
    let oldDays = CardDays(statementDay: 24, dueDay: 3, gapDays: 10, holidayRule: HolidayRule.none)
    let newDays = CardDays(statementDay: 10, dueDay: 20, gapDays: 10, holidayRule: HolidayRule.none)

    @Test func kesimiBugundenOncekiDongulerinEskiTarihleri_acikDonguyeDokunulmaz() {
        let frozen = CardCycles.freezeClosedCycles(oldDays, newDays, overrides: [:], fromMonth: "2026-10",
                                                   beforeClosing: "2026-12-10")
        #expect(frozen.map { $0.month } == ["2026-10", "2026-11", "2026-12"])
        #expect(frozen[1].patch == CycleOverride(statementDate: "2026-10-24", dueDate: "2026-11-03"))
        // Sabitlenmiş tarihlerle yeni kural geçmişi değiştirmez
        var merged: [String: CycleOverride] = [:]
        for f in frozen { merged[f.month] = f.patch }
        let after = CardCycles.cardCycles(newDays, overrides: merged, from: "2026-10", to: "2026-12")
        let before = CardCycles.cardCycles(oldDays, from: "2026-10", to: "2026-12")
        #expect(after.map(\.closing) == before.map(\.closing))
        #expect(after.map(\.dueDate) == before.map(\.dueDate))
        #expect(after.allSatisfy { !$0.invalid })
        // Açık döngü yeni günle kapanır
        #expect(CardCycles.cardCycle(newDays, "2027-01", override: nil, prevOverride: merged["2026-12"]).closing == "2027-01-10")
    }

    @Test func ayaOzelTarihlerZatenKorunur_kuralDegismezseYazilacakYok() {
        #expect(CardCycles.freezeClosedCycles(oldDays, oldDays, overrides: [:], fromMonth: "2026-01",
                                              beforeClosing: "2026-12-10").isEmpty)
        let custom = ["2026-11": CycleOverride(statementDate: "2026-10-22", dueDate: "2026-11-02")]
        #expect(CardCycles.freezeClosedCycles(oldDays, newDays, overrides: custom, fromMonth: "2026-11",
                                              beforeClosing: "2026-11-15").isEmpty)
    }

    @Test func kartEklenmedenOnceKapananDongulerDondurulmaz() {
        // Kart 10 Ara'da eklendi (formun varsayılan kesimi 1): 1 Ara "ekstresi" yoktu
        let formDefault = CardDays(statementDay: 1, dueDay: nil, gapDays: 10, holidayRule: HolidayRule.none)
        #expect(CardCycles.freezeClosedCycles(formDefault, newDays, overrides: [:], fromMonth: "2026-01",
                                              beforeClosing: "2026-12-10", sinceDate: "2026-12-10").isEmpty)
        // Eski kartta aynı değişiklik geçmişi korur
        #expect(!CardCycles.freezeClosedCycles(formDefault, newDays, overrides: [:], fromMonth: "2026-11",
                                               beforeClosing: "2026-12-10", sinceDate: "2026-10-01").isEmpty)
    }

    @Test func kesimGunuHicGirilmemisKartta_dondurulacakEkstreYok() {
        let unknown = CardDays(statementDay: nil, dueDay: nil, gapDays: nil, holidayRule: HolidayRule.none)
        #expect(CardCycles.freezeClosedCycles(unknown, newDays, overrides: [:], fromMonth: "2026-01",
                                              beforeClosing: "2026-12-10").isEmpty)
    }
}

@Suite("ödeme takibi — freezeCardHistory")
struct FreezeCardHistoryTests {
    let card = Account(raw: [
        "id": "c1", "name": "Kart", "type": "credit_card", "currency": "TRY", "statementDay": 24,
        "dueGapDays": 10, "holidayRule": "none", "createdAt": "2026-01-01T12:00:00.000Z",
    ])

    @Test func kesimDegisinceKapanmisEkstrelerAyKaydinaYazilir_eklenmeOncesiHaric() {
        let paidNov = PaymentOccurrence(raw: [
            "id": .string(PaymentSchedule.occurrenceIdFor(.card, "c1", "2026-11")), "targetKind": "card",
            "targetId": "c1", "month": "2026-11", "status": "paid", "paidAmount": 4_000,
            "createdAt": "2026-11-03", "updatedAt": "2026-11-03",
        ])
        let out = PaymentEdits.freezeCardHistory(card, statementDay: 10, dueGapDays: 10, holidayRule: "none",
                                                 planDay: 20, plans: [], occurrences: [paidNov],
                                                 workspaceId: "ws", now: "N", today: "2026-12-10")
        // Son 12 ay (2025-12 …); kesimi kartın eklendiği 1 Ocak'tan önce olan döngüler hariç
        #expect(out.map(\.month) == ["2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07",
                                     "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"])
        #expect(out[0].statementDate == "2026-01-24")
        #expect(out[0].dueDate == "2026-02-03")
        #expect(out[0].targetKind == "card")
        #expect(out[0].id == PaymentSchedule.occurrenceIdFor(.card, "c1", "2026-02"))
        // Var olan ay kaydı korunarak üstüne yazılır
        let nov = out.first { $0.month == "2026-11" }
        #expect(nov?.id == paidNov.id)
        #expect(nov?.status == "paid")
        #expect(nov?.statementDate == "2026-10-24")
    }

    @Test func kuralDegismezseYazilacakYok() {
        #expect(PaymentEdits.freezeCardHistory(card, statementDay: 24, dueGapDays: 10, holidayRule: "none",
                                               planDay: nil, plans: [], occurrences: [],
                                               workspaceId: nil, now: "N", today: "2026-12-10").isEmpty)
    }

    @Test func kartDegilseYazilacakYok() {
        let bank = Account(raw: ["id": "b", "name": "Banka", "type": "checking", "currency": "TRY", "statementDay": 24])
        #expect(PaymentEdits.freezeCardHistory(bank, statementDay: 10, dueGapDays: 10, holidayRule: nil,
                                               planDay: 20, plans: [], occurrences: [],
                                               workspaceId: nil, now: "N", today: "2026-12-10").isEmpty)
    }
}
