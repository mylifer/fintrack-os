import Testing
@testable import FinTrackCore

/* Web src/lib/utils/installment-anomalies.test.ts, installments.test.ts
   (scanInstallmentRounding) ve refund-installments.test.ts örnekleri. */

@Suite("veri sağlığı")
struct DataHealthTests {
    /// Verilen tutarlarla tam bir taksit grubu (1…n)
    func group(_ amounts: [Double], _ id: String = "g", total: Int? = nil) -> [Transaction] {
        amounts.indices.map { i in
            tx(["id": .string("\(id)\(i + 1)"), "amount": .number(amounts[i]), "description": "Teknosa",
                "date": .string("2026-\(i + 1 < 10 ? "0" : "")\(i + 1)-15"),
                "isInstallment": true, "installGroupId": .string(id),
                "installIndex": .number(Double(i + 1)), "installTotal": .number(Double(total ?? amounts.count))])
        }
    }

    func checks(_ txs: [Transaction]) -> [String] { DataHealth.scan(txs).map(\.id) }

    @Test func bankaKuraliTemiz() {
        #expect(checks(group(Money.splitInstallments(12000.1, 6))).isEmpty)
        #expect(checks(group([-400, -400, -400])).isEmpty)
    }

    @Test func eskiKurusKurali() {
        // 15.412,99 / 9: eski kural kalanı ilk 4 taksite dağıtır; banka hepsini 1.'ye
        let out = DataHealth.scan(group(Money.split(15412.99, 9)))
        #expect(out.map(\.id) == ["kurus:g"])
        #expect(out[0].transactionId == "g1")
    }

    @Test func iadeIsareti() {
        let out = DataHealth.scan(group([-400, 400, 400]))
        // Karışık işaretli grup taksit tutarı kontrolüne girmez
        #expect(out.map(\.id) == ["iade-isaret:g"])
        #expect(out[0].detail.contains("2 taksidi"))
    }

    @Test func sapanTaksit() {
        let out = DataHealth.scan(group([400, 1400, 400]))
        #expect(out.map(\.id) == ["taksit-tutar:g|amount"])
        #expect(out[0].detail.contains("2. taksit"))
        #expect(out[0].description == "Teknosa")
    }

    @Test func kurusPayi() {
        // 3 taksit: en çok 2 kuruş kalan olabilir; 3 kuruş fark sapmadır
        #expect(checks(group([400.02, 400, 400])).isEmpty)
        #expect(checks(group([400.03, 400, 400])) == ["taksit-tutar:g|amount"])
    }

    @Test func eksikTaksit() {
        let rows = group([500, 500, 500, 500]).filter { $0.installIndex != 3 }
        let out = DataHealth.scan(rows)
        #expect(out.map(\.id) == ["taksit-tutar:g|missing"])
        #expect(out[0].detail.contains("3. taksit eksik"))
    }

    @Test func ciftTaksit() {
        var rows = group([500, 500, 500])
        var copy = rows[1].raw
        copy["id"] = "kopya"
        rows.append(Transaction(raw: copy))
        let out = DataHealth.scan(rows)
        #expect(out.map(\.id) == ["taksit-tutar:g|duplicate"])
        #expect(out[0].detail.contains("2. taksit"))
    }

    @Test func taksitSayisiTutmuyor() {
        var rows = group([500, 500, 500])
        var raw = rows[2].raw
        raw["installTotal"] = 6
        rows[2] = Transaction(raw: raw)
        #expect(checks(rows) == ["taksit-tutar:g|count"])
    }

    @Test func silinmisSayilmaz() {
        var rows = group([500, 500, 500])
        var raw = rows[0].raw
        raw["id"] = "silinmis"; raw["amount"] = 9000; raw["deleted_at"] = "2026-02-01T00:00:00Z"
        rows.append(Transaction(raw: raw))
        #expect(checks(rows).isEmpty)
    }

    @Test func gruplarAyri() {
        #expect(checks(group([300, 300], "a") + group([300, 900], "b")) == ["taksit-tutar:b|amount"])
    }

    @Test func webdeSorunDegilDenenGosterilmez() {
        let out = DataHealth.scan(group([300, 900], "a") + group([300, 900], "b"))
        #expect(out.count == 2)
        #expect(DataHealth.visible(out, ignored: ["taksit-tutar:a|amount"]).map(\.id) == ["taksit-tutar:b|amount"])
        #expect(DataHealth.visible(out, ignored: []).count == 2)
    }
}
