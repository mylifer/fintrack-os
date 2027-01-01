<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:fintrack-kurallari -->

## FinTrack OS — kalıcı kurallar

Devam notu: **`DURUM.md`** (nerede kaldık, sıradaki adım, açık sorular). İşe
başlamadan önce o dosya ve `README.md` okunur.

### İletişim

- Kullanıcının kodlama eğitimi yok. Sade Türkçe, kısa cümleler; kod yerine
  "ne oldu, neden oldu, ne değişti".
- Arayüz metinleri Türkçe ve "sen" dilinde.
- **Kullanıcıdan elle test ya da karşılaştırma istenmez** (kullanıcı talebi,
  24 Ara 2026). Doğrulanması gereken bir şey varsa uygulama kendisi denetler
  (Veri sağlığı taraması) ya da test yazılır; yapılamıyorsa açıkça söylenir ama
  görev olarak verilmez.
- Tasarım örnekleri çalışan HTML sayfası olarak verilir, tuval/görsel değil.

### Onay ve yayın

- "Canlıya al" = PR aç, CI yeşilken squash merge et ve üretim deploy'unu
  doğrula.
- Kullanıcının kalıcı talimatı (4 Ara 2026): her iş bitince onay beklemeden
  doğrudan canlıya alınır. Doğrulama adımları (test, lint, typecheck, gerçek
  uygulamada görsel kontrol) atlanmaz; CI kırmızıysa merge edilmez.
- İstisna: tasarım seçimi istenen işlerde (HTML örnekleri) önce kullanıcının
  seçimi beklenir; seçim gelince uygulanıp doğrudan canlıya alınır.
