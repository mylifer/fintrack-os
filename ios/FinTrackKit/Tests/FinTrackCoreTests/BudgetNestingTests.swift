import Testing
@testable import FinTrackCore

/* Web denetimi 10 Ara 2026 "Para" #8 — calculations.ts topLevelBudgets ile aynı:
   iç içe bütçeler (Yemek ⊃ Restoran) özet toplamında bir kez sayılır. */

@Suite("bütçe özeti — iç içe bütçeler")
struct BudgetNestingTests {
    let cats = [cat("yemek"), cat("restoran", parent: "yemek"), cat("ulasim")]

    @Test func childBudgetInsideParentDropsFromSummary() {
        let bs = [budget(["id": "y", "categoryId": "yemek"]), budget(["id": "r", "categoryId": "restoran"]),
                  budget(["id": "u", "categoryId": "ulasim"])]
        #expect(Calc.topLevelBudgets(bs, categories: cats).map(\.id) == ["y", "u"])
    }

    @Test func sameCategoryTwiceKeepsFirst() {
        let bs = [budget(["id": "u1", "categoryId": "ulasim"]), budget(["id": "u2", "categoryId": "ulasim"])]
        #expect(Calc.topLevelBudgets(bs, categories: cats).map(\.id) == ["u1"])
    }

    @Test func partialOverlapStays() {
        // Restoran + Ulaşım bütçesinin yalnız bir kategorisi Yemek'in içinde → ikisi de kalır
        let bs = [budget(["id": "y", "categoryId": "yemek"]),
                  budget(["id": "m", "categoryId": "[\"restoran\",\"ulasim\"]"])]
        #expect(Calc.topLevelBudgets(bs, categories: cats).map(\.id) == ["y", "m"])
    }

    @Test func summarySpendCountedOnce() {
        let my = MonthYear(month: 1, year: 2026)
        let txs = [tx(["id": "t", "amount": 1000, "categoryId": "restoran", "date": "2026-01-10"])]
        let states = [budget(["id": "y", "categoryId": "yemek", "amount": 3000]),
                      budget(["id": "r", "categoryId": "restoran", "amount": 1500])]
            .map { Calc.enrichBudget($0, txs, my, categories: cats, fx: FX(), asOf: "2026-12-31") }
        // Her bütçe kendi kartında 1.000 ₺ gösterir…
        #expect(states.map(\.spent) == [1000, 1000])
        // …ama özet 2.000 değil 1.000 ₺ harcanmış der; limit de üst bütçeninki
        let top = Calc.topLevelBudgetStates(states, categories: cats)
        #expect(Money.sum(top) { $0.spent } == 1000)
        #expect(Money.sum(top) { $0.limit } == 3000)
    }
}
