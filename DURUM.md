# Devir Notu — FinTrack OS

> Son güncelleme: 4 Aralık 2026. Bu not, bu projeyi hiç görmemiş bir yapay zeka
> aracının kaldığı yerden devam edebilmesi için yazıldı. Yalnızca doğrulanmış
> bilgiler içerir; emin olunmayanlar **belirsiz** diye işaretlidir.

## 1. Proje ve amaç

**FinTrack OS**, tek kişinin (ve ailesinin) kullandığı bir kişisel finans
uygulaması. Arayüz tamamen Türkçe. Çevrimdışı öncelikli bir PWA: veri önce
tarayıcıdaki IndexedDB'ye yazılır, bağlantı olunca Supabase'e eşitlenir.
Canlı adres: https://fintrack-os-ten.vercel.app

Kapsam: hesaplar, işlemler (taksit/iade/çoklu kategori dahil), banka dökümü ve
kredi kartı ekstresi içe aktarma, bütçe, borç, yatırım, rapor.

Bu oturumdaki iş iki başlıkta toplandı:

1. **Kredi kartı mutabakatı** — Garanti Business kartında uygulamanın gösterdiği
   kullanılabilir limit ile bankanınki arasında **2.966,75 TL** fark vardı.
2. **Okunabilirlik ve arayüz düzeni** — mobil ve masaüstünde yazılar çok küçüktü,
   işlem tablosu gereksiz sütun yüzünden dardı, grafik tooltip'i ekran dışına
   taşıyordu.

## 2. Nerede kaldık

### Biten (canlıda, test edilmiş)

Dördü de `master`'a merge edildi ve Vercel üretim deploy'u **success** döndü.
Her birinde CI'ın üç kontrolü (`check`, `e2e`, `database`) yeşildi.

| PR | Commit | Ne yapıldı |
|---|---|---|
| #101 | `a7d7d9a` | Taksitli iadede yön hatası düzeltildi + taksitli iadeler artık tek kayıt olarak giriliyor |
| #102 | `8160e1c` | Ayarlar'a "Taksitli İadelerin İşaretini Onar" kartı eklendi |
| #103 | `c59538c` | 12 px altı yazı kaldırıldı, işlem tablosundan "Alıcı Hesap" sütunu çıkarıldı, net varlık tooltip'i pencere içinde tutuldu |
| #104 | `f837070` | İşlem listesindeki tüm yazılar tek boyuta (14 px) getirildi |

Ayrıntılar:

