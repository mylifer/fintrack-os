import Testing
@testable import FinTrackCore

/* Web src/lib/utils/currency.test.ts ("toRawAmountInput — ham tutar alanları")
   ile AYNI girdiler ve beklenen sonuçlar. Tutar alanları yazılan metni
   `Fmt.normalizeTypedAmount`tan geçirir, kaydederken `Fmt.parseAmount` okur.
   Eskiden tek tek yazılan "1.250" 1,25; webde "12.50" 1.250 oluyordu. */

@Suite("tutar girişi — nokta/virgül")
struct AmountInputTests {
    /// Yapıştırma / tek seferde giriş: alana düşen metin ve kaydedilen değer
    private func saved(_ typed: String) -> Double { Fmt.parseAmount(Fmt.normalizeTypedAmount(typed)) }

    /// Alana tek tek yazmak: her tuşta değer dönüştürücüden geçip geri beslenir
    private func typeChars(_ chars: String) -> String {
        var v = ""
        for ch in chars { v = Fmt.normalizeTypedAmount(v + String(ch)) }
        return v
    }

    @Test func noktaOndalikYutulmaz() {
        #expect(saved("12.5") == 12.5)
        #expect(saved("12.50") == 12.5)
        #expect(Fmt.normalizeTypedAmount("1234.56") == "1234,56")
        #expect(saved("1234.56") == 1234.56)
        #expect(saved("0.99") == 0.99)
    }

    @Test func trBicimiAynenOkunur() {
        #expect(saved("1.234,56") == 1234.56)
        #expect(saved("1.234") == 1234)
        #expect(saved("1.250") == 1250)
        #expect(saved("1234,56") == 1234.56)
        #expect(saved("12.345.678") == 12_345_678)
    }

    @Test func tekTekYazmak() {
        #expect(Fmt.parseAmount(typeChars("12.5")) == 12.5)
        #expect(Fmt.parseAmount(typeChars("12.50")) == 12.5)
        #expect(Fmt.parseAmount(typeChars("0.99")) == 0.99)
        #expect(typeChars("1234.56") == "1234,56")
        #expect(Fmt.parseAmount(typeChars("1234.56")) == 1234.56)
        // TR usulü elle noktalı yazım: üçüncü hane gelince binliğe döner
        #expect(typeChars("1.250") == "1.250")
        #expect(Fmt.parseAmount(typeChars("1.250")) == 1250)
        #expect(Fmt.parseAmount(typeChars("1.234,56")) == 1234.56)
        #expect(Fmt.parseAmount(typeChars("1234,5")) == 1234.5)
    }

    @Test func gecersizNoktalarAtilir() {
        // Web: binlik de ondalık da olmayan noktalı yazımda noktalar atılır
        #expect(Fmt.normalizeTypedAmount("1.2345") == "12345")
        #expect(saved("1.2345") == 12345)
    }

    @Test func isaretVeBosDeger() {
        #expect(saved("-12.5") == -12.5)
        #expect(saved("-1234.5") == -1234.5)
        #expect(Fmt.normalizeTypedAmount("") == "")
        #expect(saved("") == 0)
        #expect(saved(".5") == 0.5)
    }

    /// Kayıtlı tutarı alana doldurup geri okumak değeri korur
    @Test(arguments: [12.5, 0.99, 1234.56, 1250.0, 5000.0])
    func gidisDonus(_ n: Double) {
        #expect(saved(Fmt.amountInput(n)) == n)
    }
}
