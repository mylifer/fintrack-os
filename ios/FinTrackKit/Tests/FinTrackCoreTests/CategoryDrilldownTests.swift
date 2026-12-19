import Testing
@testable import FinTrackCore

/* Web src/lib/reports/report-data.test.ts — buildDrilldownSummary */

@Suite("kategori işlemleri özeti")
struct CategoryDrilldownTests {
    func only(_ id: String?) -> (String?) -> Bool { { $0 == id } }

    @Test func sayiToplamOrtalamaEnBuyuk() {
        let s = CategoryDrilldown.summary([
            tx(["id": "a", "categoryId": "c1", "amount": 10.1, "description": "Bakkal"]),
            tx(["id": "b", "categoryId": "c1", "amount": 0.2, "description": "Simit"]),
            tx(["id": "c", "categoryId": "c1", "amount": 20, "description": "Migros"]),
        ], fx: fx, matches: only("c1"))
        #expect(s.count == 3 && s.total == 30.3 && s.average == 10.1)
        #expect(s.largest?.amount == 20 && s.largest?.description == "Migros")
    }

    @Test func bolunmusIslemdeYalnizPay() {
        let s = CategoryDrilldown.summary([
            tx(["id": "a", "categoryId": "c2", "amount": 100, "description": "Karışık",
                "categorySplits": .array([.object(["categoryId": "c2", "amount": 70]), .object(["categoryId": "c1", "amount": 30])])]),
            tx(["id": "b", "categoryId": "c1", "amount": 25, "description": "Market"]),
        ], fx: fx, matches: only("c1"))
        #expect(s.count == 2 && s.total == 55 && s.average == 27.5)
        #expect(s.largest?.amount == 30 && s.largest?.description == "Karışık")
    }

    @Test func kategorisizVeBos() {
        let s = CategoryDrilldown.summary([tx(["amount": 40]), tx(["id": "y", "categoryId": "c1", "amount": 9])],
                                          fx: fx, matches: only(nil))
        #expect(s.total == 40)
        let e = CategoryDrilldown.summary([], fx: fx, matches: only("c1"))
        #expect(e.count == 0 && e.total == 0 && e.average == 0 && e.largest == nil)
    }
}
