import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import UserNotifications
import FinTrackCore

/// "Paylaş → FinTrack": banka uygulamasından ya da Fotoğraflar'dan gelen ekstre /
/// ekran görüntüsünü uygulamaya aktarır. Okuma burada yapılmaz (eklentinin
/// belleği kısıtlı); uygulama açılınca Ekstre Yükle sayfası dosyayı kendisi okur.
final class ShareViewController: UIViewController {
    private var host: UIHostingController<ShareStatusView>?
    private var phase = ShareStatusView.Phase.working { didSet { host?.rootView = status } }

    private var status: ShareStatusView {
        ShareStatusView(phase: phase, close: { [weak self] in self?.finish() })
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let h = UIHostingController(rootView: status)
        addChild(h)
        h.view.frame = view.bounds
        h.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(h.view)
        h.didMove(toParent: self)
        host = h
        Task { await receive() }
    }

    private func finish() { extensionContext?.completeRequest(returningItems: nil) }

    private func receive() async {
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        var files: [SharedFile] = []
        for (i, p) in providers.enumerated() {
            if let f = await load(p, index: i + 1) { files.append(f) }
        }
        guard !files.isEmpty else {
            phase = .failed("Bu dosya türü okunamıyor. PDF, ekran görüntüsü, Excel (.xlsx) ya da CSV paylaş.")
            return
        }
        do {
            try ShareInbox.shared.add(files)
        } catch ShareInbox.Failure.tooLarge {
            phase = .failed("Dosyalar çok büyük. Daha az dosya seçip yeniden dene.")
            return
        } catch {
            phase = .failed("FinTrack'e ulaşılamadı. Uygulamayı bir kez açıp yeniden dene ya da dosyayı FinTrack'te Menü → Ekstre Yükle'den seç.")
            return
        }
        let names = files.map(\.name)
        phase = .ready(names, notified: await notify(names))
    }

    // MARK: Dosyayı okuma

    private func load(_ p: NSItemProvider, index: Int) async -> SharedFile? {
        let types = p.registeredTypeIdentifiers.compactMap { id in UTType(id).map { (id, $0) } }
        // Önce okuyucunun tanıdığı türler; yoksa herhangi bir dosya (uzantısına bakılır)
        let known: [UTType] = [.pdf, .spreadsheet, .text, .image]
        let id = known.lazy.compactMap { k in types.first { $0.1.conforms(to: k) && !$0.1.conforms(to: .url) }?.0 }.first
            ?? types.first { $0.1.conforms(to: .data) && !$0.1.conforms(to: .url) }?.0
        if let id {
            return await withCheckedContinuation { (c: CheckedContinuation<SharedFile?, Never>) in
                _ = p.loadFileRepresentation(forTypeIdentifier: id) { @Sendable url, _ in
                    // Geçici dosya bu blok bitince silinir: içinde okunur
                    c.resume(returning: url.flatMap { Self.read($0, index: index) })
                }
            }
        }
        guard p.canLoadObject(ofClass: URL.self) else { return nil }
        return await withCheckedContinuation { (c: CheckedContinuation<SharedFile?, Never>) in
            _ = p.loadObject(ofClass: URL.self) { @Sendable url, _ in
                c.resume(returning: url.flatMap { $0.isFileURL ? Self.read($0, index: index) : nil })
            }
        }
    }

    nonisolated private static func read(_ url: URL, index: Int) -> SharedFile? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let name = url.lastPathComponent
        let kind = UTType(filenameExtension: url.pathExtension)
        if kind?.conforms(to: .image) == true { return image(url, index: index) }
        guard let type = SharedFile.mime(forFileName: name),
              let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= ShareInbox.maxBytes,
              let data = try? Data(contentsOf: url), !data.isEmpty else { return nil }
        return SharedFile(name: name, type: type, data: data)
    }

    /// Ekran görüntüsü olduğu gibi geçer; HEIC ve çok büyük resimler JPEG'e çevrilir
    /// (okuyucu HEIC açmıyor). Yazılar okunaklı kalsın diye boyut yalnız 8000 pikseli aşınca küçülür.
    nonisolated private static func image(_ url: URL, index: Int) -> SharedFile? {
        let name = url.lastPathComponent
        if let type = SharedFile.mime(forFileName: name), let data = try? Data(contentsOf: url, options: .mappedIfSafe),
           !data.isEmpty, data.count <= 3 * 1024 * 1024 {
            return SharedFile(name: name, type: type, data: Data(data))
        }
        guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any]
        let longest = max(props?[kCGImagePropertyPixelWidth] as? Int ?? 4000, props?[kCGImagePropertyPixelHeight] as? Int ?? 4000)
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                        kCGImageSourceCreateThumbnailWithTransform: true,
                                        kCGImageSourceThumbnailMaxPixelSize: min(longest, 8000)]
        guard let img = CGImageSourceCreateThumbnailAtIndex(src, 0, options as CFDictionary) else { return nil }
        let out = NSMutableData()
        guard let dst = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dst, img, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        guard CGImageDestinationFinalize(dst) else { return nil }
        return SharedFile(name: "goruntu-\(index).jpg", type: "image/jpeg", data: out as Data)
    }

    // MARK: Uygulamaya geçiş

    /// iOS bir paylaşım eklentisinin uygulamayı açmasına izin vermiyor. İzin verilen
    /// yol bildirim: dokununca FinTrack açılır ve bekleyen dosyayı okur. Bildirim izni
    /// yoksa kullanıcıya uygulamayı açması söylenir; dosya her durumda bekler.
    private func notify(_ names: [String]) async -> Bool {
        let center = UNUserNotificationCenter.current()
        guard await center.notificationSettings().authorizationStatus == .authorized else { return false }
        let content = UNMutableNotificationContent()
        content.title = "Ekstren hazır"
        content.body = names.count == 1 ? "Okumak için dokun: \(names[0])" : "\(names.count) dosyayı okumak için dokun."
        content.sound = .default
        // Aynı kimlik: arka arkaya paylaşımda tek bildirim kalır
        let request = UNNotificationRequest(identifier: ShareInbox.notificationId, content: content, trigger: nil)
        do { try await center.add(request); return true } catch { return false }
    }
}
