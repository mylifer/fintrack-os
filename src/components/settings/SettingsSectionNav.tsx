'use client'

import { useMemo, useState, useSyncExternalStore } from 'react'
import { Icon, IC } from '@/components/layout/sidebar/icons'

/* ── Ayarlar bölüm gezintisi ─────────────────────────────────────────────
   Ayarlar "menü + tek bölüm" düzenindedir (kullanıcı seçimi, 18 Ara 2026;
   örnekler docs/design/ayarlar-demolar.html, öneri 3 + arama). Bölümler dört
   başlık altında gruplanır; aynı anda yalnız seçilen bölüm görünür. Seçim
   adres çubuğundaki #bölüm'dedir: geri tuşu önceki bölüme döner,
   /settings#gizlilik gibi bağlantılar doğrudan o bölümü açar.

   Bilgisayarda liste kenar çubuğunun yanındaki Ayarlar katmanında
   (SettingsPanel), telefonda Ayarlar'ın giriş ekranında (SettingsMobileIndex)
   durur; ikisinin de üstünde ayarlarda arama vardır. */

export const SETTINGS_GROUPS = ['Hesap', 'Uygulama', 'Veri', 'Sistem'] as const

export const SETTINGS_SECTIONS = [
  { id: 'hesap',            group: 'Hesap',    label: 'Hesap ve güvenlik',       icon: IC.user,
    desc: 'Giriş bilgilerin, iki adımlı doğrulama ve açık oturumların.' },
  { id: 'gizlilik',         group: 'Hesap',    label: 'Gizlilik',                icon: IC.lock,
    desc: 'Ekranda tutarların görünmesi, dışarıya ne gönderildiği ve uygulama kilidi.' },
  { id: 'tercihler',        group: 'Uygulama', label: 'Tercihler',               icon: IC.swatch,
    desc: 'Yatırımlar sayfasının düzeni, fon stopajı ve işlem kuralları.' },
  { id: 'calisma-alanlari', group: 'Uygulama', label: 'Çalışma alanları',        icon: IC.family,
    desc: 'Verini ayrı alanlara böl, istediğin alanı aileyle paylaş.' },
  { id: 'veri-yonetimi',    group: 'Veri',     label: 'İçe/dışa aktar ve yedek', icon: IC.database,
    desc: 'Dosyadan işlem yükle, işlemlerini indir, yedek al ya da yedekten dön.' },
  { id: 'veri-sagligi',     group: 'Veri',     label: 'Veri sağlığı',            icon: IC.pulse,
    desc: 'Eski sürümlerden kalan hatalı kayıtları bulur. Tarama hiçbir şeyi değiştirmez; bulunanları önizleyip onarırsın, onarım geri alınabilir.' },
  { id: 'gecmis',           group: 'Veri',     label: 'Geçmiş',                  icon: IC.history,
    desc: 'Yaptığın değişiklikler ve uygulamanın yakaladığı hatalar.' },
  { id: 'tehlikeli',        group: 'Sistem',   label: 'Tehlikeli işlemler',      icon: IC.warning, danger: true,
    desc: 'Çok veriye dokunan ya da geri alınamayan işlemler. Hepsi yazılı onay ister.' },
  { id: 'uygulama',         group: 'Sistem',   label: 'Hakkında',                icon: IC.info,
    desc: 'Uygulamanın sürümü ve verinin nerede saklandığı.' },
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']
type Section = (typeof SETTINGS_SECTIONS)[number]

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'hesap'

/** Eski bölüm adresleri (12 bölümlü sayfa) yeni bölümlere gider. */
const ALIASES: Record<string, SettingsSectionId> = {
  'gorunum': 'tercihler',
  'islem-kurallari': 'tercihler',
  'fon-stopaji': 'tercihler',
  'yedekleme': 'veri-yonetimi',
  'islem-kaydi': 'gecmis',
  'hata-kayitlari': 'gecmis',
  'demo-sifirlama': 'tehlikeli',
}

export function settingsSection(id: SettingsSectionId): Section {
  return SETTINGS_SECTIONS.find(s => s.id === id)!
}

function resolveSection(hash: string): SettingsSectionId | null {
  if (SETTINGS_SECTIONS.some(s => s.id === hash)) return hash as SettingsSectionId
  return ALIASES[hash] ?? null
}

/* ── Adres çubuğu ─────────────────────────────────────────────────────── */
function subscribeHash(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
const readHash = () => window.location.hash.slice(1)

/** Adresteki geçerli bölüm kimliği (eski adlar çevrilir); yoksa null. */
export function useHashSection(): SettingsSectionId | null {
  const hash = useSyncExternalStore(subscribeHash, readHash, () => '')
  return resolveSection(hash)
}

/** Bölümü açar; isteğe bağlı olarak içindeki bir ayara kaydırıp vurgular. */
export function openSettingsSection(id: SettingsSectionId, anchor?: string) {
  if (window.location.hash.slice(1) !== id) window.location.hash = id
  window.scrollTo(0, 0)
  if (anchor) {
    // Bölüm görünür olduktan sonra (bir sonraki çizim) ayara git.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = document.getElementById(anchor)
      if (!el) return
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
      el.classList.add('settings-hit')
      window.setTimeout(() => el.classList.remove('settings-hit'), 1800)
    }))
  }
}

