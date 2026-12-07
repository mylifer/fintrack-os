import XCTest
@testable import FinTrackCore

final class DatePeriodTests: XCTestCase {
    let today = "2026-12-09"   // Çarşamba

    func testRanges() {
        XCTAssertNil(DatePeriod(.all).range(today: today))
        XCTAssertEqual(DatePeriod(.daily, offset: -1).range(today: today)?.from, "2026-12-08")
        let w = DatePeriod(.weekly).range(today: today)
        XCTAssertEqual(w?.from, "2026-12-07")   // Pazartesi
        XCTAssertEqual(w?.to, "2026-12-13")
        let m = DatePeriod(.monthly, offset: -10).range(today: today)
        XCTAssertEqual(m?.from, "2026-02-01")
        XCTAssertEqual(m?.to, "2026-02-28")
        XCTAssertEqual(DatePeriod(.monthly, offset: 1).range(today: today)?.to, "2027-01-31")
        XCTAssertEqual(DatePeriod(.yearly, offset: -1).range(today: today)?.from, "2025-01-01")
    }

    func testTitles() {
        XCTAssertEqual(DatePeriod(.daily).title(today: today), "Bugün")
        XCTAssertEqual(DatePeriod(.weekly).title(today: today), "7–13 Ara 2026")
        XCTAssertEqual(DatePeriod(.monthly).title(today: today), "Aralık 2026")
        XCTAssertEqual(DatePeriod(.yearly).title(today: today), "2026")
        XCTAssertTrue(DatePeriod(.monthly).contains("2026-12-31", today: today))
        XCTAssertFalse(DatePeriod(.monthly).contains("2027-01-01", today: today))
    }
}
