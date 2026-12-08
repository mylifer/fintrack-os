import XCTest
@testable import FinTrackCore

final class LogosTests: XCTestCase {
    func testBank() {
        XCTAssertEqual(Logos.bank("Garanti Vadesiz")?.asset, "bank-garanti")
        XCTAssertEqual(Logos.bank("isbank Maaş")?.domain, "isbank.com.tr")
        XCTAssertEqual(Logos.bank("Yapı Kredi World")?.domain, "yapikredi.com.tr")
        XCTAssertEqual(Logos.bank("ING Turuncu")?.domain, "ingbank.com.tr")
        XCTAssertNil(Logos.bank("Cüzdan"))
        XCTAssertNil(Logos.bank("Ringo"))   // "ing" kelime içinde eşleşmez
    }

    func testBrandDomain() {
        XCTAssertEqual(Logos.brandDomain("Migros Market"), "migros.com.tr")
        XCTAssertEqual(Logos.brandDomain("IYZICO*GETIR"), "getir.com")
        XCTAssertNil(Logos.brandDomain("Ekmek getir"))
        XCTAssertNil(Logos.brandDomain("Zarar"))
        XCTAssertEqual(Logos.brandDomain("Zara"), "zara.com")
        XCTAssertNil(Logos.brandDomain("Hubert"))
        XCTAssertEqual(Logos.brandDomain("Türk Hava Yolları"), "turkishairlines.com")
    }

    func testPersonDomain() {
        XCTAssertEqual(Logos.personDomain(name: "x", url: "https://www.example.com/a"), "example.com")
        XCTAssertEqual(Logos.personDomain(name: "Starbucks", url: nil), "starbucks.com.tr")
        XCTAssertNil(Logos.personDomain(name: "Ahmet", url: nil))
        XCTAssertEqual(Logos.faviconURL("netflix.com")?.absoluteString,
                       "https://www.google.com/s2/favicons?domain=netflix.com&sz=128")
    }
}