- **Yön hatası (bug #1).** Garanti "Dönem İçi İşlemler" dökümünde taksitli
  iadenin tutarı taksit başına basılır (`1/3 … 495,00−`). Toplamı kod taksit
  sayısıyla çarparak türetiyor, çarparken eksi işaretini de koruyordu. Taksitleri
  bölüşen kural (`bankInstallmentAmounts`: ilk taksidi toplamdan düş, kalanı
  paylaştır) negatif ilk taksit + ters işaretli toplamla çalışınca 2. ve 3.
  taksit **borca** dönüyordu: `−495 / +990 / +990`. Fark buradan geliyordu
  (2.970,00 TL). Kural tek yerde yazılı hale getirildi: `StatementInstallment.total`
  **her zaman pozitif büyüklüktür**, yön satırın `amount`'ındadır.
- **Tek kayıt kuralı.** Kullanıcının kararı: banka iadeyi kullanılabilir limite
  tek seferde geri yüklediği için taksitlere bölmenin kart borcuna etkisi yok.
  "Taksitli iade olarak gir (N taksit)" seçeneği kaldırıldı; önerilen seçenek
  artık toplamı tek kayıt olarak giren "Tek iade olarak gir".
- **Onarım kartı.** Kod düzeltmesi geçmişe dönük çalışmadığı için, o hatayla
  **zaten kaydedilmiş** satırları bulup düzelten bir onarım yazıldı. Ayarlar →
  Veri Yönetimi → "Taksitli İadelerin İşaretini Onar": `Tara` → önizleme →
  `Onar`, ardından bildirimden geri alınabiliyor.
- **Faiz/BSMV (bug #2).** Tarihsiz `GEÇ ÖDEME FAİZİ` satırı ve `Faiz ve Ücretler`
  özetindeki fark (`Faiz ve ücret farkı (ekstrede satırı yok)`) **zaten doğru
  okunuyor**; düzeltme `ea85392` (PR #85, 17 Kasım 2026) ile girmiş ve testi var.
  Kullanıcının yüklediği dört gerçek PDF pipeline'dan geçirilerek doğrulandı.

### Yarım kalan / bekleyen

- **Onarımın çalıştırılması.** Kullanıcının Ayarlar'daki onarımı çalıştırıp
  çalıştırmadığı **bilinmiyor**. Çalıştırılmadıkça kullanılabilir limit
  düzelmez — kod düzeltmesi yalnız bundan sonraki içe aktarmaları etkiler.
  Son bilinen değer: uygulamada **₺160.304,13**.
- **Kalan 3,25 TL.** 2.966,75 = 2.970,00 − 3,25. 2.970 onarımla kapanacak;
  kalan 3,25'in eksik bir faiz/BSMV satırından geldiği **varsayım**. Muhtemelen
  o ekstre PR #85'ten önce yüklendiği için satır eksik kalmış. Doğrulamak için
  ilgili ekstrenin yeniden yüklenmesi gerekiyor.

### Başlanmayan (önceki oturumlardan kalan sırada beklemeyenler)

Bunlar kullanıcıyla konuşuldu ama onay alınmadı; öncelikleri **belirsiz**:

- Yabancı para birimli banka hesaplarının **kur hareketinin** "geçen aya göre"
  karşılaştırmasına girmemesi.
- Ana Sayfa ve Raporlar kartlarının mobildeki sıralaması.
- Ekstre içe aktarma akışının mobilde uçtan uca denenmesi.
- Açık duran **PR #12** ("fix(transactions): Faiz tutarı her zaman brüt kabul
  edilsin") — bu oturumda açılmadı, içeriği incelenmedi, durumu **belirsiz**.

## 3. Sıradaki adım

**İlk yapılacak:** kullanıcıya onarımı çalıştırıp çalıştırmadığını sor ve
sonucu öğren.

1. Kullanıcı uygulamayı açar → **Ayarlar → Veri Yönetimi → "Taksitli İadelerin
   İşaretini Onar" → Tara**.
2. Beklenen çıktı: *"1 taksitli iade (2 taksit satırı) onarılacak; kart borcu
   ₺2.970,00 azalır."* → `Onar`.
3. Beklenen sonuç: kullanılabilir limit ₺160.304,13 → **₺163.274,13**, bankayla
   arada kalan fark tam **3,25 TL**.
4. Fark 3,25 çıkarsa: ilgili Garanti ekstresini yeniden yükletip eksik faiz/BSMV
   satırının geldiğini doğrula. Başka bir rakam çıkarsa bozulmanın başka bir
   şekli var demektir; `findRefundSignFixes`'in yakalamadığı bir durum aranmalı.

## 4. Kararlar ve nedenleri

### Kullanıcının onayladıkları

- **Taksitli iadeler taksitlere bölünmesin, tek kayıt gelsin.** Gerekçesi kendi
  sözleriyle: "zaten direkt limitime ekleniyor iade taksitli de olsa, bir farkı
  olmuyor yani."
- **Bozuk kayıtlar için otomatik onarım yazılsın** (elle silip yeniden yükleme
  ya da yalnız rapor çıkarma seçenekleri yerine). Kullanıcı üç seçenek arasından
  bunu seçti; önizleme + onay + geri alma şartıyla.
- **İşlem tablosundan "alıcı hesap" sütunu kalksın, açıklama genişlesin.**
- **Sistem genelinde 12 px'ten küçük yazı kullanılmasın; işlem başlıkları 14 px.**
- **İşlem listesindeki tüm yazılar aynı boyutta olsun** (sonuç: hepsi 14 px).
- Her değişikliğin **canlıya alınması** ayrı ayrı onaylandı ("canlıya al").

### Yalnızca önerilen / kodlayanın kararı olanlar (onay alınmadı)

- Transferlerde hedef hesabın **Hesap sütununda okun sağında** gösterilmesi
  (`Garanti Business → Ziraat Vadesiz`). Sütun kaldırılırken bilgi kaybolmasın
  diye böyle yapıldı.
- Sütun genişliklerinin yeniden dengelenmesi (açıklama ve tutar sütunları).
- **Avatar baş harfleri (8 px) ve sıralama oklarının ▼ karakteri** 12 px kuralının
  dışında bırakıldı: 20 px'lik dairede iki harf 12 px'e sığmıyor, ▼ ise yazı
  değil ikon. Kullanıcıya bildirildi, itiraz gelmedi ama açık onay da yok.
- Onarımın **ilk taksit tutarını doğru kabul etmesi**: ekstrede/dökümde basılı
  olan tek gerçek rakam odur, bozulma yalnız koda türettirilen taksitlerde.
- Borca bağlı (`debtId`) ve çoklu kategori payı olan grupların onarım dışında
  bırakılıp "elle kontrol et" diye listelenmesi.

## 5. Mimari ve teknik durum

**Teknoloji:** Next.js 16 (App Router, `src/proxy.ts`) · React 19 · TypeScript ·
Tailwind v4 · Zustand · Dexie (IndexedDB) · Supabase (Auth, Postgres + RLS,
Realtime, Storage) · Recharts · Vitest · Playwright. Ayrıntı: `README.md`.

**Komutlar:** `npm test` (1258 test, hepsi geçiyor) · `npm run lint` ·
`npm run typecheck` · `npx playwright test` · `npm run dev`.

### Bu oturumda dokunulan dosyalar

Ekstre içe aktarma (PDF → işlem):

- `src/lib/statement-import/statement.ts` — `StatementInstallment.total`'ın her
  zaman pozitif olduğu kuralı burada yazılı.
- `src/lib/statement-import/garanti-period.ts` — "Dönem İçi İşlemler" dökümü;
  toplamı `Math.abs` ile türetiyor.
- `src/lib/statement-import/odeabank-card.ts` — aynı düzeltme.
- `src/lib/statement-import/classify.ts` — satırları karara çeviren katman.
  `WHOLE_REFUND_SLOT` / `placeWholeRefund` / `dropUnusedSlot`: "Tek iade olarak
  gir" seçeneği, iadenin bağlanabileceği alımlar hesaplandıktan sonra kurulduğu
  için satırı kuran yer bir **yer tutucu** bırakıyor, seçenek sonra onun yerine
  konuyor. Böylece "önerilen" seçeneğin indeksi kaymıyor.
- `src/lib/statement-import/garanti-card.ts` — ticari ekstre; `UNLISTED_FEE_LABEL`
  ve `unlistedFee()` özetle tablo arasındaki faiz/BSMV farkını yakalıyor.

Onarım:

- `src/lib/utils/refund-installments.ts` — `findRefundSignFixes()`: işaretleri
  karışık taksit gruplarını bulur (saf fonksiyon, yan etkisiz).
- `src/store/transactions.store.ts` — `fixRefundSignGroups()`: yamaları yazar,
  TRY damgasını (`amountTry`) yeniler, tek `pushUndo` ile geri alınabilir.
- `src/components/settings/RefundSignRepair.tsx` — Tara/önizleme/Onar kartı.
  `src/app/(main)/settings/page.tsx` içine `InstallmentSplitRepair`'in altına
  takılı. Aynı desenin eski örnekleri: `InstallmentSplitRepair.tsx`,
  `src/lib/utils/installments.ts`.

Arayüz:

- `src/components/transactions/TransactionList.tsx` — tablo sütunları
  (`TABLE_COLS`, `TABLE_MIN_W`), satır hücreleri, mobil satır. Tüm liste yazıları
  `text-sm` (14 px).
- `src/components/transactions/TagBadges.tsx` — etiket rozetleri de 14 px
  (dikkat: Raporlar ve Ana Sayfa'da da kullanılıyor).
- `src/components/dashboard/_NetWorthChart.tsx` — net varlık grafiği ve tooltip;
  `useKeepInViewport()` tooltip'i pencere içinde tutar.
- 100'den fazla dosyada `text-[9px]/[10px]/[11px]` → `text-xs` taraması yapıldı.

### Testler

- `src/lib/statement-import/garanti-period.test.ts` — türetilen toplamın pozitif
  kaldığı.
- `src/lib/statement-import/classify.test.ts` — dönem içi taksitli iade: taksitli
  seçenek yok, önerilen seçenek `−1.485` tek kayıt yazıyor; "ayrı ayrı gir"
  seçilirse üç satır da `−495`.
- `src/lib/statement-import/golden.test.ts` + `__snapshots__/` — ayrıştırıcı
  altın çıktıları (düzeltmeyle birlikte güncellendi).
- `src/lib/utils/refund-installments.test.ts` — onarımın bulma kuralları.
- `src/store/refund-sign-repair.test.ts` — yazma yolu ve geri alma.
- `e2e/refund-sign-repair.spec.ts` — onarım kartının gerçek uygulamada yüklenip
  taranması.

### Git ve dağıtım

- Geliştirme dalı: **`claude/clever-pasteur-yqeg2m`**. Doğrudan `master`'a
  yazılmaz.
- PR'lar **squash** ile merge ediliyor. Bu yüzden uzaktaki dal tepesi yerelin
  atası olmuyor; push reddedilirse çözüm:
  `git fetch origin <dal> && git merge -s ours --no-edit FETCH_HEAD && git push`.
  **Force push yapılmıyor.**
- GitHub'a `gh api` (REST) ile erişiliyor; `gh pr`, `gh issue` gibi porcelain
  komutları bu ortamda çalışmıyor.
- CI kontrolleri: `check`, `e2e`, `database` (+ Vercel). Üretim deploy durumu
  `gh api repos/mylifer/fintrack-os/commits/<sha>/status` ile okunuyor.

## 6. Denenip vazgeçilenler

- **Tooltip'i React state ile konumlandırmak.** `useLayoutEffect` + `useState`
  ile kaydırma hesaplamak çalışmadı. Üç sebep: (a) recharts tooltip bileşenini
  imleç grafiğe girmeden de bir kez render ediyor (`active=false` → `null`), o
  yüzden `[]` bağımlılıklı effect element yokken çalışıp bir daha çalışmıyor;
  (b) konumu recharts, içerik render edildikten **sonra** sarmalayıcının
  `style`'ına React'ten bağımsız yazıyor; (c) sarmalayıcı yeni konuma **geçişle**
  gidiyor, yani style yazıldığı anda ölçülen konum ara kare. Çalışan çözüm: ref
  callback + `MutationObserver` (sarmalayıcı style'ı) + `ResizeObserver` (içerik
  genişliği) + `transitionend`. Tekrar state'li çözüme dönülmesin.
- **Ekran üstünden "Demo Veri Yükle" ile test verisi üretmek** — Playwright
  betiğinde o bölüme ulaşılamadı. Onun yerine `page.evaluate` içinden doğrudan
  IndexedDB'ye (`fintrack-os` veritabanı, `transactions`/`accounts` depoları)
  yazıldı; hızlı ve güvenilir yol bu.
- **Grafiğin en sağından (genişliğin %85'inden sonrası) hover** — tooltip
  açılmıyor; ölçüm için %50–%80 aralığı kullanılmalı.
- **Testleri boruyla çalıştırmak** (`npm test | tail`) — çıkış kodunu gizliyor,
  başarısız koşu başarılı görünüyor. Çıktı dosyaya yazılıp `$?` okunmalı.

## 7. Çalışma şekli (kullanıcının tercihleri)

- **Kullanıcının kodlama eğitimi yok.** Teknik ayrıntı istenirse bile sade
  Türkçe, kısa cümleler; kod yerine "ne oldu, neden oldu, ne değişti".
- Her değişiklik için **ayrı ayrı onay ister**: "Yayınla" = PR aç, "canlıya al" =
  CI yeşilken merge et ve üretim deploy'unu doğrula. Onay almadan canlıya
  alınmaz (açıkça "direkt canlıya al" denirse ayrı).
- **Gerçek uygulamada doğrulama bekler.** Birim testi yeterli görülmüyor;
  tarayıcıda açıp ekran görüntüsüyle göstermek beklenen davranış.
- Daha önce yaptığı düzeltmeler (tekrarlanmasın):
  - Tooltip tüm kartların üstünde olmalı ve kesilmemeli.
  - Taksitli alımda **toplam tutar satır içinde** görünmeli.
  - Tooltip kalemleri "İşlemler" / "Yatırım işlemleri" diye **hiyerarşik**
    başlıklara ayrılmalı, "+9 işlem" gibi kısaltılmamalı.
  - Kenar çubuğundaki değişim satırı **kalın değil normal** yazıyla.
  - Açılır panellerde ilk satır, az önce tıklanan menü öğesinin adını tekrar
    etmemeli.
- Yapılmayacaklar: onay alınmadan canlıya almak; force push; `master`'a doğrudan
  commit; yalnızca testlere bakıp "çalışıyor" demek.

## 8. Riskler ve açık sorular

**Kullanıcıya sorulacaklar**

1. Ayarlar'daki onarımı çalıştırdın mı? Tarama ne gösterdi, kullanılabilir limit
   ne oldu?
2. Kalan fark tam 3,25 TL mi? Öyleyse o ekstreyi yeniden yükleyelim mi?
3. Avatarlardaki baş harfler ve sıralama okları 12 px kuralının dışında kaldı;
   böyle kalsın mı, yoksa avatar daireleri büyütülsün mü?
4. Açık duran PR #12 ile ne yapılacak?

**Doğrulanmamış varsayımlar**

- Kalan 3,25 TL'nin eksik faiz/BSMV satırından geldiği — mantıklı ama **kanıt yok**.
- Bozuk taksit grubunun yalnız bu bir iadede olduğu — onarım taramasının gerçek
  veride ne bulacağı **bilinmiyor**.

**Bilinen sınırlar**

- Onarım, işaretleri karışık grupları yakalar. Hepsi aynı yönde ama **tutarı**
  yanlış olan bir grup varsa yakalamaz.
- "Tek iade olarak gir" seçeneği, iadeyi asıl alıma otomatik bağlamıyor (tutarlar
  birebir eşleşmediği için); kullanıcı aday listesinden seçmeli.
- `TagBadges` 14 px'e çıkarıldı ve Raporlar ile Ana Sayfa'da da kullanılıyor;
  oralarda göz kontrolü **yapılmadı**.
- Bu geliştirme ortamından uygulamanın canlı adresine erişilemiyor (ağ politikası).
  Üretim deploy'u yalnız Vercel'in GitHub'a bildirdiği durumla doğrulanıyor.
