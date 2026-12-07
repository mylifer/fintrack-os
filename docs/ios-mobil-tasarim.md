# iOS uygulamasına mobil tasarım (yön B) — devir notu

**Tarih:** 7 Ara 2026. Web'de telefon görünümü yeniden tasarlandı (#171, #172,
#173). Kullanıcı aynı düzenin SwiftUI uygulamasına da taşınmasını istedi. Bu
not, Mac'teki Claude oturumu içindir: web'de ne yapıldıysa SwiftUI karşılığıyla
burada. Veri kuralları için `docs/ios-native-plan.md` geçerli.

## Durum (7 Ara 2026)

Uygulandı — `claude/confident-albattani-kvvy8n` dalında (iOS kodu henüz `master`'da
değil; `claude/clever-davinci-dm7r4v` dalı bu dala alındı). Dosyalar:
`Views/MainTabView.swift` (sekmeler, üst çubuk, ortak gezinme hedefleri),
`Views/MenuView.swift` (Tüm Sayfalar), `Views/HomeView.swift` (Ana Sayfa),
`Views/AccountCard.swift` (hesap / Toplam kartı), `Views/BudgetsView.swift`
(`BudgetsTabView`, `BudgetRing`), `Views/PaymentsView.swift` (`WeekStrip`),
`App/Router.swift` (sekme + Menü yolu). Ödeme uyarıları, rozet ve hafta şeridi
`FinTrackData/Derived.swift`'te arka planda hesaplanır.