export function closeSettingsSection() {
  history.replaceState(null, '', window.location.pathname)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
  window.scrollTo(0, 0)
}

/* ── Ayarlarda arama ──────────────────────────────────────────────────── */

interface SearchEntry {
  section: SettingsSectionId
  label: string
  /** Eş anlamlılar ve ilgili kelimeler (görünmez). */
  keys?: string
  /** Sayfadaki öğenin kimliği: seçilince oraya kaydırılır. */
  anchor?: string
}

export const SETTINGS_SEARCH: SearchEntry[] = [
  { section: 'hesap', label: 'E-posta', keys: 'mail eposta adres değiştir', anchor: 'ayar-eposta' },
  { section: 'hesap', label: 'Şifre', keys: 'parola password değiştir', anchor: 'ayar-sifre' },
  { section: 'hesap', label: 'İki adımlı doğrulama', keys: '2fa authenticator authy kod güvenlik', anchor: 'ayar-iki-adim' },
  { section: 'hesap', label: 'Diğer cihazlar', keys: 'oturum çıkış yap telefon bilgisayar', anchor: 'ayar-diger-cihazlar' },
  { section: 'gizlilik', label: 'Tutarları gizle', keys: 'gizli göz bakiye', anchor: 'ayar-tutar-gizle' },
  { section: 'gizlilik', label: 'İnternetten logo getir', keys: 'logo simge alıcı marka', anchor: 'ayar-logo' },
  { section: 'gizlilik', label: 'Uygulama kilidi (PIN)', keys: 'pin kilit şifre kod', anchor: 'ayar-uygulama-kilidi' },
  { section: 'tercihler', label: 'Yatırımlar sayfası düzeni', keys: 'görünüm klasik konsol sınıf dağılım odak portföy', anchor: 'ayar-yatirim-gorunumu' },
  { section: 'tercihler', label: 'Fon stopajını hesapla', keys: 'tefas vergi oran stopaj fon', anchor: 'ayar-fon-stopaji' },
  { section: 'tercihler', label: 'İşlem kuralları', keys: 'otomatik kategori etiket alıcı kural', anchor: 'ayar-islem-kurallari' },
  { section: 'calisma-alanlari', label: 'Çalışma alanları', keys: 'yeni alan yeniden adlandır workspace', anchor: 'ayar-calisma-alanlari' },
  { section: 'calisma-alanlari', label: 'Aile paylaşımı', keys: 'davet eş paylaş bağlantı salt okuma', anchor: 'ayar-aile-paylasimi' },
  { section: 'veri-yonetimi', label: 'İşlemleri içe aktar', keys: 'csv excel xlsx döküm ekstre yükle dosya import', anchor: 'ayar-ice-aktar' },
  { section: 'veri-yonetimi', label: 'İşlemleri dışa aktar', keys: 'csv indir excel export tarih aralık ay yıl', anchor: 'ayar-disa-aktar' },
  { section: 'veri-yonetimi', label: 'Yedek dosyası indir', keys: 'yedek al yedekleme json backup', anchor: 'ayar-yedek-al' },
  { section: 'veri-yonetimi', label: 'Yedekten geri yükle', keys: 'yedekleme json geri dön restore', anchor: 'ayar-geri-yukle' },
  { section: 'veri-yonetimi', label: 'Bulut yedekleri', keys: 'yedekleme otomatik bulut', anchor: 'ayar-bulut-yedek' },
  { section: 'veri-sagligi', label: 'Tümünü tara', keys: 'onar onarım hata düzelt kontrol', anchor: 'ayar-tumunu-tara' },
  { section: 'veri-sagligi', label: 'Başlıktaki işaret', keys: 'sorun uyarı rozet arka plan gizle', anchor: 'ayar-baslik-isareti' },
  { section: 'veri-sagligi', label: 'Taksit kuruşları', keys: 'onar yuvarlama kuruş bankayla eşitle', anchor: 'ayar-onar-kurus' },
  { section: 'veri-sagligi', label: 'Kategori payları', keys: 'onar taksitli bölünmüş pay', anchor: 'ayar-onar-pay' },
  { section: 'veri-sagligi', label: 'Taksitli iadelerin işareti', keys: 'onar iade borç', anchor: 'ayar-onar-iade-isaret' },
  { section: 'veri-sagligi', label: 'Tek çekim girilmiş taksitler', keys: 'onar taksit bağla birleştir', anchor: 'ayar-onar-taksit-birlestir' },
  { section: 'veri-sagligi', label: 'Taksit tutarları', keys: 'kontrol eksik fazla çift sapan taksit tutar', anchor: 'ayar-onar-taksit-tutar' },
  { section: 'veri-sagligi', label: 'Bankayla tutmayan bakiyeler', keys: 'ekstre borç kalan limit fark mutabakat banka', anchor: 'ayar-onar-banka' },
  { section: 'veri-sagligi', label: 'Mükerrer işlemler', keys: 'onar çift iki kez kopya tekrar', anchor: 'ayar-onar-mukerrer' },
  { section: 'veri-sagligi', label: 'Vadesiz dökümdeki iadeler', keys: 'onar iade vadesiz gider', anchor: 'ayar-onar-vadesiz-iade' },
  { section: 'veri-sagligi', label: 'Borç ödemeleri', keys: 'onar borç ödeme doğrula', anchor: 'ayar-onar-borc' },
  { section: 'veri-sagligi', label: 'Döviz hesabındaki yatırımlar', keys: 'onar döviz yatırım kur', anchor: 'ayar-onar-doviz-yatirim' },
  { section: 'veri-sagligi', label: 'Satış kâr/zarar satırları', keys: 'onar yatırım satış kar zarar maliyet', anchor: 'ayar-onar-satis' },
  { section: 'veri-sagligi', label: 'Demo kalıntıları', keys: 'demo örnek veri temizle', anchor: 'ayar-demo-kalinti' },
  { section: 'gecmis', label: 'İşlem kaydı', keys: 'geri al eylem değişiklik log', anchor: 'ayar-islem-kaydi' },
  { section: 'gecmis', label: 'Hata kayıtları', keys: 'hata log sorun', anchor: 'ayar-hata-kayitlari' },
  { section: 'tehlikeli', label: 'Demo veri yükle', keys: 'örnek veri demo', anchor: 'ayar-demo-yukle' },
  { section: 'tehlikeli', label: 'Tüm veriyi sil', keys: 'sıfırla temizle sil', anchor: 'ayar-tum-veriyi-sil' },
  { section: 'tehlikeli', label: 'Hesabı sil', keys: 'hesap kapat sil', anchor: 'ayar-hesabi-sil' },
  { section: 'uygulama', label: 'Hakkında', keys: 'sürüm versiyon uygulama fintrack veri nerede' },
]

