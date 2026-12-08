import XCTest
@testable import FinTrackCore

/// Web src/lib/colors/logoEdge.test.ts + palette.test.ts ile aynı durumlar
final class LogoColorsTests: XCTestCase {
    private func img(_ w: Int, _ h: Int, _ px: (Int, Int) -> [UInt8]) -> [UInt8] {
        var d = [UInt8](repeating: 0, count: w * h * 4)
        for y in 0..<h { for x in 0..<w { let p = px(x, y); for k in 0..<4 { d[(y * w + x) * 4 + k] = p[k] } } }
        return d
    }

    func testTransparentEdge() {
        let padded = img(32, 32) { x, y in x == 0 || y == 0 || x == 31 || y == 31 ? [0, 0, 0, 0] : [240, 120, 50, 255] }
        XCTAssertEqual(LogoColors.analyzeEdge(padded, width: 32, height: 32), .transparent)
    }

    func testSolidEdge() {
        let d = img(16, 16) { x, y in x > 4 && x < 11 && y > 4 && y < 11 ? [255, 255, 255, 255] : [20, 40, 200, 255] }
        XCTAssertEqual(LogoColors.analyzeEdge(d, width: 16, height: 16), .solid(RGB(20, 40, 200)))
    }

    func testMixedEdge() {
        let d = img(16, 16) { x, _ in x < 8 ? [255, 0, 0, 255] : [0, 0, 255, 255] }
        XCTAssertNil(LogoColors.analyzeEdge(d, width: 16, height: 16))
    }

    func testHexRoundTrip() {
        for hex in ["#00a19b", "#e2001a", "#0b3c7e", "#7f2653"] {
            XCTAssertEqual(LogoColors.hslToHex(LogoColors.hexToHSL(hex)!), hex)
        }
    }

    func testDominantSkipsWhiteGreyAndClear() {
        var px: [UInt8] = []
        for (c, n) in [([255, 255, 255, 255], 900), ([0, 0, 0, 0], 500), ([128, 128, 128, 255], 300),
                       ([0, 161, 155, 255], 600), ([226, 0, 26, 255], 200)] as [([UInt8], Int)] {
            for _ in 0..<n { px += c }
        }
        let out = LogoColors.extractDominant(px)
        XCTAssertEqual(out.count, 2)
        XCTAssertEqual(LogoColors.hexToHSL(out[0])!.h, LogoColors.hexToHSL("#00a19b")!.h, accuracy: 1)
    }

    func testPaletteReadable() {
        for seed in ["#0b0b3a", "#fff7b0", "#e2001a", "#00a19b"] {
            for c in LogoColors.buildPalette([seed]) {
                let l = LogoColors.hexToHSL(c)!.l
                XCTAssertGreaterThanOrEqual(l, 0.41)
                XCTAssertLessThanOrEqual(l, 0.63)
            }
        }
        XCTAssertEqual(LogoColors.buildPalette([], count: 6).count, 6)
    }
}