Web'den farklar: hesap sırası web'de cihaza özel (localStorage); iOS'ta hesapların
eklenme sırası. Web'de olmayan "N işlem onay bekliyor" satırı Dikkat'e eklendi
(eski Özet'teki onay kartının yerine). Widget'lardaki küçük yazılar (11 pt) aynen kaldı.

Ekran görüntüleri: `ios/scripts/screens.txt` (`-tab`, `-page`, `-menu`) → GitHub
Actions "iOS" iş akışının "ekranlar" eki.

## Neden bu tasarım

Kullanıcı mobilden memnun değildi: gezinme zor, ekranlar kalabalık. Telefonda en
çok **durum kontrolü, işlemler, bütçe ve ödemeler** kullanılıyor. Üç yön
gösterildi, **B** seçildi. Masaüstü panosunun kopyası değil; kısa ve dokunmaya
uygun ekranlar.

## 1. Gezinme: alt sekme çubuğu (`TabView`)

Web: `src/components/layout/MobileNav.tsx`, `sidebar/nav.ts` (`MOBILE_PRIMARY_HREFS`).

Beş sekme, bu sırayla ve bu kısa adlarla:

| Sekme | Ekran | Not |
|---|---|---|
| Ana Sayfa | Telefon ana sayfası (§3) | |
| İşlemler | İşlem listesi | |
| Bütçe | Bütçeler (§4) | |
| Ödemeler | Ödeme takibi (§5) | Gecikmiş + bugün son günü olan ödeme sayısı kırmızı rozet (`.badge(n)`) |
| Menü | "Tüm Sayfalar" alttan açılan sayfa | Üstte arama alanı, altında gruplu iki sütunlu sayfa listesi ve Ayarlar |

Menü sayfası `.sheet` + `.presentationDetents([.large])`, tutamaç görünür.
Kullanıcı menü yapısının değişmesini istemedi; web'deki grup sırası korunur.

## 2. Üst çubuk ve tek "+" düğmesi

Web: `MobileTopBar.tsx`. Ekleme yolu **tek**: üst çubuktaki "+". Yüzen düğme
(FAB) yok, sayfa başlıklarında ayrıca "+ İşlem" yok.

Üst çubukta soldan sağa: çalışma alanı seçici, boşluk, **Ara** (büyüteç),
**İşlem ekle** (+, vurgu renginde), **tutarları gizle** (göz). SwiftUI'da
`.toolbar` içinde `ToolbarItemGroup(placement: .topBarTrailing)`. "+" hızlı
ekleme sayfasını alttan açar (planındaki gibi). Salt okuma çalışma alanında
"+" gizlenir.

## 3. Ana Sayfa (telefon)

Web: `src/components/dashboard/MobileDashboard.tsx`. Yukarıdan aşağı yalnız dört
bölüm:

1. **Kart şeridi** — yatay kaydırılan, kartlara oturan şerit
   (`ScrollView(.horizontal)` + `.scrollTargetBehavior(.viewAligned)`; kart
   genişliği ekranın %85'i, yükseklik 176 pt, köşe 24 pt). Altında sayfa
   noktaları (etkin nokta uzun).
   - İlk kart **Toplam**: koyu gri degrade, "Toplam" + "N hesap", altta
     "Net varlık" ve büyük tutar. Net varlık = hesaplar + portföy − borç yükü
     (web ile aynı sayı çıkmalı).
   - Sonra her arşivlenmemiş hesap, kullanıcının hesap sırasıyla: arka plan
     hesabın kendi rengi (`color`), 135° degrade, ikinci renk %80 opak. Üstte ad
     + tür (Nakit, Vadesiz, Vadeli, Kredi kartı, Yatırım, Kredi). Altta
     alt yazı + büyük bakiye. Kredi kartında alt yazı "Borç" (bakiye < 0) ya da
     "Bakiye"; limit varsa "· kullanılabilir {limit + bakiye, en az 0}".
     Karta dokununca hesap detayı açılır.
2. **Bu ay** — üç eşit kutu: **Gelir** (yeşil), **Gider**, **Kalan bütçe**
   (dokununca Bütçe sekmesi). Bu ay bütçe yoksa üçüncü kutu **Net** (eksi ise
   kırmızı).
3. **Dikkat** — en çok 6 satırlık liste; her satırda solda renkli hap, başlık,
   alt yazı, sağda ok:
   - Aşılan ya da %80'i geçen bütçe: hap "Aşıldı" (kırmızı) ya da "%85"
     (turuncu), başlık "{kategori} bütçesi".
   - Son günü 15 gün içinde olan ödemeler (gecikmişler dahil): hap "Gecikti"
     (kırmızı), "Bugün" ya da "N gün" (turuncu), başlık "{ad} son ödeme".
     Tutar girilmemiş kartta kartın güncel borcu gösterilir.
   - Onay bekleyen tekrarlayanlar: hap "Onay" (mavi), "N tekrarlayan işlem onay
     bekliyor", alt yazı "Onaylayınca işlem olarak eklenir".
   - Boşsa tek satır bilgi kutusu.
4. **Son işlemler** — ekleme zamanına göre son kayıtlar, sağ üstte "Tümü".

Kart şeridi dışındaki bölümler kenarlıklı, 16 pt köşeli kartlar. Masaüstündeki
dönem sekmeleri, KPI kartları ve grafikler telefonda **yok**.

## 4. Bütçe

Web: `src/components/budgets/MobileBudgets.tsx`.

- Üstte **özet kartı**: "Aralık 2026 · 24 gün kaldı" (geçmiş ayda gün yok),
  büyük tutar + "kaldı" ya da kırmızı "aşım", ince ilerleme çubuğu (yeşil;
  %80+ turuncu; aşımda kırmızı), altta "{harcanan} / {limit} harcandı".
- Altında **iki sütunlu halka ızgarası** (`LazyVGrid`, 2 sütun, 12 pt aralık):
  her bütçe bir kart; ortada yüzde yazan halka (`Circle().trim`), altında
  renk noktası + kategori adı, altında "{harcanan} / {limit}" (aşımda kırmızı).
  Dokununca bütçe detayı. Silme bütçe detayındaki Düzenle penceresinde.

## 5. Ödemeler

Web: `src/components/payments/board/WeekStrip.tsx`, `PaymentBoard.tsx`.

- Üstte **hafta şeridi**: bugünden başlayan 7 gün, 7 eşit sütun. Her günde gün
  kısaltması (Paz, Pzt, Sal, Çar, Per, Cum, Cts) ve gün sayısı; bugün koyu
  zeminli. Altta nokta: ödenmemiş ödeme varsa **turuncu**, yalnız ödenmiş varsa
  **yeşil**, yoksa nokta yok. Yedi gün ay sonunu aşabilir; gelecek ayın
  ödemeleri de sayılır.
- Altında üç kutu: **Toplam**, **Ödenen** (yeşil), **Kalan**.
- Sonra mevcut ödeme listesi.

## 6. Hesap detayı

Başlık kartı hesabın renginde (Ana Sayfa'daki hesap kartıyla aynı görünüm),
altında işlem listesi.

## Genel kurallar (web'deki kurallar iOS için)

- **Yazı boyutu:** 12 pt'den küçük yazı yok. İşlem satırları 14–15 pt
  (`.subheadline`/`.body`); etiketler, tarih başlıkları ve rozetler 12 pt,
  orta kalınlık, soluk, **büyük harfsiz** (`.textCase(nil)` — `List` bölüm
  başlıkları varsayılan olarak büyük harf yapar, kapatılmalı).
- **Sağa sola kayma yok:** hiçbir ekran yatay kaymaz; yalnız kart şeridi bilerek
  yatay kayar.
- **Tutarları gizle** açıkken tüm tutarlar (kart şeridi, halkalar dahil) gizli.
- Para hesabı kuruş üzerinden (`Decimal` ya da `Int` kuruş); `Double` ile
  toplama yok. Kurallar `AGENTS.md` → "Para ve hesap kuralları".
- Sayılar web ile birebir aynı çıkmalı: aynı Supabase verisinde Ana Sayfa'daki
  net varlık, ay gelir/gider ve bütçe kalanı web'dekiyle karşılaştırılarak
  doğrulanır.
- Arayüz Türkçe, "sen" dilinde.

## Mac'teki oturum için sıra

1. iOS projesinde mevcut ekranları bu notla karşılaştır; eksikleri listele.
2. Sekme çubuğu + üst çubuk (§1–2), sonra Ana Sayfa (§3), Bütçe (§4),
   Ödemeler (§5), hesap detayı (§6).
3. Her adımı simülatörde ve kullanıcının iPhone'unda ekran görüntüsüyle göster;
   web'deki sayılarla kıyasla.

## Güncelleme (9 Ara 2026) — görünüm ve işlev makyajı

- **Renkler:** web "Zinc New York" paleti (açık/koyu), `Theme.swift`.
- **Logolar:** banka logoları uygulamayla gelir (`bank-*` görselleri); bilinen
  marka/abonelik/alıcı logoları Google favicon servisinden (Ayarlar → Gizlilik →
  "Çevrimiçi logolar", varsayılan açık; yalnız sabit alan adları gider).
  İşlem satırı sırası web `TxIcon` ile aynı: transferde hedef hesap → abonelik
  markası → açıklamadaki marka → alıcı → kategori simgesi.
- **Menü:** alttan açılan sayfa yerine soldan kayan çekmece (web kenar çubuğu):
  marka + çalışma alanı, arama, gruplu liste, bulunulan sayfa vurgulu, Ayarlar.
  Çekmeceden açılan sayfa bulunulan sekmenin yığınına gelir (`Router.paths`).
  Ayrı arama sayfası: sayfa, hesap, kategori, kişi ve işlem sonuçları.
- **Dönem:** `DatePeriod` + `PeriodBar` (Gün/Hafta/Ay/Yıl/Tümü, ‹ ›) İşlemler,
  hesap detayı ve Yatırımlar'da; altında Gelir/Gider/Transfer + oran çubuğu.
- **Yatırımlar:** gerçekleşen / gerçekleşmemiş K/Z, yıllık getiri (XIRR),
  kapanan pozisyonlar, işlem geçmişi, sıralama, ağırlık (`InvestmentReturns`).
  Dönemlik fiyat etkisi için fiyat geçmişi gerekir; iOS'ta henüz yok.
- **Hareket:** tutarlar yuvarlanarak değişir (`countUp`), bölümler belirerek
  gelir (`reveal`), grafikler çizilerek açılır (`drawIn`), bütçe halkaları dolar.
