import Testing
@testable import FinTrackCore

/* Web denetimi 10 Ara 2026 "Para" #1 ve #4 — calculations.test.ts /
   valuation.test.ts ile aynı kurallar:
   - Borç ödemesi (debtId'li, hedefsiz transfer) net varlık geri yürüyüşünde
     paranın çıkışıdır; ödeme gününde sahte sıçrama olmaz.
   - Kuru bilinmeyen döviz hesabı 1:1 TL, fiyatı bilinmeyen varlık 0 TL
     sayılmaz: toplamdan çıkar, ekran nedenini söyler. */

@Suite("net varlık — borç ödemesi ve değerlenemeyen kalemler")
struct NetWorthValuationTests {
    let rates = FX(rates: FXRates(usdTry: 43, eurTry: 50, gbpTry: 57))
    let vadesiz = Account(raw: ["id": "a", "name": "Vadesiz", "type": "checking", "currency": "TRY", "initialBalance": 10_000])
    let dolar = Account(raw: ["id": "u", "name": "Dolar", "type": "checking", "currency": "USD", "initialBalance": 10_000])

    @Test func debtPaymentIsOutflowInBackwardWalk() {
        // 10.000 ₺ hesap, kalan kredi 6.000 ₺; 5 Aralık'ta 1.000 ₺ ödeme → bugün 9.000 ₺ / 5.000 ₺
        let debt = Debt(raw: ["id": "d", "name": "Kredi", "direction": "owe", "totalAmount": 6000,
                              "paidAmount": 1000, "startDate": "2026-01-01"])
        let pay = tx(["id": "p", "type": "transfer", "amount": 1000, "date": "2026-12-05", "accountId": "a", "debtId": "d"])
        let pts = NetWorthHistory.values(dates: ["2026-12-04", "2026-12-05", "2026-12-10"], accounts: [vadesiz],
                                         balances: ["a": 9000], transactions: [pay], investments: [],
                                         prices: PriceBook(), debts: [debt], fx: rates, histories: [:], today: "2026-12-10")
        #expect(pts.map(\.value) == [4000, 4000, 4000])
    }

    @Test func ownTransferNetsToZero() {
        let b = Account(raw: ["id": "b", "name": "Birikim", "type": "savings", "currency": "TRY", "initialBalance": 0])
        let move = tx(["id": "m", "type": "transfer", "amount": 500, "date": "2026-12-05", "accountId": "a", "toAccountId": "b"])
        let pts = NetWorthHistory.values(dates: ["2026-12-04", "2026-12-10"], accounts: [vadesiz, b],
                                         balances: ["a": 9500, "b": 500], transactions: [move], investments: [],
                                         prices: PriceBook(), debts: [], fx: rates, histories: [:], today: "2026-12-10")
        #expect(pts.map(\.value) == [10_000, 10_000])
    }

    @Test func scopeDeltaRules() {
        let pay = tx(["type": "transfer", "accountId": "a"])
        let move = tx(["type": "transfer", "accountId": "a", "toAccountId": "b"])
        #expect(Calc.scopeDelta(pay, amountTry: 100) == -100)
        #expect(Calc.scopeDelta(move, amountTry: 100) == nil)
        #expect(Calc.scopeDelta(tx(["type": "income"]), amountTry: 100) == 100)
        #expect(Calc.scopeDelta(tx(["type": "expense"]), amountTry: 100) == -100)
        // Kapsam dışına giden transfer çıkış, içeri gelen giriş
        #expect(Calc.scopeDelta(move, amountTry: 100, inScope: { $0 == "a" }) == -100)
        #expect(Calc.scopeDelta(move, amountTry: 100, inScope: { $0 == "b" }) == 100)
    }

    @Test func foreignAccountWithoutRateIsExcluded() {
        let balances = ["a": 50_000.0, "u": 10_000.0]
        #expect(Calc.netWorth([vadesiz, dolar], balances: balances, fx: rates) == 480_000)
        // Kur yok: 10.000 $ eskiden 10.000 ₺ diye ekleniyordu
        #expect(Calc.netWorth([vadesiz, dolar], balances: balances, fx: FX()) == 50_000)
        #expect(Calc.netWorth([vadesiz, dolar], balances: balances, fx: FX(), onlyPositive: true) == 50_000)
        #expect(Calc.unvaluedCurrencies([vadesiz, dolar], balances: balances, fx: FX()) == [.USD])
        #expect(Calc.unvaluedCurrencies([vadesiz, dolar], balances: balances, fx: rates).isEmpty)
        // Bakiyesi sıfır olan döviz hesabı not gerektirmez
        #expect(Calc.unvaluedCurrencies([dolar], balances: ["u": 0], fx: FX()).isEmpty)
    }

    @Test func unpricedAssetLeavesHistory() {
        // Fiyatı bilinmeyen fon geçmiş seriden fiyatlanmaz (başlıkta da yok)
        let buy = InvestmentTransaction(raw: ["id": "i", "type": "buy", "asset": "TEFAS:AFA", "quantity": 100,
                                              "pricePerUnit": 10, "date": "2026-11-01", "createdAt": "2026-11-01T10:00:00.000Z"])
        let hist = ["TEFAS:AFA": [PricePoint(date: "2026-11-01", price: 10), PricePoint(date: "2026-12-01", price: 12)]]
        let pts = NetWorthHistory.values(dates: ["2026-11-15", "2026-12-10"], accounts: [], balances: [:],
                                         transactions: [], investments: [buy], prices: PriceBook(), debts: [],
                                         fx: rates, histories: hist, today: "2026-12-10")
        #expect(pts.map(\.value) == [0, 0])
    }

    @Test func gapLabel() {
        #expect(Calc.valuationGapLabel(assetLabels: [], currencies: []) == nil)
        #expect(Calc.valuationGapLabel(assetLabels: ["AFA"], currencies: ["USD"]) == "AFA fiyatı ve USD kuru bekleniyor")
        #expect(Calc.valuationGapLabel(assetLabels: ["AFA", "TTE", "AFA"], currencies: []) == "AFA ve TTE fiyatı bekleniyor")
        #expect(Calc.valuationGapLabel(assetLabels: ["A", "B", "C"], currencies: ["EUR", "USD"])
                == "A, B ve C fiyatı ve EUR ve USD kuru bekleniyor")
        #expect(Calc.valuationGapLabel(assetLabels: ["A", "B", "C", "D"], currencies: []) == "4 varlığın fiyatı bekleniyor")
    }
}
