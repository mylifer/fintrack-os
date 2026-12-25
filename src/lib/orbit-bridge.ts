/* ── iPhone uygulamasıyla köprü (FinTrack, ios/) ─────────────────────────────────
   Kullanıcı banka uygulamasında "Paylaş → FinTrack" deyince dosya iPhone
   uygulamasına gelir; uygulama bu siteyi kendi içinde (WKWebView) açıp dosyayı
   Ekstre Yükle sayfasına verir. Ekstre okuyucu böylece tek yerde (burada) kalır,
   Swift'te ikinci kopyası yazılmaz. Dosya sunucuya uğramaz: telefonda
   uygulamadan sayfaya geçer.

   Sıra: sayfa hazır olunca 'ready' der → uygulama window.__orbitImport ile
   dosyaları verir → okuma bitince sayfa 'opened' der → uygulama kopyasını siler.
   'opened' gelmeden sayfa yenilenirse uygulama aynı paketi yeniden verir.
   Karşı taraf: ios/FinTrack/Views/StatementImportView.swift */

export interface OrbitFile {
  name: string
  type: string
  /** base64 */
  data: string
}

export interface OrbitPayload {
  id: string
  /** iPhone'da açık olan çalışma alanı ("Tüm alanlar"da boş) */
  workspaceId?: string | null
  files: OrbitFile[]
}

export type OrbitMessage = 'ready' | 'opened'

declare global {
  interface Window {
    webkit?: { messageHandlers?: { orbit?: { postMessage: (m: { type: OrbitMessage; id?: string }) => void } } }
    __orbitImport?: (p: OrbitPayload) => boolean
  }
}

/** Sayfa iPhone uygulamasının içinde mi açık? */
export function isOrbitApp(): boolean {
  return typeof window !== 'undefined' && !!window.webkit?.messageHandlers?.orbit
}

export function postToOrbit(type: OrbitMessage, id?: string): void {
  window.webkit?.messageHandlers?.orbit?.postMessage(id ? { type, id } : { type })
}

/** Uygulamadan gelen base64 paketleri dosyaya çevirir; bozuk olan atlanır. */
export function orbitFiles(p: OrbitPayload): File[] {
  const out: File[] = []
  for (const f of p.files ?? []) {
    try {
      const bin = atob(f.data)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      if (bytes.length) out.push(new File([bytes], f.name || 'belge', { type: f.type || '' }))
    } catch { /* bozuk paket: ötekiler yine açılsın */ }
  }
  return out
}
