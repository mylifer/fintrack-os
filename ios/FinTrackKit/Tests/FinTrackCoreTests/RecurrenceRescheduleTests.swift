import Foundation
import Testing
@testable import FinTrackCore

/* Web src/lib/utils/recurrence.test.ts "rescheduledNextDue" ve "resumedNextDue"
   ile AYNI girdiler (ödeme denetimi #1, #9). Biri değişirse diğeri de değişmeli. */

@Suite("tekrarlama — başlangıç düzenlemesi")
struct RecurrenceRescheduleTests {
    @Test func islenmisKiraninBaslangici1den5Ocaga_gecmisYenidenUretilmez() {
        let old = rec(["startDate": "2026-01-01", "nextDueDate": "2027-01-01", "lastGeneratedDate": "2026-12-01"])
        let next = Recurrence.rescheduledNextDue(old, newStartDate: "2026-01-05", frequency: .monthly)
        #expect(next == "2027-01-05")
        let r = rec(["startDate": "2026-01-05", "nextDueDate": .string(next)])
        #expect(Recurrence.occurrences(r, asOf: "2026-12-10").isEmpty)
    }

    @Test func baslangicIleriAlinirsaYeniBaslangictanOnceDonemKalmaz() {
        let old = rec(["startDate": "2026-01-01", "nextDueDate": "2026-06-01", "lastGeneratedDate": "2026-05-01"])
        #expect(Recurrence.rescheduledNextDue(old, newStartDate: "2026-09-10", frequency: .monthly) == "2026-09-10")
    }

    @Test func eskiSiradakiTarihYeniTakvimdeyseKorunur() {
        let old = rec(["startDate": "2026-01-15", "nextDueDate": "2026-06-15", "lastGeneratedDate": "2026-05-15"])
        #expect(Recurrence.rescheduledNextDue(old, newStartDate: "2025-11-15", frequency: .monthly) == "2026-06-15")
    }

    @Test func hicIslenmemisSablonYeniBaslangictanBaslar() {
        let old = rec(["startDate": "2026-12-01", "nextDueDate": "2026-12-01"])
        #expect(Recurrence.rescheduledNextDue(old, newStartDate: "2026-09-01", frequency: .monthly) == "2026-09-01")
    }

    @Test func yalnizAtlanmisSablonAtlananDonemleriGeriGetirmez() {
        let old = rec(["startDate": "2026-01-01", "nextDueDate": "2026-04-01"])
        #expect(Recurrence.rescheduledNextDue(old, newStartDate: "2026-01-05", frequency: .monthly) == "2026-04-05")
    }

    @Test func siklikDaDegisirseYeniSiklikla_capaYeniBaslangicinGunu() {
        let old = rec(["startDate": "2026-01-01", "nextDueDate": "2026-03-01", "lastGeneratedDate": "2026-02-01"])
        #expect(Recurrence.rescheduledNextDue(old, newStartDate: "2026-01-31", frequency: .monthly) == "2026-03-31")
        #expect(Recurrence.rescheduledNextDue(old, newStartDate: "2026-01-02", frequency: .weekly) == "2026-03-06")
    }

    @Test func yillarOnceBaslamisGunlukSablon() {
        let old = rec(["startDate": "2020-01-01", "nextDueDate": "2026-12-10", "lastGeneratedDate": "2026-12-09",
                       "frequency": "daily"])
        #expect(Recurrence.rescheduledNextDue(old, newStartDate: "2020-01-02", frequency: .daily) == "2026-12-10")
    }

    @Test func formdaBaslangicGeriAlinincaImlecGeriSarilmaz() {
        let bank = Account(raw: ["id": "b", "name": "Banka", "type": "checking", "currency": "TRY"])
        let old = rec(["startDate": "2026-01-01", "nextDueDate": "2027-01-01", "lastGeneratedDate": "2026-12-01",
                       "accountId": "b"])
        var d = RecurringDraft(editing: old)
        d.startDate = DateUtil.parseDay("2026-01-05")!
        let r = d.build(editing: old, account: bank, workspaceId: nil, now: "N")
        #expect(r.startDate == "2026-01-05")
        #expect(r.nextDueDate == "2027-01-05")
        #expect(r.lastGeneratedDate == "2026-12-01")
    }
}

@Suite("tekrarlama — duraklatılıp açılan şablon")
struct RecurrenceResumeTests {
    @Test func haziranDaDuraklatilipAralikta_acilanSablonBugundenSonrakiIlkDoneme() {
        let r = rec(["startDate": "2026-01-15", "nextDueDate": "2026-06-15"])
        #expect(Recurrence.resumedNextDue(r, asOf: "2026-12-10") == "2026-12-15")
    }

    @Test func bugunDenkGelenDonemBekleyenKalir() {
        let r = rec(["startDate": "2026-01-10", "nextDueDate": "2026-06-10"])
        #expect(Recurrence.resumedNextDue(r, asOf: "2026-12-10") == "2026-12-10")
    }

    @Test func gelecektekiSiradakiTarihDegismez() {
        let r = rec(["startDate": "2026-01-15", "nextDueDate": "2027-01-15"])
        #expect(Recurrence.resumedNextDue(r, asOf: "2026-12-10") == "2027-01-15")
    }

    @Test func aySonuCapasiKorunur() {
        let r = rec(["startDate": "2026-01-31", "nextDueDate": "2026-02-28"])
        #expect(Recurrence.resumedNextDue(r, asOf: "2026-04-02") == "2026-04-30")
    }
}
