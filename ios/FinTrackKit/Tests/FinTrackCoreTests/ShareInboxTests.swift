import Foundation
import Testing
@testable import FinTrackCore

/// Keychain yerine bellek
private final class Memory: @unchecked Sendable {
    var items: [String: Data] = [:]
    var failAfter = Int.max
    var inbox: ShareInbox {
        ShareInbox(read: { self.items[$0] },
                   write: { d, k in
                       if self.failAfter == 0 { return false }
                       self.failAfter -= 1
                       self.items[k] = d
                       return true
                   },
                   delete: { self.items[$0] = nil })
    }
}

@Suite("paylaşılan dosya kutusu")
struct ShareInboxTests {
    private func file(_ name: String, _ size: Int) -> SharedFile {
        SharedFile(name: name, type: "application/pdf", data: Data((0..<size).map { UInt8($0 % 251) }))
    }

    @Test func buyukDosyaParcalanipAyniGelir() throws {
        let m = Memory()
        let f = file("ekstre.pdf", ShareInbox.chunk * 2 + 17)
        try m.inbox.add([f])
        #expect(m.items.count == 4)   // 3 parça + liste
        #expect(m.items.values.allSatisfy { $0.count <= ShareInbox.chunk })
        #expect(m.inbox.load()?.files == [f])
    }

    @Test func okununcaHicbirSeyKalmaz() throws {
        let m = Memory()
        try m.inbox.add([file("a.pdf", 10), file("b.pdf", 20)])
        let id = try #require(m.inbox.pendingId())
        m.inbox.finish(id)
        #expect(m.items.isEmpty)
        #expect(m.inbox.load() == nil)
    }

    @Test func ikinciPaylasimOncekineEklenir() throws {
        let m = Memory()
        try m.inbox.add([file("a.pdf", 10)])
        let first = try #require(m.inbox.pendingId())
        try m.inbox.add([file("b.pdf", 20)])
        #expect(m.inbox.load()?.files.map(\.name) == ["a.pdf", "b.pdf"])
        // Eski kimlikle gelen "okundu" yeni paylaşımı silmez
        m.inbox.finish(first)
        #expect(m.inbox.pendingId() != nil)
    }

    @Test func yarimKalanYazmaIzBirakmaz() {
        let m = Memory()
        m.failAfter = 1
        #expect(throws: ShareInbox.Failure.unavailable) { try m.inbox.add([file("a.pdf", ShareInbox.chunk + 1)]) }
        #expect(m.items.isEmpty)
    }

    @Test func cokBuyukReddedilir() {
        let m = Memory()
        let big = SharedFile(name: "a.pdf", type: "application/pdf", data: Data(count: ShareInbox.maxBytes + 1))
        #expect(throws: ShareInbox.Failure.tooLarge) { try m.inbox.add([big]) }
        #expect(m.items.isEmpty)
    }

    @Test func eskiPaylasimSilinir() throws {
        let m = Memory()
        try m.inbox.add([file("a.pdf", 10)], now: Date(timeIntervalSinceNow: -8 * 86_400))
        #expect(m.inbox.pendingId() == nil)
        #expect(m.items.isEmpty)
    }

    @Test func turler() {
        #expect(SharedFile.mime(forFileName: "Ekstre.PDF") == "application/pdf")
        #expect(SharedFile.mime(forFileName: "IMG_1.jpeg") == "image/jpeg")
        #expect(SharedFile.mime(forFileName: "video.mov") == nil)
        #expect(SharedFile.mime(forFileName: "adsız") == nil)
    }
}