/** Küçük harf + Türkçe harfler sadeleşir: "sifre" de "Şifre"yi bulur. */
export function normalizeSearch(s: string): string {
  return s.toLocaleLowerCase('tr-TR')
    .replace(/[çğıöşüâîû]/g, c => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' }[c] ?? c))
}

/** Sorgudaki her kelime ayarın adında, anahtar kelimelerinde ya da bölüm
 *  adında geçmeli. Ad eşleşmesi öne gelir. */
export function searchSettings(query: string): SearchEntry[] {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const scored: { e: SearchEntry; score: number }[] = []
  for (const e of SETTINGS_SEARCH) {
    const label = normalizeSearch(e.label)
    const hay = `${label} ${normalizeSearch(e.keys ?? '')} ${normalizeSearch(settingsSection(e.section).label)}`
    if (!words.every(w => hay.includes(w))) continue
    scored.push({ e, score: words.every(w => label.includes(w)) ? 0 : 1 })
  }
  return scored.sort((a, b) => a.score - b.score).map(s => s.e)
}

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center gap-2 h-10 rounded-xl border border-border bg-card px-3 text-muted-foreground focus-within:border-foreground/30">
      <Icon d={IC.search} size={16} />
      <input
        type="search"
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange('') } }}
        placeholder="Ayarlarda ara"
        aria-label="Ayarlarda ara"
        data-testid="settings-search"
        autoComplete="off"
        className="flex-1 min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
      />
    </label>
  )
}

