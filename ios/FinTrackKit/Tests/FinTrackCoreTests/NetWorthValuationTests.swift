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

/* ── "Her şey dahil" net varlık (15 Ara 2026, web #269) ────────────────────
   Net varlık kredi kartının vadesi gelmemiş taksitlerini de borç sayar.
   Aynı veride web 38.000, iPhone 44.000 yazıyordu. İki kural:
   1. Taksitin vadesi geldiği gün bakiye ve taksit yükü aynı tutarda azalır →
      net varlık o gün DEĞİŞMEZ.
   2. Taksit alışveriş gününden ÖNCE sayılmaz; ileri tarihli girilmiş alışveriş
      bugün doğmuş sayılır ki serinin son noktası başlıkla tutsun. */
@Suite("net varlık — vadesi gelmemiş kart taksitleri")
struct PendingInstallmentTests {
    let fxr = FX(rates: FXRates(usdTry: 43, eurTry: 50, gbpTry: 57))
    let card = Account(raw: ["id": "c", "name": "Kart", "type": "credit_card", "currency": "TRY",
                             "initialBalance": 0, "creditLimit": 50_000])
    let bank = Account(raw: ["id": "a", "name": "Vadesiz", "type": "checking", "currency": "TRY",
                             "initialBalance": 0])

    /// 3 taksitli 3.000 ₺ alışveriş; `posted` kadarı bakiyeye işlenmiş.
    private func group(first: String, months: [String]) -> [Transaction] {
        months.enumerated().map { i, d in
            tx(["id": .string("t\(i)"), "type": "expense", "amount": 1000, "date": .string(d), "accountId": "c",
                "isInstallment": true, "installGroupId": "g", "createdAt": .string(first + "T10:00:00.000Z")])
        }
    }

    @Test func pendingAddsToCardDebt() {
        // 12-05'te 3 taksitli alışveriş: ilki işlendi (bakiye −1.000), ikisi bekliyor
        let txs = group(first: "2026-12-05", months: ["2026-12-05", "2027-01-05", "2027-02-05"])
        #expect(Calc.pendingInstallments(card, txs, asOf: "2026-12-10") == 2000)
        let balances = ["c": -1000.0, "a": 20_000.0]
        let wealth = Calc.withPendingInstallments([card, bank], balances: balances, txs, asOf: "2026-12-10")
        #expect(wealth["c"] == -3000)
        #expect(wealth["a"] == 20_000)   // kart dışı hesaplara dokunulmaz
        // Net varlık taksitleri sayar, Toplam Varlık (yalnız pozitifler) saymaz
        #expect(Calc.netWorth([card, bank], balances: balances, fx: fxr) == 19_000)
        #expect(Calc.netWorth([card, bank], balances: wealth, fx: fxr) == 17_000)
        #expect(Calc.netWorth([card, bank], balances: wealth, fx: fxr, onlyPositive: true) == 20_000)
    }

    @Test func dueDayDoesNotMoveNetWorth() {
        // 10-05'te alınan 3 taksit; bugün (12-10) üçü de işlenmiş: bakiye −3.000
        let txs = group(first: "2026-10-05", months: ["2026-10-05", "2026-11-05", "2026-12-05"])
        let dates = ["2026-09-30", "2026-10-05", "2026-11-01", "2026-11-05", "2026-12-05", "2026-12-10"]
        let series = Calc.pendingInstallmentSeries([card, bank], txs, dates: dates, fx: fxr, today: "2026-12-10")
        #expect(series == [0, 2000, 2000, 1000, 0, 0])
        let pts = NetWorthHistory.values(dates: dates, accounts: [card, bank], balances: ["c": -3000, "a": 0],
                                         transactions: txs, investments: [], prices: PriceBook(), debts: [],
                                         fx: fxr, histories: [:], today: "2026-12-10")
        // Alışverişten önce 0; alışveriş günü −3.000 ve her taksit vadesinde aynı
        #expect(pts.map(\.value) == [0, -3000, -3000, -3000, -3000, -3000])
    }

    @Test func futureDatedPurchaseIsBornToday() {
        // Tamamı ileri tarihli girilmiş alışveriş: bugünden önce sayılmaz, ama
        // bugünkü nokta `pendingInstallments` ile birebir aynı olmalı
        let txs = group(first: "2027-01-05", months: ["2027-01-05", "2027-02-05", "2027-03-05"])
        let dates = ["2026-12-01", "2026-12-09", "2026-12-10"]
        let series = Calc.pendingInstallmentSeries([card], txs, dates: dates, fx: fxr, today: "2026-12-10")
        #expect(series == [0, 0, 3000])
        #expect(Calc.pendingInstallments(card, txs, asOf: "2026-12-10") == 3000)
    }

    @Test func asOfCountsWhatWasStillPendingThen() {
        let txs = group(first: "2026-10-05", months: ["2026-10-05", "2026-11-05", "2026-12-05"])
        // 11-01'de iki taksit daha gelecekti; bugün hiçbiri beklemiyor
        #expect(Calc.pendingInstallmentsAsOf([card], txs, asOf: "2026-11-01", fx: fxr, today: "2026-12-10") == 2000)
        #expect(Calc.pendingInstallmentsAsOf([card], txs, asOf: "2026-12-10", fx: fxr, today: "2026-12-10") == 0)
        // Alışverişten önce sayılmaz
        #expect(Calc.pendingInstallmentsAsOf([card], txs, asOf: "2026-09-30", fx: fxr, today: "2026-12-10") == 0)
    }

    @Test func archivedCardAndNonInstallmentsAreOut() {
        let archived = Account(raw: ["id": "c", "name": "Kart", "type": "credit_card", "currency": "TRY",
                                     "initialBalance": 0, "isArchived": true])
        let txs = group(first: "2026-12-05", months: ["2026-12-05", "2027-01-05"])
        #expect(Calc.pendingInstallmentSeries([archived], txs, dates: ["2026-12-10"], fx: fxr, today: "2026-12-10") == [0])
        // Taksitsiz ileri tarihli gider taksit yükü değildir
        let plain = [tx(["id": "p", "type": "expense", "amount": 500, "date": "2027-01-05", "accountId": "c"])]
        #expect(Calc.pendingInstallments(card, plain, asOf: "2026-12-10") == 0)
        #expect(Calc.pendingInstallmentSeries([card], plain, dates: ["2026-12-10"], fx: fxr, today: "2026-12-10") == [0])
    }
}
