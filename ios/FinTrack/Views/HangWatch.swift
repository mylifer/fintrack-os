import SwiftUI
import Darwin
import QuartzCore

// Donma kaydı: ana akış 1,5 sn'den uzun yanıt vermezse (ya da bellek 1,4 GB'ı
// aşarsa) arka plandaki bekçi ana akışın o anki çağrı yığınını her saniye
// `Documents/son-donma.txt`'ye yazar. iPhone donan ya da belleği taşan uygulamayı
// sinyalsiz kapatır (SIGKILL); o durumda çökme kaydı oluşmaz ama bu dosya kalır.
// Donma kendiliğinden geçerse dosya silinir: yalnız uygulamayı öldüren donma kalır.
// Ayarlar → Destek'te "Son donma kaydı" olarak görünür. İşlem bilgisi yok.

nonisolated(unsafe) private let hangFrames = UnsafeMutablePointer<UnsafeMutableRawPointer?>.allocate(capacity: 128)
nonisolated(unsafe) private var hangFrameCount: Int32 = 0
nonisolated(unsafe) private var hangSampled: Int32 = 0
nonisolated(unsafe) private var hangPending: Int32 = 0

final class HangWatch: @unchecked Sendable {
    static let shared = HangWatch()

    /// Bu çalışmanın donma dosyası (donma geçerse silinir)
    static var fileURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("son-donma.txt")
    }
    /// Önceki çalışmadan kalan dosya: uygulama donarken kapanmış demektir
    static var previousURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("onceki-donma.txt")
    }

    private var mainThread: pthread_t?
    private var header = ""
    private let demangle: (@convention(c) (UnsafePointer<CChar>?, Int, UnsafeMutablePointer<CChar>?,
                                           UnsafeMutablePointer<Int>?, UInt32) -> UnsafeMutablePointer<CChar>?)? = {
        guard let p = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "swift_demangle") else { return nil }
        return unsafeBitCast(p, to: (@convention(c) (UnsafePointer<CChar>?, Int, UnsafeMutablePointer<CChar>?,
                                                     UnsafeMutablePointer<Int>?, UInt32) -> UnsafeMutablePointer<CChar>?).self)
    }()

    /// Açılışta ana akıştan bir kez
    @MainActor func start(header: String) {
        guard mainThread == nil else { return }
        mainThread = pthread_self()
        let fm = FileManager.default
        if fm.fileExists(atPath: Self.fileURL.path) {
            try? fm.removeItem(at: Self.previousURL)
            try? fm.moveItem(at: Self.fileURL, to: Self.previousURL)
        }
        self.header = header
        signal(SIGUSR1) { _ in
            hangFrameCount = backtrace(hangFrames, 128)
            hangSampled = 1
        }
        let t = Thread { [self] in loop() }
        t.qualityOfService = .userInitiated
        t.name = "HangWatch"
        t.start()
    }

    private func loop() {
        var sentAt = CACurrentMediaTime()
        var hungSince: CFTimeInterval?
        var lastSample: CFTimeInterval = 0
        var samples: [String] = []
        var maxMem = 0
        hangPending = 0
        while true {
            if hangPending == 0 {
                if hungSince != nil {
                    // Donma geçti: uygulamayı öldürmedi, kayda gerek yok
                    try? FileManager.default.removeItem(at: Self.fileURL)
                    hungSince = nil
                    samples = []
                    maxMem = 0
                }
                hangPending = 1
                sentAt = CACurrentMediaTime()
                DispatchQueue.main.async { hangPending = 0 }
            }
            usleep(250_000)
            let now = CACurrentMediaTime()
            let mem = Self.footprintMB()
            maxMem = max(maxMem, mem)
            let hung = hangPending == 1 && now - sentAt >= 1.5
            let bloated = mem >= 1400
            guard hung || bloated, now - lastSample >= 1 else { continue }
            if hungSince == nil { hungSince = sentAt }
            lastSample = now
            let stack = sampleMain()
            let line = String(format: "--- %.1f sn · bellek %d MB%@\n", now - (hungSince ?? now), mem,
                              hung ? "" : " (ana akış yanıt veriyor)")
            samples.append(line + stack)
            // İlk 3 ve son 5 örnek
            if samples.count > 8 { samples.remove(at: 3) }
            let text = header + "en yüksek bellek \(maxMem) MB\n" + samples.joined(separator: "\n")
            try? text.write(to: Self.fileURL, atomically: true, encoding: .utf8)
            if !hung && hangPending == 0 { hungSince = nil }
        }
    }

    /// Ana akışa sinyal gönderip o anki yığını okur (en fazla 50 ms bekler)
    private func sampleMain() -> String {
        guard let main = mainThread else { return "" }
        hangSampled = 0
        pthread_kill(main, SIGUSR1)
        var waited = 0
        while hangSampled == 0, waited < 50 { usleep(1_000); waited += 1 }
        guard hangSampled == 1 else { return "(örnek alınamadı)\n" }
        let n = Int(hangFrameCount)
        var lines: [String] = []
        var started = false
        for i in 0..<n {
            guard let addr = hangFrames[i] else { continue }
            let s = name(addr)
            // Sinyal işleyicisinin çerçeveleri atlanır (_sigtramp'tan sonrası asıl yığın)
            if !started {
                if s.hasPrefix("libsystem_platform.dylib") || s.contains("sigtramp") { started = true }
                continue
            }
            lines.append(s)
            if lines.count >= 60 { break }
        }
        if !started { lines = (0..<n).compactMap { hangFrames[$0].map(name) } }
        return lines.joined(separator: "\n") + "\n"
    }

    /// "FinTrack+0x1234 ad" (yayın sürümünde ad yok; adres sembol dosyasıyla çözülür)
    /// ya da "Kitaplık`sembol"
    private func name(_ addr: UnsafeMutableRawPointer) -> String {
        var info = Dl_info()
        guard dladdr(addr, &info) != 0 else { return "?" }
        let lib = info.dli_fname.map { String(cString: $0).split(separator: "/").last.map(String.init) ?? "?" } ?? "?"
        var sym = ""
        if let s = info.dli_sname {
            sym = String(cString: s)
            if let d = demangle, let r = d(s, strlen(s), nil, nil, 0) { sym = String(cString: r); free(r) }
            if sym.contains("mh_execute_header") { sym = "" }
        }
        if lib.contains("FinTrack") {
            let off = UInt(bitPattern: addr) &- UInt(bitPattern: info.dli_fbase)
            return String(format: "FinTrack+0x%lx", off) + (sym.isEmpty ? "" : " " + String(sym.prefix(160)))
        }
        return "\(lib)`\(sym.prefix(120))"
    }

    static func footprintMB() -> Int {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return kr == KERN_SUCCESS ? Int(info.phys_footprint / 1_048_576) : -1
    }

    static func lastReport() -> String? { try? String(contentsOf: previousURL, encoding: .utf8) }
    static func clear() { try? FileManager.default.removeItem(at: previousURL) }
}