function SearchResults({ query, onPick, rowCls }: {
  query: string
  onPick: (e: SearchEntry) => void
  rowCls: string
}) {
  const hits = useMemo(() => searchSettings(query), [query])
  if (hits.length === 0) {
    return (
      <div className="px-3 py-3 text-xs text-muted-foreground" data-testid="settings-search-empty">
        “{query}” için ayar bulunamadı. Başka bir kelime dene: yedek, pin, taksit, paylaş…
      </div>
    )
  }
  return (
    <ul aria-label="Arama sonuçları" data-testid="settings-search-results" className="flex flex-col">
      {hits.map(h => {
        const sec = settingsSection(h.section)
        return (
          <li key={`${h.section}:${h.label}`}>
            <button type="button" onClick={() => onPick(h)} className={rowCls}>
              <Icon d={sec.icon} size={17} className="text-muted-foreground mt-0.5" />
              <span className="flex-1 min-w-0 text-left">
                <span className="block truncate text-foreground">{h.label}</span>
                <span className="block truncate text-xs text-muted-foreground font-normal">{sec.label}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/* ── Bilgisayar: kenar çubuğu katmanındaki liste ─────────────────────── */

interface Props {
  /** Satır sınıfı — kenar çubuğu varyantının kendi görünümü */
  rowCls: (active: boolean) => string
  iconSize?: number
  iconActive?: string
}

/** Kenar çubuğu katmanı: arama kutusu + gruplu bölüm listesi. */
export function SettingsSectionList({ rowCls, iconSize = 17, iconActive = 'text-primary' }: Props) {
  const active = useHashSection() ?? DEFAULT_SETTINGS_SECTION
  const [query, setQuery] = useState('')

  return (
    <>
      <div className="px-1 pb-2">
        <SearchBox value={query} onChange={setQuery} />
      </div>
      {query.trim() ? (
        <SearchResults
          query={query}
          rowCls={`${rowCls(false)} !h-auto py-2 items-start`}
          onPick={h => { setQuery(''); openSettingsSection(h.section, h.anchor) }}
        />
      ) : SETTINGS_GROUPS.map(g => (
        <div key={g} className="flex flex-col gap-0.5">
          <div className="px-2.5 pt-3 pb-1 text-xs font-medium text-muted-foreground">{g}</div>
          {SETTINGS_SECTIONS.filter(s => s.group === g).map(s => {
            const on = s.id === active
            const danger = 'danger' in s && s.danger
            return (
              <a
                key={s.id}
                href={`#${s.id}`}
                onClick={e => { e.preventDefault(); openSettingsSection(s.id) }}
                aria-current={on ? 'page' : undefined}
                className={`${rowCls(on)} ${danger ? '!text-destructive' : ''}`}
              >
                <Icon d={s.icon} size={iconSize} className={on && !danger ? iconActive : ''} />
                <span className="flex-1 truncate">{s.label}</span>
              </a>
            )
          })}
        </div>
      ))}
    </>
  )
}

/* ── Telefon: Ayarlar'ın giriş ekranı ─────────────────────────────────── */

const Chevron = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-muted-foreground/60" aria-hidden>
    <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

/** Telefonda arama + gruplu bölüm listesi. */
export function SettingsMobileIndex() {
  const [query, setQuery] = useState('')

  return (
    <div className="lg:hidden flex flex-col gap-4">
      <SearchBox value={query} onChange={setQuery} />
      {query.trim() ? (
        <div className="rounded-2xl border border-border bg-card overflow-hidden p-1">
          <SearchResults
            query={query}
            rowCls="flex items-start gap-3 w-full min-h-12 px-3 py-2.5 rounded-xl text-sm font-medium active:bg-accent transition-colors"
            onPick={h => openSettingsSection(h.section, h.anchor)}
          />
        </div>
      ) : (
        <nav aria-label="Ayarlar bölümleri" data-testid="settings-index" className="flex flex-col gap-4">
          {SETTINGS_GROUPS.map(g => (
            <div key={g}>
              <div className="px-1 pb-1.5 text-xs font-medium text-muted-foreground">{g}</div>
              <div className="rounded-2xl border border-border bg-card divide-y divide-border overflow-hidden">
                {SETTINGS_SECTIONS.filter(s => s.group === g).map(s => {
                  const danger = 'danger' in s && s.danger
                  return (
                    <a
                      key={s.id}
                      href={`#${s.id}`}
                      onClick={e => { e.preventDefault(); openSettingsSection(s.id) }}
                      className={`flex items-center gap-3 min-h-12 px-4 text-sm font-medium active:bg-accent transition-colors ${danger ? 'text-destructive' : 'text-foreground'}`}
                    >
                      <Icon d={s.icon} size={18} className={danger ? '' : 'text-muted-foreground'} />
                      <span className="flex-1 truncate">{s.label}</span>
                      <Chevron />
                    </a>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>
      )}
    </div>
  )
}

/** Telefonda açık bölümün üstündeki geri satırı (yapışkan başlığın içinde). */
export function SettingsBackBar({ id }: { id: SettingsSectionId }) {
  const current = settingsSection(id)
  return (
    <div className="lg:hidden print:hidden px-4 pb-3">
      <button
        type="button"
        onClick={closeSettingsSection}
        data-testid="settings-back"
        className="w-full h-11 flex items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground active:bg-accent transition-colors"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-muted-foreground" aria-hidden>
          <path d="m15 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-muted-foreground">Tüm ayarlar</span>
        <span className="text-muted-foreground/50">/</span>
        <Icon d={current.icon} size={16} className="text-primary" />
        <span className="flex-1 text-left truncate">{current.label}</span>
      </button>
    </div>
  )
}