- Birim testi yeterli değil: değişiklik gerçek uygulamada açılıp görülerek
  doğrulanır (bkz. `verify` skill'i).

### Para ve hesap kuralları

- Tutarlar kuruş (minor) üzerinden hesaplanır: `toMinor` / `toMajor`
  (`src/lib/utils/money.ts`). `===`, `+`, `-` doğrudan ondalık sayıyla kullanılmaz.
- `StatementInstallment.total` **her zaman pozitif büyüklüktür**; yön satırın
  `amount` alanındadır. Türetilen toplamlarda `Math.abs` zorunlu.
- Bir taksit grubu ya tamamen borç ya tamamen iadedir. İşaretleri karışık grup
  her zaman bozuktur.
- Taksitli iadeler taksitlere bölünmez, tek kayıt olarak girilir (banka iadeyi
  limite tek seferde yükler).
- Bir ayrıştırıcı/sınıflandırıcı davranışı değişiyorsa `golden.test.ts` ve
  `__snapshots__/` birlikte güncellenir.
- Geçmiş verideki bozulma kodu düzeltmekle kendiliğinden geçmez. Ayarlar →
  Veri Yönetimi altına **tara → önizleme → onar** desenli bir onarım yazılır ve
  `pushUndo` ile geri alınabilir olur. Örnekler: `InstallmentSplitRepair.tsx`,
  `RefundSignRepair.tsx`.
- Tutar yazan her onarım `amountTry` damgasını da (`baseSnapshot`) yeniler.
- Borca bağlı (`debtId`) ve çoklu kategori payı olan kayıtlara otomatik
  dokunulmaz; "elle kontrol et" diye listelenir.

### Arayüz

- **12 px'ten küçük yazı kullanılmaz.** Tailwind'de en küçük `text-xs`;
  `text-[9px]`, `text-[10px]`, `text-[11px]` yazılmaz. Tek istisna: avatar baş
  harfleri ve sıralama ok karakterleri.
- İşlem listesinde satır yazıları (açıklama, hesap, kategori, tutar) `text-sm`
  (14 px). Etiketler — sütun başlıkları, tarih başlıkları, "Gelecek/Gerçekleşen
  İşlemler" bandı, İade/Planlandı/Onay bekliyor rozetleri — `text-xs` (12 px),
  `font-medium`, soluk renk ve **büyük harfsiz** (`uppercase` ve `tracking-*`
  yok). 12 px büyük harf, 14 px küçük harfle aynı yükseklikte görünür ve
  başlıklar satırlarla yarışır; kullanıcı bunu iki kez görsel hiyerarşi sorunu
  olarak bildirdi.
- İşlem listeleri her yerde `TransactionList` ile, varsayılanlarıyla
  (tablo, çerçeve, kullanıcının liste stili) gösterilir; sayfaya özel eski
  liste/`layout` ayarı yazılmaz (kullanıcı talebi, 5 Ara 2026). Etiket, kişi,
  kategori, bütçe ve abonelik detayları sıkı tabloyu (`dense`) kullanır:
  36 px tek satır, sabit sütunlar, rozet yok; marka/alıcı ikonu var (kullanıcı
  seçimi B1, ikon sonradan istendi).
  İstisna: bilgisayardaki Ana Sayfa "Son İşlemler" kartı eski sade listesini
  kullanır (ikon, açıklama, tarih · hesap · eklenme, etiket, tutar); #224'te
  TransactionList'e çevrilmişti, kullanıcı geri istedi (11 Ara 2026). Telefon
  ana sayfası TransactionList'te kalır.
- Grafik tooltip'leri pencere dışına taşmaz. Recharts tooltip'i React'ten
  bağımsız ve geçiş animasyonuyla konumlandığı için konum düzeltmesi **ref
  callback + MutationObserver + ResizeObserver + transitionend** ile yapılır
  (`src/components/charts/useKeepInViewport.ts`; net varlık ve özet grafikleri kullanır). `useState`/`useLayoutEffect`
  ile çözülmeye çalışılmaz; denendi, çalışmıyor.

- **Her sayfa değişikliği telefona da yansır** (kullanıcı talebi, 7 Ara 2026).
  Bir sayfa değişince telefon görünümü de aynı işte güncellenir (ayrı telefon
  bileşeni varsa o da, ör. `MobileDashboard`) ve 390 px ekran görüntüsüyle
  kontrol edilir. Telefondaki açık uygulama yeni sürümü `UpdateWatcher` ile
  kendiliğinden alır (öne gelince yenilenir). iOS (SwiftUI) uygulaması
  `ios/` klasöründe ayrı bir uygulamadır; web değişikliği oraya kendiliğinden
  geçmez, kullanıcıya söylenir.

- **Pencereler telefonda sağa sola kaymaz** (kullanıcı talebi, 7 Ara 2026).
  Telefonda yazı alanları 16 px (globals.css; iOS daha küçük yazıda odaklanınca
  ekranı büyütüp yatay kaydırıyordu) ve pencere/panel kaydırma kutularında
  `overflow-x-hidden`. `e2e/mobile-shell.spec.ts` bunu denetler.
- **Her pencere, panel ve açılır menü klavyede Esc ile kapanır** (kullanıcı
  talebi, 5 Ara 2026). Pencereler `Modal` / `DialogContent` ya da Radix
  bileşenleriyle yazılır; Esc'i kendileri yapar, `onEscapeKeyDown` ile
  engellenmez. Radix dışı kendi katmanları `useEscapeKey(open, close, ref)`
  (`src/lib/hooks/useEscapeKey.ts`) kullanır: iç içe katmanlarda yalnız en
  üstteki kapanır. Tek istisna uygulama kilidi ekranı. Dışarı tıklamak pencereyi
  kapatmaz (titrer).

### Git

- Geliştirme dalında çalışılır, `master`'a doğrudan commit yapılmaz.
- Force push yapılmaz. PR'lar squash merge edildiği için push reddedilirse:
  `git fetch origin <dal> && git merge -s ours --no-edit FETCH_HEAD && git push`.
- GitHub'a yalnız `gh api` (REST) ile erişilir; `gh pr` / `gh issue` çalışmaz.
- **Paralel sohbetler var** (kullanıcı web ve iOS işlerini ayrı sohbetlerde aynı
  anda yürütüyor). `master`'a başka oturumların PR'ları her an girebilir.
  - Dalı `master` ile eşitlerken `-s ours` **kullanılmaz**: dalda `master`'daki
    yeni değişiklikleri siler ve sonraki PR onları sessizce geri alır (8 Ara
    2026'da #206 böyle kayboluyordu). Doğru yol: `git fetch origin master &&
    git merge origin/master`. Çakışmada yalnız kendi dosyaların için `--ours`,
    o da `git diff <kendi son squash'ın> origin/master -- <dosya>` boşsa.
  - PR açmadan önce `git diff --stat origin/master HEAD` yalnız bu işin
    dosyalarını göstermeli; başka dosyalarda silme varsa PR açılmaz, önce
    eşitlenir.
  - Yukarıdaki `-s ours` yalnız kendi dalının reddedilen push'u içindir.

### Test

- **Web ve iPhone aynı kuralı iki dilde yazar.** Ortak hesaplar (bakiye, net
  varlık, aylık akış, kategori, bütçe, vadeli faiz, stopaj, kart döngüsü,
  tekrarlayanlar) tek girdi/sonuç setiyle sınanır:
  `ios/FinTrackKit/Tests/FinTrackCoreTests/Golden/`. Kural değişirse
  `npx vitest run src/lib/ortak-kurallar.test.ts -u` ile sonuç yenilenir ve
  Swift karşılığı **aynı PR'da** güncellenir; iOS denetimi yeşil olmadan merge
  edilmez. Yeni ortak kural bu sete eklenir.
- `npm test`, `npm run lint`, `npm run typecheck` merge öncesi temiz olmalı.
- iPhone denetiminde yayın için `test` ve `build` yeşil olmalı. `ekranlar`
  bilgi içindir, beklenmez; iPhone arayüzü değiştiyse görüntülere yine bakılır.
- Test çıktısı boruya verilmez (`| tail` çıkış kodunu gizler); dosyaya yazılıp
  çıkış kodu okunur.
- Playwright bu ortamda `executablePath: '/opt/pw-browsers/chromium'` ve
  `--no-sandbox` ile açılır; `playwright install` çalıştırılmaz.
- Test verisi üretmek için arayüzden "Demo Veri" aranmaz; `page.evaluate` ile
  doğrudan IndexedDB'ye yazılır.

<!-- END:fintrack-kurallari -->

## Devir teslim (bütün yapay zekâ araçları için)

Bu projede farklı zamanlarda farklı araçlar çalışır (Claude, Codex, Antigravity).
Ortak hafıza sohbetler değil, bu depodur.

- **Başlarken:** depoyu güncelle, `DURUM.md`'yi ve son commit'leri oku. Not kodla
  çelişirse koda güven ve notu düzelt.
- **İş bitince ya da yarım kalınca**, son yanıttan önce `DURUM.md`'yi güncelle: şu anki
  durum, yarım kalanlar, denenip işe yaramayanlar, kullanıcının kararları ve nedenleri,
  sıradaki adım. Kullanıcıdan hatırlatma ya da onay bekleme.
- `DURUM.md` değişiklik listesi değildir, onu git tutar. En üstte güncel durum durur;
  eskiyen ayrıntı kısaltılır ya da silinir (git geçmişinde kalır).
- Kalıcı kurallar `DURUM.md`'ye değil bu dosyaya yazılır.
- Not, kodla aynı PR'da gider; yalnızca not değiştiyse de PR açılır (`[skip ci]` kullanılmaz).
- Depo **herkese açık**: şifre, anahtar, gerçek kişisel veri (ad, e-posta, konum, tutar) yazılmaz.
- `.devir/denetle.sh` bunu kendiliğinden denetler: kod değişip not güncellenmediyse
  işi bitirmeden seni bir kez geri gönderir. Kaldırma, devre dışı bırakma.
