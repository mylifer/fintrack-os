import XCTest
@testable import FinTrackCore

final class AssetLogosTests: XCTestCase {
    func testFold() {
        XCTAssertEqual(AssetLogos.fold("İŞ PORTFÖY ÇOKLU"), "is portfoy coklu")
    }

    func testFundManagers() {
        XCTAssertEqual(AssetLogos.fundManagerDomain("TACİRLER PORTFÖY PARA PİYASASI (TL) FONU"), "tacirler.com.tr")
        XCTAssertEqual(AssetLogos.fundManagerDomain("AK PORTFÖY ALTIN FONU"), "akportfoy.com.tr")
        XCTAssertEqual(AssetLogos.fundManagerDomain("İŞ PORTFÖY BIST TEKNOLOJİ FONU"), "isportfoy.com.tr")
        XCTAssertNil(AssetLogos.fundManagerDomain("RAK PORTFÖY FONU"))
        XCTAssertNil(AssetLogos.fundManagerDomain(nil))
    }

    func testDomain() {
        XCTAssertEqual(AssetLogos.domain("TEFAS:TP2", name: "TERA PORTFÖY PARA PİYASASI FONU"), "teraportfoy.com")
        // Kodu bilinen fon eski adla (Tacirler) gelse de Tera logosu
        XCTAssertEqual(AssetLogos.domain("TEFAS:TP2", name: "TACİRLER PORTFÖY PARA PİYASASI FONU"), "teraportfoy.com")
        XCTAssertEqual(AssetLogos.domain("TEFAS:THF", name: nil), "teraportfoy.com")
        XCTAssertEqual(AssetLogos.domain("BIST:THYAO", name: nil), "turkishairlines.com")
        XCTAssertNil(AssetLogos.domain("BIST:XXXXX", name: nil))
        XCTAssertEqual(AssetLogos.domain("CRYPTO:BTC", name: nil), "bitcoin.org")
        XCTAssertEqual(AssetLogos.domain("CRYPTO:ETHUSDT", name: nil), "ethereum.org")
        XCTAssertNil(AssetLogos.domain("USD", name: nil))
        XCTAssertNil(AssetLogos.domain("GOLD_GRAM", name: nil))
    }
}
