import Testing
@testable import FinTrackCore

/* Web src/lib/utils/recurring-settle.test.ts ile aynı girdiler ve sonuçlar. */

private func tpl(_ o: JSONObject = [:]) -> RecurringTransaction {
    var raw: JSONObject = ["id": "r1", "name": "Muhasebe ücreti", "description": "Muhasebe ücreti", "amount": 5000,
                           "startDate": "2026-01-05", "nextDueDate": "2026-10-05"]
    for (k, v) in o { raw[k] = v }
    return rec(raw)
}

private func pay(_ id: String, _ o: JSONObject = [:]) -> Transaction {
    var raw: JSONObject = ["id": .string(id), "amount": 5000, "date": "2026-12-11"]
    for (k, v) in o { raw[k] = v }
    return tx(raw)
}

private func run(_ r: [RecurringTransaction], _ t: [Transaction], _ day: String = "2026-12-22") -> [String] {
    let s = RecurringSettle.settle(r, transactions: t, asOf: day)
    return s.recurring.map { "\($0.nextDueDate) \(s.periods[$0.id] ?? 0)" }
}

@Suite("tekrarlayanın ödenmiş dönemleri")
struct RecurringSettleTests {
    @Test func tekOdemeIkiDonemiKapatir() {
        #expect(run([tpl()], [pay("a", ["description": "Muhasebe ödemesi", "amount": 10000, "accountId": "b"])]) == ["2026-12-05 2"])
    }

    @Test func herAyOdeneninBekleyeniKalmaz() {
        let t = ["2026-10-06", "2026-11-04", "2026-12-11"].map { pay($0, ["date": .string($0), "description": "MUHASEBE UCRETI 2026"]) }
        #expect(run([tpl()], t) == ["2027-01-05 3"])
    }

    @Test func gecenDonemSonrakineSayilmazErkenOdemeSayilir() {
        let r = tpl(["nextDueDate": "2027-01-05"])
        #expect(run([r], [pay("a", ["description": "Muhasebe ücreti"])], "2027-01-06") == ["2027-01-05 0"])
        #expect(run([r], [pay("a", ["description": "Muhasebe ücreti", "date": "2027-01-02"])], "2027-01-03") == ["2027-02-05 1"])
    }

    @Test func ilgisizOdemeSayilmaz() {
        let open = ["2026-10-05 0"]
        #expect(run([tpl()], [pay("a", ["description": "Market alışverişi"])]) == open)
        #expect(run([tpl()], [pay("a", ["description": "Muhasebe ödemesi", "amount": 7300])]) == open)
        #expect(run([tpl()], [pay("a", ["description": "Kira ödemesi"])]) == open)
        #expect(run([tpl()], [pay("a", ["description": "Muhasebe ücreti", "type": "income"])]) == open)
        #expect(run([tpl()], [pay("a", ["description": "Muhasebe ücreti", "date": "2026-12-30"])]) == open)
    }

    @Test func zamliOdemeVeTutarTakvimi() {
        #expect(run([tpl(["nextDueDate": "2026-12-05"])], [pay("a", ["description": "Muhasebe ücreti", "amount": 6000])]) == ["2027-01-05 1"])
        let r = tpl(["nextDueDate": "2026-11-05", "amountChanges": .array([.object(["from": "2026-12", "amount": 6500])])])
        #expect(run([r], [pay("a", ["description": "Muhasebe ücreti", "amount": 11500])]) == ["2027-01-05 2"])
    }

    @Test func birOdemeTekSablonaGucluOnce() {
        let a = tpl(["id": "x", "name": "Muhasebe yazılımı", "description": "Muhasebe yazılımı", "nextDueDate": "2026-12-05"])
        let b = tpl(["id": "y", "nextDueDate": "2026-12-05"])
        #expect(run([a, b], [pay("a", ["description": "Muhasebe ücreti"])]) == ["2026-12-05 0", "2027-01-05 1"])
    }

    @Test func uretilenKayitKendiDoneminiKapatir() {
        let id = Recurrence.transactionId(templateId: "r1", date: "2026-12-05")
        let t = pay(id, ["date": "2026-12-05", "description": "Muhasebe ücreti"])
        #expect(run([tpl(["nextDueDate": "2026-11-05"])], [t]) == ["2026-11-05 0"])
        #expect(run([tpl(["nextDueDate": "2026-12-05"])], [t]) == ["2027-01-05 0"])
    }

    @Test func duraklatilmisVeBitmisSablon() {
        let t = [pay("a", ["description": "Muhasebe ücreti", "amount": 10000])]
        #expect(run([tpl(["isActive": false])], t) == ["2026-10-05 0"])
        #expect(run([tpl(["endDate": "2026-10-20"])], t) == ["2026-10-05 0"])
    }
}
