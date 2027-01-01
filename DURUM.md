# Devir Notu — FinTrack OS

> Son güncelleme: 1 Ocak 2027. Bu not, bu projeyi hiç görmemiş bir yapay zeka
> aracının kaldığı yerden devam edebilmesi için yazıldı. Yalnızca doğrulanmış
> bilgiler içerir; emin olunmayanlar **belirsiz** diye işaretlidir. Kalıcı
> kurallar `AGENTS.md`'de; bu dosya "nerede kaldık" notudur.

## BURADAN DEVAM ET (27 Aralık 2026)

Kullanıcı geliştirmeyi başka bir bilgisayardan, başka bir Claude hesabıyla
sürdürecek. Yeni oturum önce `AGENTS.md`'yi ve bu bölümü okur; alttaki bölümler
geçmişin ayrıntısıdır, gerektikçe bakılır.

### Durum

- Bu not artık kendiliğinden denetleniyor: kod değişip `DURUM.md` güncellenmezse
  `.devir/denetle.sh` ajanı işi bitirmeden geri gönderir (kullanıcı isteği, 27 Ara
  2026; Claude Code, Codex ve Antigravity için, bütün projelerinde aynı).
- Yarım kalan iş yok. Her şey `master`'da ve canlıda
  (https://fintrack-os-ten.vercel.app).
- iPhone uygulamasının adı FinTrack, ikonu cüzdan. App Store Connect /
  TestFlight'taki ad "iOS adı" iş akışından değişir (`ios-ad.yml` →
  `UYGULAMA_ADI`; sonuç iş günlüğünde). Kullanıcı yalnız "FinTrack" istedi
  (1 Oca 2027); mağazada aynı adlı uygulamalar var, Apple reddederse başka adı
  kullanıcı seçer.
- iPhone'da uygulamaya geri dönünce logo yerine "Günün özeti" çıkar (kullanıcı
  seçimi, 27 Ara 2026; örnekler `tasarim/donus/index.html`, 10 numara). İlk
  açılıştaki logo animasyonu aynıdır. Kod: `ios/FinTrack/App/WelcomeBack.swift`,
  örtü sırası `AppLock.swift` → `SecureOverlay`.
- iPhone ekran görüntüleri iş günlüğünde de var ("Ekran görüntüleri (günlükte,
  küçültülmüş)" adımı, SHOT-BEGIN/base64); ek dosya indirilemeyen ortamda
  oradan bakılır.
- Veritabanı 0045'e kadar uygulandı.
- **Ay/yıl değişimi (1 Oca 2027):** sayfalar yayın sırasında hazırlandığı için
  ay değişince Ana Sayfa, Raporlar, Bütçeler ve Banka Masrafları eski ayın adıyla
  gelip baştan çiziliyordu. Bugüne bağlı etiket `BrowserDate` ile yazılır
  (`e2e/month-change.spec.ts`). Ayın 1'inde kırılan beş test de düzeltildi; yeni
  testte "dün", "bu ayın 3'ü" gibi tarihler ayın 1'i düşünülerek seçilir.
- **Yeni kayıt kapalı** (kullanıcı kararı, 27 Ara 2026). Aile paylaşımına hesabı
  olmayan biri davet edilecekse Supabase → Authentication ayarından geçici olarak
  açılır; `/register` ayarı kendisi okur, kod değişmez.
- "Kendi enflasyonun" sayfası yapılmadı: kayıtlar Temmuz 2026'da başlıyor, geçen
  yılla kıyas en erken Temmuz 2027'de anlamlı olur.
- `ios-testflight-tekrar.yml` gerçek bir "Mac bulunamadı" durumunda henüz
  çalışmadı (son yükleme ilk denemede geçti). İlk böyle yüklemede bakılır.

### Kalan işler

**Küçük işler** (önerildi, kullanıcı henüz onay vermedi)

Şu an yok.

Biten küçük işler (26-27 Ara 2026):
- Canlıda `error_logs` tablosunun ekleme izni eksikti, site hataları hiç
  kaydedilmiyordu. 0020'deki izin satırı canlıda yeniden çalıştırıldı (yeni
  migration gerekmedi).
- Güvenlik denetiminden kalan S9 ve S10 (`0045_revoke_legacy_grants.sql` ve
  Supabase giriş ayarları), kullanıcı onayıyla.
- Açılış borcunda gelecek taksit olan kartta "bankayla tutmuyor" uyarısı yanlış
  çıkıyordu; testle doğrulandı ve düzeltildi (`opening-installments.ts`, #303).
- Güvenlik denetiminin önerileri uygulandı: geri almada çalışma alanı denetimi,
  PIN'de yanlış deneme beklemesi, `0043_security_hardening.sql` (üye kalıcı
  silemez, yedek sınırı, hata kaydını okumak iki adımlı giriş ister), iPhone'da
  widget verisi cihaza bağlı ve çıkışta öneri listesi temizliği.
- PR #270 kullanıcı onayıyla kapatıldı.

**Kullanıcıdan örnek bekleyenler** (acele yok, hatırlatılıp durulmaz)

3. Yemek siparişi: iptal/iade maili, kuponsuz mail, Yemeksepeti dışındaki
   uygulamalar.
4. Ekran görüntüsünden okuma: henüz desteklenmeyen bankaların 1-2 görüntüsü.

**"Şimdilik kalsın" denen fikirler** (kendiliğinden başlanmaz)

5. **Ekstrede yalnız şüpheli satırlar sorulsun.** Sıradaki iş için öneri bu:
   kullanıcının asıl sıkıntısı işlem ekleme yükü. Önce bugünkü akış sade Türkçe
   anlatılır, 3 HTML örneği hazırlanır, seçim beklenir.
6. Düzenli ödemelerin (yalnız seçilenlerin) kendiliğinden kaydı.
7. Düzeltmeden öğrenme ("Bu işyerini hep böyle yapayım mı?").
8. Yemeksepeti maillerinin kendiliğinden gelmesi: Hotmail'de tek iletme kuralı →
   Resend'in verdiği adres → Orbit. Başlanmadı; Resend ücretsiz planının mail
   almayı kapsadığı doğrulanmadı. Kullanıcı bunu ya da maillerden toplu CSV
   çıkarmayı öteki hesabından yürütebilir. CSV başlığı:
   `Restoran;Tarih;Tutar;Sipariş no;Uygulama;Ödeme`.
9. Konuşulup karar verilmeyenler: Apple Pay ödemesinin kendiliğinden düşmesi,
   fiş fotoğrafından tutar/tarih okuma, eksik ekstre hatırlatması, "hangi kartla
   ödeyeyim".

**Elenenler:** banka SMS'i (her harcamada gelmiyor); yeni uyarı türleri (gereksiz
uyarı kullanıcıyı rahatsız ediyor).

### Yeni hesapta bir kez yapılacak ayarlar

Bunlar GitHub'da durmaz, Claude hesabının ortamına bağlıdır. Anahtar ya da şifre
sohbete ve bu depoya **yazılmaz** (depo herkese açık).

- **GitHub:** bu depoya erişimi olan GitHub hesabı bağlanır, Claude GitHub
  uygulaması depoda yetkili olur. Yoksa dal gönderilemez, PR açılamaz.
- **Ortamın gizli anahtarları:** `api.vercel.com` (yayını doğrulamak) ve
  `api.supabase.com` (veritabanı değişikliği uygulamak). Kod yazmak ve yayınlamak
  için şart değil: yayın GitHub'dan kendiliğinden çıkar, durumu GitHub'ın
  `deployments` kaydından da okunur.
- **İzin verilecek adresler:** `fintrack-os-ten.vercel.app` (canlı siteyi
  açmak), `www.tcmb.gov.tr` ve `www.tefas.gov.tr` (fiyat/TÜFE işlerinde).
- Apple, TestFlight ve Supabase yayın ayarları GitHub ile Vercel'de kayıtlı;
  bilgisayar ya da Claude hesabı değişince yeniden kurulmaz.
- **Bulut ortamında uçtan uca test:** depo ayarında tarayıcı yolu yoktur. Köke
  geçici `pw.local.config.ts` yazılır (`playwright.config`'i genişletip
  `launchOptions`'a `executablePath: '/opt/pw-browsers/chromium'` ve
  `--no-sandbox` ekler), `npx playwright test -c pw.local.config.ts <dosyalar>
  --trace off` ile koşulur, sonra silinir; commit edilmez.

## Seyahatler (27 Aralık 2026)

- Menü → Planlama → Seyahatler (`/trips`, iPhone'da aynı yerde). Ad ve iki tarih
  yazılır; o günlerdeki giderler kendiliğinden sayılır. Bağ işlemlere yazılmaz,
  her seferinde hesaplanır.
- Sayılmayanlar: borç ödemesi, abonelik, düzenli ödeme (tekrarlayan şablonu olan
  ya da 6 ayda en az 3 ay benzer günde benzer tutarla yinelenen). Ekranda nedeniyle
  listelenir, "Ekle" ile alınır. Önceden alınan bilet/otel "Harcamaları seç" ile
  eklenir; günlük ortalamaya girmez.
- Taksitli alışveriş alış gününe toplam tutarıyla sayılır; bağlı iade, iade ettiği
  alışverişle aynı yere yazılır.
- Kural `src/lib/trips/index.ts` ↔ `Trips.swift` (ortak test setinde `trips`),
  tablo `0044_trips.sql`, yedeğe ve işlem geçmişine dahil.

## Tek cümleyle ekleme, iPhone Yıl Özeti, yedek kopyası (26 Aralık 2026)

- **Tek cümle:** yeni işlem penceresinin üstünde bir alan. "dün migros 1.250,50
  bonus" yazınca tutar, tarih, hesap, açıklama ve kategori dolar; kullanıcının
  elle değiştirdiği alan ezilmez. Kural `src/lib/quick-entry.ts` ↔ `QuickEntry.swift`
  (ortak test setinde `quick`), form doldurma `form/quick-fill.ts` ↔ `QuickFill.swift`.
  İnternete bir şey gönderilmez, yapay zeka kullanılmaz.
  - Birden çok hesaba uyan ad ("garanti") hesap seçmez, uyarı gösterir. Para birimi
    hesaba uymazsa tutar yazılmaz.
  - Son işlem cümleyle eklendiyse pencere bir dahakine bu alanla açılır.
  - Siri: "FinTrack'e ekle" → "Ne ekleyeyim?" → form dolu açılır, kaydeden kullanıcıdır.
- **iPhone Yıl Özeti:** `YearSummary.swift` ↔ `year-summary.ts` + `bank-fees.ts`
  (ortak sette `year`). Menü → Analiz ve Raporlar → Diğer raporlar.
- **Yedek kopyası (iPhone Ayarlar):** kullanıcı bir klasör seçer; uygulama açılıp
  veriler tazelenince, son kopya 7 günden eskiyse yenisi yazılır (telefon kapalıyken
  çalışmaz). Yazılan dosya geri okunup denetlenir, son 8 kopya durur, yalnız kendi
  dosyalarını siler. İki hafta yazılamazsa Ana Sayfa "Dikkat"te çıkar. Dosya sitenin
  yedeğiyle aynı biçimde (`BackupFile.tables`, ortak sette `backup`) ve şifresizdir.
- **Gece hatası (düzeltildi):** Aylık ve Yıl Özeti "bugün"ü yayın sırasında sunucuda
  hesaplıyordu, tarayıcınınkiyle uyuşmayınca sayfa baştan çiziliyordu (`useMounted`).

## iPhone açılış animasyonu: "Yelpaze ve isim" (26 Aralık 2026)

- Kullanıcı 5 örnekten 1 ile 4'ün birleşimini istedi (`tasarim/acilis/index.html`,
  6 numara; süreler oradakiyle aynı). Kod `ios/FinTrack/App/SplashLogo.swift`.
- Core Animation katmanları: açılışta ana akış sekmeleri kurarken meşgul, SwiftUI
  animasyonu takılırdı.
- Logo üç yerde görünebilir (başlangıç, Face ID kilit penceresi, ön kurulum
  perdesi); hepsi `SplashClock`'a bakar, animasyon yer değiştirse de sürer. Face ID
  hemen sorulur; kilit düğmesi animasyondan ve Face ID'den sonra görünür.
- 1,2 sn; ön kurulum daha erken biterse animasyonun sonu beklenir. "Hareketi Azalt"
  açıksa duran logo. Denetim görüntüsü: `42-acilis` (`-splashstrip`).
- **Açılış, kilit ve gizlilik perdesi tek sayfadır** (`SecureScreen`; kullanıcı
  talebi): Face ID okunurken iPhone uygulamayı "etkin değil" sayar ve perde gelir;
  eskiden perde ve kilit ayrı tasarımdı, sayfa değişmiş gibi görünüyordu. Şimdi
  hepsi animasyonun son karesi; kilitte yalnız alttaki düğme eklenir, örtü solarak
  kalkar. Görüntüler: `24-kilit`, `43-perde`.
- Sitede açılış ekranı yok; değişmedi.

## Abonelikler: yenileme takvimi, logolar; iPhone adı FinTrack (25 Aralık 2026)

- **Takvim** web'de (bilgisayar + telefon) ve iPhone'da: ay ızgarası, güne dokununca
  o günün abonelikleri, yanında/altında ayın listesi. Kural
  `src/lib/utils/subscription-renewals.ts` ↔ `SubscriptionRenewals.swift` (aynı
  testler): aktif tekrarlayan şablon varsa tarih ondan, yoksa son ödemeden
  (1/3/6/12 ay). Beklenen günü 45 gün geçen abonelik bitmiş sayılır.
- **Dönem kuralı (26 Ara):** abonelik aylık sayılır; 3/6 aylık için aralık iki kez
  üst üste, yıllık için bir kez görülmeli, tutar benzemeli, arada benzer ödeme
  olmamalı. Kullanıcının ara verip yeniden aldığı aylık aboneliği "3 ayda bir"
  sanılıp sıradaki ay takvimde çıkmıyordu.
- **Logolar:** iPhone Abonelikler sayfası logoyu hiç istemiyor, baş harf çiziyordu;
  artık işlem satırıyla aynı sıra (`SubscriptionIcon`). Web'de siyah logolar koyu
  temada görünmüyordu; ayrıca 17 marka eklendi (Claude, Strava, 1Password…).
  Gömülü logosu olmayanlar (Disney+, Exxen, tanınmayan adlar) sitede yalnız
  Ayarlar'daki "İnternetten logo getir" açıksa logolu.
- **Ad:** iPhone uygulamasının görünen adı Orbit → FinTrack. App Store Connect /
  TestFlight'taki kayıt adı ayrıdır (`ios-ad.yml`). Kod içi `orbit` adları (site
  köprüsü) bilerek kaldı: eski sürümler de onu kullanıyor.
- **İkon:** kullanıcı 10 adaydan "Cüzdan"ı seçti; iPhone ikonu, giriş/kilit ve açılış
  ekranında. Sitede de aynı çizim (`public/icons`, `apple-icon.png`,
  `favicon.ico`; sekme ikonu küçük olduğu için yakın kadraj).
- Yenileme kuralı ortak test setinde (`Golden`, `subscriptions`).
- Bilinen: aynı markanın iki ayrı ödemesi (Apple iCloud + Music) "zam" sayılabiliyor
  (`detectPriceChange` art arda iki ödemeye bakar). Dokunulmadı.

## Dar inceleme (24 Aralık 2026)

Kapsam: 22 Aralık'tan beri değişen kayıt yazan kod + 8 Aralık'tan beri
eklenenlerin güvenliği. Dosya bölme işleri satır satır karşılaştırıldı, kural
kaybı yok. Veritabanı kuralları ve fiyat uçlarında açık bulunmadı.

- **Web (düzeltildi):** "Sorun değil" kararları aynı tarayıcıda hesap değişince
  öbür hesaba gidebiliyordu (`storage-cleared.ts` olayı + kayıtlar yüklenmeden
  eşitleme başlamaz). Saati ileri cihazın kararından sonra verilen karar
  kayboluyordu.
- **iPhone:** işlem kaydının eylem kimliği artık göreve bağlı (`UserAction`).
  Ortak değişkenken art arda onaylanan iki işlem tek eylem yazılıyor, birini geri
  almak ikisini de geri alıyordu. Çok adımlı işler (faiz + stopaj, kart günü,
  hesap + plan) tek `UserAction.run` içinde. Eski kayıtlar düzeltilmedi. Doğrudan
  yazılan satırın kuyruktaki eski sürümü de düşer (`Outbox.dropSuperseded`).
- **Paket:** `es-toolkit` 1.54.0 (grafik kütüphanesinin yardımcısı, bilinen açık).
  Öbür paketlere dokunulmadı.

## iPhone denetimi kısaltıldı (24 Aralık 2026)

- Tek makinede sırayla ~1 saat sürüyor, 60 dk sınırını aşınca iptal oluyordu.
  `ios.yml` artık yan yana: `test`, `build` (ikisi yayın şartı) ve sonrasında 2
  makinede `ekranlar` (görüntüler + ölçüm; hep bilgi amaçlıydı, beklenmez).
- **GitHub bazen boş Mac vermez:** iş 15-20 dk sırada bekleyip hiç başlamadan
  düşer ("not acquired by Runner"). Kod hatası değildir. TestFlight yüklemesi bu
  durumda kendiliğinden yeniden denenir (`ios-testflight-tekrar.yml`, 10 dk
  arayla en çok 8 deneme); gerçek hata yeniden denenmez. `ios.yml` denetimi
  denenmez, elle `rerun-failed-jobs`.
- Dış paketlerin derlenmişi saklanır, simülatör derlemesi yalnız arm64. Test ve
  ekran sayısı değişmedi.

## Bankayla tutmayan bakiyeler (24 Aralık 2026)

- Kullanıcı: "sürekli benim manuel test etmem gereken açıklar kalmasın". Kart
  limitini bankayla elle karşılaştırması artık istenmez.
- Veri sağlığı taraması her hesabın **en son yüklenen ekstresini** güncel
  kayıtlarla yeniden kıyaslar (`statement-import/bank-balance-check.ts`, kontrol
  kimliği `banka`). Fark varsa başlıktaki "N sorun"a girer; Ayarlar'da nedeni ve
  tek tıkla düzeltmesi açılır (`BankBalanceCheck`, `StatementDiffExplainer`).
- Sessiz: 1 ₺ altı fark, arşivli hesap, ekstreden sonraki güne Bakiye Eşitle.
  Ekstresi yüklenmemiş hesap denetlenemez. iPhone'da yok.
- İade onarımı yapılan kartın limiti 5 Aralık'ta doğrulanmıştı; açık iş değil.

## Gelirine göre harcama hızı (24 Aralık 2026)

- Tahmin → Projeksiyon'da Bakiye Projeksiyonu'nun yanında, yarı yarıya
  (`IncomePaceCard`, kullanıcı seçimi 2); telefonda altında. Gelir çizgisi ve
  kesikli ay sonu tahmini. Süre/Kapsam seçiminden bağımsız, hep bu ay. Öbür
  görünümlerde (Takvim, Defter…) çıkmaz.
- **Ana Sayfa'ya ve sayfanın tepesine konmaz:** ikisi de denendi, kullanıcı
  istemedi. Kural: `lib/utils/income-pace.ts` (dosya başındaki açıklama).
- Günlük hıza katılmayanlar: tekrarlayan ödemeler, taksitli alımlar, gelirin onda
  birini aşan tek kalemler. Tahmin ayın 8'inde başlar. iPhone'da yok (kayıt
  tutarlılığını etkilemez).
- Tasarım örnekleri kullanıcıya **HTML sayfası** olarak verilir, tuval/görsel
  olarak değil (kullanıcı talebi).

## "Sorun değil" bütün cihazlarda (24 Aralık 2026)

- Veri sağlığındaki "Sorun değil" ve "Taksit değil" kararları artık
  `health_ignored` tablosunda (migration 0042, kişisel). Aynı bulguda en son
  karar kazanır; "Yeniden göster" de bir karardır (satır silinmez).
- Web: `data-health/dismiss.ts` (cihaz) + `ignore-cloud.ts` (birleştirme);
  açılışta ve uygulama öne gelince eşitlenir. Eski yerel kararlar kendiliğinden
  buluta taşınır. iPhone yalnız okur (`AppModel.healthIgnored`).
- "Başlıkta gösterme" / "Ana sayfada gösterme" bilerek cihaza özel kaldı.
- Öteki fikirler konuşuldu, şimdilik önemli görülmedi: ekstrede yalnız şüpheli
  satırlar, düzenli ödemelerin kendiliğinden kaydı, düzeltmeden öğrenme,
  Yemeksepeti maillerinin Resend + Hotmail kuralıyla kendiliğinden gelmesi.

## Yemeksepeti sipariş mailinden restoran adı (24 Aralık 2026)

- Ekstrede yalnız "Yemeksepeti" yazar. Sipariş mailinin PDF'i Ekstre Yükle'den
  (ya da iPhone'da Paylaş → Orbit) verilir; restoran adı harcamanın
  **açıklamasına** yazılır, alıcı değişmez (kullanıcı seçimi).
- `lib/orders/order-mail.ts` okur, `order-match.ts` eşler, ekran `OrderMatchStep`.
  Karttan çekilen tutar maildeki "Toplam"dır; "İndirim" ikinci kez düşülmez.
- **Kesin** = tutar kuruşu kuruşuna aynı + sipariş günü ya da en çok 3 gün
  sonrası + kayıtta uygulamanın adı + iki yönde tek aday. Belirsiz olan sorulur,
  uymayan yazılmaz. Yeni kayıt açılmaz; geri alınabilir.
- "Restoran; Tarih; Tutar" (isteğe bağlı Sipariş no, Uygulama) başlıklı
  CSV/Excel listesi de okunur: çok mail topluca listelenirse bu yol kullanılır.
- Uygulama harcamalarında açıklama geçmişten öğrenilmez (`isFoodPlatform`).
- **Açık:** iptal/iade maili, kuponsuz mail ve öteki uygulamaların maili
  görülmedi; örnek bekleniyor. Eşleştirme yalnız açık olan alanda yapılır.

## iPhone'daki değişiklikler İşlem kaydı'nda (23 Aralık 2026)

- iPhone her ekleme/düzenleme/silmede `activity_log`'a satır yazar
  (`FinTrackCore/ActivityLog.swift`, web `sync/activity.ts` karşılığı; ortak
  test setinde "activity"). iPhone'da ekranı yok; web'de görülür ve geri alınır.
- Aynı eylemin satırları tek `batchId` taşır (`UserAction.run`; iç içe çağrı
  dıştaki eyleme katılır). Satır, anlattığı değişiklik buluta gidene kadar çevrimdışı
  kuyrukta bekler; değişiklik reddedilirse kayıt da düşer. Bekleyen sayısına girmez.
- Web geri alma, damgaları metin değil an olarak karşılaştırır (`Z` / `+00:00`).
- Yalnız bundan sonraki değişiklikler görünür.

## İşlem kaydı: liste ve ayrıntı (23 Aralık 2026)

- Ayarlar → Geçmiş. Dört örnekten kullanıcı **D**'yi seçti: solda eylemler
  (banka logosu, ne olduğu, gün), sağda ayrıntı (eklenenler, eski → yeni, geri
  alınca ne olacağı). Dar ekranda ayrıntı listenin yerine açılır.
- Anlatım `lib/activity-view.ts` (saf): ekstreden sonraki 5 dk içinde aynı
  hesaba atılan mutabakat damgası ekstre satırına katılır ve birlikte geri
  alınır. Gün artık yerel (`localDay`); eskiden 00:00–03:00 arası önceki güne
  düşüyordu.
- Adı olmayan kayıtlar "Adsız kayıt" görünmez (`entryLabel`): Ödeme Takibi'nin
  ay kaydı kart/borç + ay ve ne olduğuyla ("Kasım 2026 ödemesi atlandı"), bütçe
  kategorisiyle anılır; geri almada para hareketi olmadığı yazılır.
- Test: `activity-view.test.ts`, `e2e/activity-log.spec.ts`.

## iPhone: "Paylaş → Orbit" ile ekstre yükleme (23 Aralık 2026)

> Kullanıcının asıl derdi işlem girmek. SMS'ten kayıt önerildi, "her harcamada
> SMS gelmiyor" diye elendi. Üç adımlı plandan (1 paylaş, 2 yalnız şüphelileri
> sor, 3 düzenli ödemeleri kendisi yazsın) **1'i** seçti; 2 ve 3 başlanmadı.

- **Akış:** banka uygulaması → Paylaş → Orbit (`FinTrackShare` eklentisi) →
  dosya ortak keychain'e (`ShareInbox`, 512 KB parçalar; TestFlight imzasında
  App Group yok) → uygulama açılır, `StatementImportView` sitenin
  `/ekstre-yukle` sayfasını WKWebView'da açar → `window.__orbitImport` ile
  dosyayı verir. Okuyucu tek yerde (web) kalır, dosya sunucuya uğramaz.
- **Web:** `lib/orbit-bridge.ts`, `useOrbitInbox.ts` (kayıtlar yüklenmeden
  'ready' demez; iPhone'da açık alana geçer; aynı paket iki kez okunmaz),
  `StatementImport` `incoming`. Alt menü uygulama içinde gizli
  (`data-orbit-hide`). Girişten sonra ekstre sayfasına dönülür.
- **Oturum ayrı:** sayfada bir kez giriş gerekir (uygulamanın oturumu
  paylaşılmaz; aynı yenileme anahtarını iki taraf kullanırsa ikisi de düşer).
  WebKit'in 7 günlük çerez sınırı için kapanışta süre uzatılır (`keepSession`).
  Çıkışta sayfa verisi ve bekleyen dosya silinir.
- **Yalnız gerçek telefonda görülebilir:** paylaşım listesinde Orbit, keychain
  aktarımı, "Ekstren hazır" bildirimi. Eklenti uygulamayı kendisi açamaz (Apple
  izin vermiyor); bildirime dokununca açılır, izin yoksa "Şimdi Orbit'i aç" yazar. Simülatörde imza olmadığı için denenemedi.
- Test: `ShareInboxTests.swift`, `orbit-bridge.test.ts`, `e2e/orbit-share.spec.ts`.

## Bakım: kod sağlığı ve ortak kural testleri (22 Ara 2026)

> **Durum: bitti.** #287 canlıda; bu iş onun ardından.

- **Ortak test seti:** `Golden/girdi.json` + `sonuc.json`; web
  `ortak-kurallar.test.ts`, iPhone `SharedRulesTests.swift` aynı sonucu bekler.
- Setin bulduğu fark düzeltildi: tek bir kur gelmezse (0) iPhone dövizi 0 ₺
  sayıyor, `amountTry`ye kalıcı 0 yazabiliyordu; artık web gibi "kur yok".
- Kullanılmayan paketler kaldırıldı (`@iconify/react`, `zod`, `shadcn`,
  `@types/recharts`); geliştirme paketlerindeki güvenlik uyarıları kapatıldı.
- **Yapılamadı:** Supabase sızmış parola kontrolü yalnız ücretli planda.
- Sonraya: büyük dosyalar (kayıt deposu, ekstre yükleme, eşitleme, iOS
  `AppModel`) o alanda iş oldukça bölünür.

## Beş yeni özellik (22 Aralık 2026)

> **Durum: bitti.** Ekranlar yalnız web'de. Kullanıcı kararı: iPhone'a yalnız
> **veri tutarlılığını** etkileyen kurallar taşınır, gösterim özellikleri değil.

- **iPhone'a taşınan:** ödenmiş tekrarlayan dönemleri tanıma
  (`FinTrackCore/RecurringSettle.swift` = web `recurring-settle.ts`; **biri
  değişirse öteki de değişir**, testleri aynı girdilerle). Yoktu: iPhone'da
  "Kaydet" elle ödenmiş dönemi ikinci kez yazabiliyordu.
- Taksitli alımda iade notu bütün taksitlere yazılır (`expected-refund-actions.ts`);
  grup iPhone'da düzenlenince bekleme kaybolmaz.
- **Bunu alsam ne olur?** Tahmin başlığındaki düğme (`PurchaseSimModal`,
  `purchase-sim.ts`): kart limiti, ay ay taksit yükü, tahmini varlık. Kayıt yok.
- **Taksitlerin ne zaman bitiyor?** Tahmin'in altında (`InstallmentEndsCard`,
  `installment-ends.ts`); süre seçiminden bağımsız.
- **Banka Masrafları** `/reports/bank-fees` (`lib/reports/bank-fees.ts`): "Banka
  Giderleri" kategorisi ya da bankaya özgü açıklama. Yalın "ücret"/"aidat"
  sayılmaz (muhasebe ücreti, apartman aidatı).
- **Yıl Özeti** `/reports/yearly` (`lib/reports/year-summary.ts`), kurallar Aylık
  Özet ile aynı; Ocak ayında biten yıl açılır. Ortak parçalar `summary-bits.tsx`.
- **Beklenen iade** (`expected-refund.ts`): İade İşle → "Bekliyorum". Bilgi alımın
  **notuna** tek satır yazılır (eşitlenir, DB değişikliği yok); iade girilince
  türetilerek kapanır, 14 günden sonra bildirimde "İade gelmedi".
- Test: `money-insights.test.ts`, `e2e/money-insights.spec.ts`.

## CI: uçtan uca testler dört makinede (22 Aralık 2026)

> `ci.yml` `e2e` işi `--shard=N/4` ile bölündü; test çıkarılmadı. Merge öncesi
> **dört** `e2e (N)` işi de yeşil olmalı. Depo herkese açık, dakika sınırı yok;
> gizliye alınırsa ayda 2.000 dk sınırı gelir (Aralık kullanımı ~12.000 dk).

## Hesap detayı: Gelir/Gider aramaya uyar (22 Aralık 2026)

> **Durum: bitti.** Üstteki Gelir/Gider artık arama ve filtre sonucuna göre
> hesaplanır (işlem sayısı zaten uyuyordu). Kural İşlemler özetiyle aynı.
> Test: `e2e/tx-search-footer.spec.ts`.

## Vadesiz döküm: kendi başka bankandan gelen para (22 Aralık 2026)

> **Durum: bitti.** Yalnız web.

- Odeabank dökümünde Yapı Kredi'den gelen 5.950 ₺ "Takip dışı" sayılıp
  girilmiyordu: gelen parada o bankanın **kartları** aday sayılmıyor, başka hesap
  yoksa satır sessizce atlanıyordu. Artık her zaman transfer ve sorulur; o
  bankadaki hesaplar önce, kartlar sonra listelenir. Tek vadesiz hesap varsa
  önerilir, kart önerilmez. Elle seçilen kaynak da karşı taraf adıyla yazılır,
  sonraki dökümde hatırlanır (`classify-account.ts`, `manual-options.ts`).
- Karar gerektirmeyen bilgi satırları (Oksijen aktarımı) "Karar bekliyor"
  yazıyordu; şimdi "Kayda girmez".

## Veri sağlığı "Sorun değil" + tekrarlayanda ödenmiş dönemler (22 Aralık 2026)

> **Durum: bitti.** Yalnız web; iPhone'a geçmedi.

- **"Sorun değil"** (kullanıcı: "sorun diye bulduğu şeyler sorun değil"): Veri
  sağlığındaki her bulguda düğme, listede birden çok varsa "Hepsi sorun değil
  (N)". Bulgu listeden, "Onar"dan ve başlıktaki sayıdan çıkar; "Yeniden göster"
  geri getirir. Ortak parça `components/settings/HealthIgnore.tsx`, kimlikler
  `lib/data-health/dismiss.ts` (`check:key`, localStorage
  `fintrack:health-ignored`, **cihaza özel**). Mağazadaki onarımlar gizlenen
  grupları `skip` ile atlar. Demo kalıntılarında yok (onlar bulgu değil).
- **Ödenmiş dönemler** (`lib/utils/recurring-settle.ts`): bekleyen dönem yalnız
  "Onayla/Atla" ile kapanıyordu; kullanıcı iki aylık muhasebe ücretini 11
  Aralık'ta tek ödeme girdi, "3 dönem birikti" kalkmadı (Onayla'ya bassa çift
  yazılırdı). Artık defterdeki ödemeler en eski dönemden başlayarak dağıtılır;
  tutarı tam denk tek ödeme birden çok dönemi kapatır. Türetilir, veriye
  yazılmaz: ödeme silinirse dönem geri açılır. Güçlü eşleşme alıcı/ad, zayıf
  eşleşme kategori/ortak kelime + tam tutar. Bekleyen sayan her yer
  `store/recurring-settled.ts` okur (`useSettledRecurring`, `dueRecurring`);
  şablonu düzenleyen yer ham kaydı kullanır.
- Tutar değişikliği önerisi iki dönemlik ödemeyi "%100 zam" sanabiliyordu; üst
  sınır 2 → 1,8 kat.
- **Belirsiz:** kullanıcının gerçek muhasebe kaydı görülmedi (veriye erişim
  yok); tutar tam denk değilse ya da ad/kategori/alıcı hiç ortak değilse
  tanınmaz.
- e2e: `data-health.spec.ts`, `less-manual-work.spec.ts`.

## Daha az elle iş: otomatik mutabakat, bütçe önerisi, tutar değişikliği (20 Aralık 2026)

> **Durum: bitti.** Kullanıcı "5 6 7 yap" dedi. Yalnız web; iPhone'a geçmedi.

- **Ekstre sonrası otomatik mutabakat** (`statementStamp` in
  `lib/statement-import/bank-diff.ts`, `StatementImport.tsx` → `autoStamp`):
  onaydan sonra `bankDiff` farkı kuruşu kuruşuna 0 ise hesaba damga atılır
  (`through` = kesim/dönem sonu, `balance` işaretli: kartta borcun eksisi,
  `diff: 0`). Kayıtlardan ayrı bir `localBatch`'te yazılır; hata onayı bozmaz.
  Geri al damgayı da eski listeye döndürür (`done.undo`). Bitti ekranında yeşil
  "Bakiye bankayla kuruşu kuruşuna tuttu" satırı. Fark varsa hiçbir şey
  yazılmaz (fark açıklayıcı eskisi gibi).
- **Bütçe önerisi** (`lib/utils/budget-suggest.ts`): bütçe penceresinde seçili
  kategorilerin son 3 TAM ay ortalaması (`calcBudgetSpent` ile — bütçe çubuğuyla
  aynı ölçü), defterin ilk ayından önceki aylar sayılmaz; 1.000 altı 50'ye,
  üstü 100'e yukarı yuvarlanır. "₺X kullan" limiti doldurur.
- **Tutarı değişen tekrarlayan** (`lib/utils/recurring-price-change.ts`):
  etkin şablonun son 60 gündeki son gerçek ödemesi (aynı hesap/tür/para;
  alıcı ya da açıklama kelime kelime önek eşleşmesi: "Netflix" ↔ "NETFLIX.COM
  4412") şablonun o aydaki tutarından farklıysa ve 0,5–2 kat arasındaysa
  Tekrarlayan sayfasında "Tutarı değişen" bölümü. "Şablonu güncelle" tutar
  takvimine ödeme ayından itibaren yeni tutarı ekler; "Gizle" anahtarı
  `şablon|ay|kuruş` (yeni bir zam yeniden sorulur), öneri gizleme listesini
  paylaşır. Telefonda satır düğmeleri alt satıra iner (Önerilen satırı da).
- e2e: `e2e/less-manual-work.spec.ts` (1440 + 390).

## iOS CI: ekran görüntüsü süresi ve "takıldı" uyarısı (19 Aralık 2026)

> **Durum: bitti.**

- Ekran görüntüsü adımı 20 dk sınırına takılıyordu (16 Ara'dan beri liste
  uzadı; "31-arama" civarında kesiliyordu). Simülatör artık testler/derleme
  sürerken arka planda açılıyor (`Simülatörü erken başlat`, `SIM_UDID`);
  adım 30 dk, iş 60 dk. İlk denemede 66 ekranın hepsi çekildi.
- "GERİ DÖNÜŞ DENEMESİ -stress: TAKILDI" ve `-stress` PERF satırlarının
  gelmemesi **uygulama hatası değildi**: zaman aşımı ekran görüntüsü adımını
  bir uygulama açılırken öldürüyor, simülatör o hâlde kalıyordu (sonraki
  "stres" görüntüsü bile eski arama ekranını gösteriyordu). 15 ve 16 Ara
  çalıştırmalarında iOS kodu ve Mac ortamı aynıydı; fark yalnız zaman aşımı.
  Süre düzelince stres denemesi TAMAM (4/4), PERF turları tam.
- Geri dönüş denemesi takılırsa artık uygulamanın ana akış çağrı yığını
  (`sample`) günlüğe "--- takılma örneği" diye düşer.

## iPhone: veri sağlığı, kategori özeti, mutabakat notu + kod bakımı (19 Aralık 2026)

> **Durum: bitti.** Kullanıcı "iPhone'u web'e yaklaştır" (madde 2) ve "kod
> bakımı" (madde 4) dedi; "daha az elle iş" için öne çıkan banka yok.

- **iPhone veri sağlığı** (`FinTrackCore/DataHealth.swift`, testleri
  `DataHealthTests.swift`): web taramasının yalnız işlem satırlarından kesin
  hesaplanan alt kümesi: taksit kuruşları, taksitli iadelerin işareti, taksit
  tutarları (eksik/çift/sayı/sapan). Kimlikler web'dekiyle aynı biçimde
  (`check:key`). `Derived.dataHealth` arka planda hesaplanır. Ana sayfa
  "Dikkat" listesinde "Verilerinde N sorun var" satırı → `DataHealthView`
  (Ayarlar → Veri sağlığı'ndan da açılır): bulgular kontrol başına, satıra
  dokununca işlem penceresi. **Onarım iPhone'da yok** (web'de). "Ana sayfada
  gösterme" o anki bulguları gizler (UserDefaults `fintrack.healthDismissed`);
  yeni bulgu çıkınca geri gelir. Mükerrer, tek çekim taksit, kategori payı ve
  borç kontrolleri iPhone'a geçmedi. Demo verideki 2/6 satırlık "Kulaklık"
  grubu "4 taksit eksik" diye çıkar (ekran görüntüsü `16-veri-sagligi`).
- **iPhone kategori işlemleri özeti** (`FinTrackCore/CategoryDrilldown.swift`,
  web `buildDrilldownSummary`): Raporlar → Kategori raporu → kategori
  ekranının üstünde İşlem · Ortalama · En büyük. "Son 6 ay" çubukları ve
  sütun sıralaması yok (web telefonda da yalnız iki kutu gösteriyor).
  Ekran görüntüsü `03o-kategori-islemleri` (`-cattx c-market`).
- **iPhone hesap listesi mutabakat notu** (web `ReconcileLine`): son
  mutabakatı olan hesapta kalkan ikonu + "3 Ara · 16 gün" (uzun metin
  satıra sığmıyordu); 45 günden eskiyse
  sarı. Hiç mutabakatı olmayanda not yok (web "Mutabakat yok" yazıyor).
  "Mutabakattan bu yana" raporu ve tüm hesapların mutabakat görünümü hâlâ
  yalnız web'de. Tarih aralığıyla dışa aktarma da iPhone'da yok (iPhone
  süzülmüş listeyi CSV paylaşıyor).
- **Kod bakımı (davranış aynı):** `TransactionList.tsx` 1989 → 680 satır;
  satır bileşenleri, sütunlar, yardımcılar, silme penceresi
  `components/transactions/list/` altında. `statement-import/classify.ts`
  türleri `classify-types.ts`, saf yardımcıları `classify-helpers.ts`'e
  ayrıldı; `buildImportPlan` tek büyük kapanış (paylaşılan çok durum) olduğu
  için bölünmedi. Eski dışa aktarımlar yeniden dışa aktarılıyor; golden
  anlık görüntüleri değişmedi.
- **Kod bakımı (24 Ara 2026, kullanıcı isteğiyle yapıldı, davranış aynı):**
  `StatementImport.tsx` 1293 → 994 (`UploadStep`, `DoneStep`,
  `StatementSummary`, `TodoProgress`, `import-helpers.ts`);
  `transactions.store.ts` 1391 → 369 (`transactions.helpers/types/
  cross-workspace/installments/repairs.ts`); `AppModel.swift` 2300 → 1492
  (`AppModel+*.swift` uzantıları; kayıt ve eşitleme çekirdeği ana dosyada
  kaldı). `lib/sync/engine.ts` dokunulmaz (veri kaybı riski);
  `tabler-icon-names.ts` hazır liste, bölünmez.
## Veri sağlığı: arka plan taraması + başlıkta işaret (19 Aralık 2026)

> **Durum: bitti.** "Uygulamada geliştirilmesi gereken yön" sorusuna öneri:
> rakamlara güven. Kullanıcı 5 tasarımdan (canvas:
> https://claude.ai/artifact/7suGDnn86AHuGSYEqaovrf) **C**'yi ("Başlıkta küçük
> işaret") seçti.

- **Arka plan taraması** (`src/lib/data-health/`): `scan.ts` Veri sağlığı
  onarımlarının TARAMA adımlarını yazmadan çalıştırır (kuruş, pay, iade
  işareti, tek çekim, mükerrer, borç ödemesi eksik, taksit tutarları). Her
  bulgunun kararlı kimliği var (`check:key`). `DataHealthWatcher` (ana
  yerleşimde) veri değişince 1,5 sn sonra tarar; sonuç bellekte
  (`useDataHealthStore`). Ağ/veritabanı ya da canlı kur isteyenler (vadesiz
  döküm iadeleri, döviz yatırım, satış kâr/zarar, demo) burada YOK; yalnız
  "Tümünü tara"da. Borç "fazla ödenmiş" meşru olabildiği için sayılmaz.
- **İşaret:** bilgisayarda başlıkta "N sorun" (`DataHealthPill`, Header'da her
  sayfada), kenar çubuğunda Ayarlar'ın yanında sayı; telefonda üst çubukta
  kalkan ikonu + sayı rozeti (diğer düğmelerle aynı 40 px; alan adı
  `flex-[4]` ile öncelikli, yoksa "G…" diye kısalıyordu). Sorun yokken
  hiçbir şey görünmez. Salt okunur alanda (Tüm alanlar) gizli.
- Basınca `/settings#veri-sagligi` açılır ve "Tümünü tara" kendiliğinden
  çalışır (`requestHealthScan`: sessionStorage + olay; Ayarlar açıksa da).
- **Gizleme:** Veri sağlığı → "Başlıktaki işaret" satırı: "Başlıkta gösterme"
  o anki bulguları gizler (`dismiss.ts`, localStorage, cihaza özel); yeni
  bulgu çıkınca işaret geri gelir; "Yeniden göster" geri alır.
- **Yeni kontrol "Taksit tutarları"** (`lib/utils/installment-anomalies.ts`,
  `InstallmentAnomalyCheck.tsx`): işareti tutarlı gruplarda eksik taksit, çift
  taksit, tutmayan taksit sayısı ve banka kuralından sapan tutar (fark ≥
  taksit sayısı kadar kuruş). Alım toplamı saklanmadığı için doğru tutar
  bilinemez → **onarım yok**, "Aç" ile işlem penceresi. Elle bilerek farklı
  girilmiş planlar da çıkar; kullanıcı gizler. Kontrol sayısı 10 → 11.
- Test: `installment-anomalies.test.ts`, `data-health/scan.test.ts`; e2e
  `e2e/data-health.spec.ts` (bilgisayar + telefon).
- **Düzeltme (aynı gün):** kullanıcı 10 "Tek çekim girilmiş taksit" uyarısı
  gördü, hepsi abonelikti. Tarama "abonelik" etiketine bakmıyordu (yalnız aynı
  tutarlı aylık tekrarlayan şablon koruyordu). `findInstallmentRegroups` artık
  kart + işyeri düzeyinde (tutardan bağımsız, zam olsa da) şunları önermez:
  işyerinin herhangi bir harcaması "abonelik" etiketli; aylık etkin şablon var;
  bilinen abonelik markası (`detectBrand`; Apple/Google/Amazon/Microsoft/
  Steam/PlayStation hariç); 12 aydan uzun aylık zincir; kullanıcı "Taksit
  değil" dedi (`ignoreRegroup`, localStorage `fintrack:regroup-ignored`,
  cihaza özel; "Yeniden göster" ile geri). e2e: `data-health.spec.ts` 3. test.
- iPhone uygulamasına geçmedi.
- **Belirsiz:** gerçek veride kaç "sapan taksit" çıkacağı görülmedi (bu
  ortamdan kullanıcı verisine erişim yok). Çok çıkarsa eşik gözden geçirilir.

## Raporlar: kategori işlemleri pencerede, sütundan sıralama (19 Aralık 2026)

> **Durum: bitti.** Kullanıcı, rapordaki kategori grafiğine tıklayınca altta
> açılan işlem listesinin pencere olmasını ve sütunlara tıklayınca
> sıralanmasını istedi.

- `CategoryDrilldowns.tsx`: satır içi kart yerine pencere (`Dialog`; Esc / ✕
  kapatır, dışarı tıklama titretir). Başlıkta renk, ad, işlem sayısı, toplam.
- `TransactionList` yeni `sortableColumns` seçeneği (yalnız `dense` ile):
  Tarih, Açıklama, Hesap, Kategori, Tutar başlıkları `useColumnSort` +
  `SortButton` ile sıralanır (aynı 3 tık döngüsü). Kolon seçiliyken liste düz.
  Tutar ₺ karşılığıyla ve bölünmüş işlemde o kategorinin payıyla kıyaslanır.
  Telefonda başlık olmadığından listenin üstünde "Sırala:" düğmeleri.
  Diğer `TransactionList` kullanımları değişmedi (yürüyen bakiye nedeniyle
  bilerek sıralanmıyor, bkz. aşağıdaki "Tüm kolonlu tablolarda" notu).
- **Özet (19 Ara 2026, kullanıcı seçimi C):** 5 tasarım örneğinden
  (canvas: https://claude.ai/artifact/Nq2o2S8Fk6tEmxQQR6nyrs) C seçildi.
  Listenin üstünde İşlem · Ortalama · En büyük (açıklamasıyla) · Son 6 ay
  çubukları. Hesap `buildDrilldownSummary` (`lib/reports/report-data.ts`;
  bölünmüş işlemde yalnız kategorinin payı, kuruş üzerinden); 6 ay
  `buildCategoryTrendData` (gelir için `type: 'income'`). Telefonda yalnız
  İşlem ve Ortalama.
- e2e: `e2e/report-category-drilldown.spec.ts` (bilgisayar + telefon).
- iPhone uygulamasına geçmedi.

## "Tüm alanlar": birleşik, salt okunur görünüm (19 Aralık 2026)

> **Durum: bitti, canlıya alındı.** Kullanıcı birden çok alanın raporunu
> birlikte görmek istedi; 5 HTML örneğinden (`docs/design/birlesik-rapor-demolar.html`)
> D'yi ("Alan menüsünde Tüm alanlar") seçti.

- Alan menüsünde (en az 2 alan varken) "Tüm alanlar". Aktif alan
  `ALL_WORKSPACES` işaretine ayarlanır (`src/lib/workspace-context.ts`):
  `rowInWorkspace` her satırı kabul eder, store'lar bütün alanları yükler.
  Seçim sayfa yenilenince korunur.
- **Salt okunur:** `sync/engine assertWritable` workspaces dışındaki her
  yazmayı reddeder ve bildirir; `selectActiveReadOnly` true olduğu için ekleme
  düğmeleri gizlenir; `maintenanceWritesAllowed` false. Belge arşivi ve Ekstre
  Yükle de kapalı (açıklama gösterir).
- **Birleştirme** (`src/lib/all-workspaces.ts`, yalnız bellekte): alanlar arası
  transfer çifti tek `transfer` satırına çevrilir (gelir/gidere girmez, bakiye
  aynı kalır; kur farklıysa gelen tutar canlı kurla); aynı tür + aynı üst +
  aynı adlı kategoriler birleşir, kalan varsayılan alanınki; işlem ve
  tekrarlayanların kategori bağları `getCategoryAlias()` ile yönlenir.
- Bütçeler alan başına: birleşik görünümde yüklenmez, sayfa açıklama gösterir.
- Her sayfanın üstünde koyu şerit (`AllWorkspacesBanner`): "N alan birleşik,
  salt okunur" + "… alanına dön" (önceki alan: `lastSingleId`).
- Test: `src/lib/all-workspaces.test.ts`, `workspace.store.test.ts`,
  `engine.test.ts`; e2e `e2e/all-workspaces.spec.ts` (bilgisayar + telefon).
- **iPhone (19 Ara 2026):** aynı görünüm `ios/` tarafına da eklendi.
  `FinTrackCore/AllWorkspaces.swift` (web'deki birleştirmenin eşi, testleri
  `AllWorkspacesTests.swift`); `AppModel.rescope()` birleşik modda bütün
  alanları birleştirir, `write()`/`writeUnit()` yazmayı reddeder. Alan
  menüsünde ve Ayarlar'da "Tüm alanlar"; + düğmesi gizli; her sekmenin üstünde
  koyu şerit. Ekran görüntüleri `screens.txt` → `03k…03n` (`-allws`).

## Dışa aktarmada tarih aralığı (18 Aralık 2026)

> **Durum: bitti, canlıya alındı.** Kullanıcı "takvimle uğraştırma, kolay
> olsun" dedi.

- Ayarlar → İçe/dışa aktar → İşlemleri dışa aktar: hazır aralık düğmeleri
  (Tümü, Bu ay, Geçen ay, Son 3 ay, Bu yıl, Geçen yıl) ve "Özel" (yalnız
  işlemi olan aylardan başlangıç/bitiş ayı). Sayılar ve hesap listesi seçime
  göre değişir; dosya adı aralığı taşır.
- Hesap: `src/lib/utils/export-range.ts` (+ test). e2e: `e2e/export-range.spec.ts`.

## Ayarlar içeriği: alt başlıklı liste (18 Aralık 2026)

> **Durum: bitti, canlıya alındı.** Kullanıcı içerik için 5 HTML örneğinden
> (`docs/design/ayarlar-icerik-demolar.html`) 2. öneriyi ("Alt başlıklı liste")
> seçti. Şikâyet: sayfalar yazı yoğundu, ikon yoktu, aranan bulunmuyordu.

- Ortak parçalar `src/components/settings/SettingRow.tsx`:
  `SettingGroup` (küçük ara başlık + kart), `SettingRow` (34 px kutulu ikon,
  ad, tek satırlık kısa açıklama, "Daha fazla" ile açılan uzun metin, sağda
  durum + düğme, altta form/sonuç), `SettingSwitch` (açık/kapalı anahtarı;
  `role="switch"` checkbox), `SettingNote`, `scanStatus` (Taranmadı / Sorun
  yok / N kayıt / Onarıldı). **Yeni ayar bu parçalarla yazılır**; kısa
  açıklama tek satır, ayrıntı `long`'a.
- Telefonda durum yazısı açıklamanın altına iner, düğme satırın sağında kalır.
- Bölümler ara başlıklara ayrıldı (Giriş/Güvenlik, Ekran/İnternet,
  Görünüm/Hesaplama/Otomasyon, Alanların/Paylaşım, Aktarım/Yedek,
  Taksitler/İşlemler/Yatırımlar, Örnek veri/Kalıcı silme).
- Yatırımlar sayfası düzeni artık açılır listeden seçilir (önizleme kartları
  kalktı). İşlem kaydı ve hata kayıtları "Göster" ile açılır; bulut
  yedeklerinin son 3'ü görünür, gerisi "Tümünü göster".
- Arama listesindeki adlar satır başlıklarıyla eşitlendi; Hesap ve Gizlilik
  ayarları da artık doğrudan satıra kaydırır (`anchor`).

## Ayarlar: menü + tek bölüm + arama (18 Aralık 2026)

> **Durum: bitti, canlıya alındı.** Kullanıcı 5 HTML örneğinden
> (`docs/design/ayarlar-demolar.html`) 3. öneriyi ("Menü + tek bölüm") seçti,
> üstüne arama istedi.

- 12 bölüm 9'a indi, 4 başlık altında: Hesap (Hesap ve güvenlik, Gizlilik),
  Uygulama (Tercihler, Çalışma alanları), Veri (İçe/dışa aktar ve yedek, Veri
  sağlığı, Geçmiş), Sistem (Tehlikeli işlemler, Hakkında). Liste tek kaynak:
  `SETTINGS_SECTIONS` (`src/components/settings/SettingsSectionNav.tsx`).
- Aynı anda yalnız seçilen bölüm görünür (adres `#bölüm`; bilgisayarda
  varsayılan `#hesap`). Gizli bölümler kurulu kalır (açık formlar kaybolmaz).
  Eski adresler (`#yedekleme`, `#demo-sifirlama`…) yeni bölümlere çevrilir.
- Arama: bilgisayarda Ayarlar katmanının, telefonda giriş listesinin üstünde.
  Kaynak `SETTINGS_SEARCH`; **yeni bir ayar eklenince oraya da satır eklenir**
  (`anchor` verilirse seçilince o ayara kaydırıp vurgular).
- 10 onarım "Veri sağlığı"nda; "Tümünü tara" hepsini birden tarar
  (`ScanAllContext` + `useScanAll`, `scanAll.ts`). **Yeni onarım bileşeni
  `useScanAll(handleScan)` çağırmalı.**
- "Hesabı sil" Hesap'tan "Tehlikeli işlemler"e taşındı (`DeleteAccountRow`).
- iPhone (SwiftUI) ayarları ayrı; bu değişiklik oraya geçmedi.
- Test: `e2e/settings-layout.spec.ts` (bilgisayar), `e2e/mobile-shell.spec.ts`
  (telefon).

## Net varlık her yerde "her şey dahil" (15 Aralık 2026)

> **Durum: bitti, canlıda.** Web #269 (`3176d50`), iPhone #271 (`88d0074`).
> İkisi aynı veride aynı rakamı veriyor. Kullanıcı canlıda doğruladı.

### Net varlık bugün nasıl hesaplanıyor

```
Net varlık = hesap bakiyeleri
           − kredi kartlarının vadesi gelmemiş taksitleri
           + yatırım portföyünün piyasa değeri
           − takip edilen kalan borçlar
```

Sade hâli: **"bugün her şeyi kapatsam elimde ne kalır".** Kartın henüz
ekstreye düşmemiş taksitleri de borç sayılır, çünkü o para zaten harcanmıştır.

Üç şey bunun DIŞINDA kalır, bilerek:

- **Toplam Varlık** brüt kalır (yalnız pozitif bakiyeler + yatırım). Taksit
  kartın borcunu büyütür, varlığını değil.
- **Kullanılabilir limit** kendi kuralında: taksitleri zaten ilk günden
  limitten düşüyordu, değişmedi.
- **Tahmin** gelecek taksitleri vadesi geldiği gün olay olarak ekliyor; net
  varlıktan da düşülseydi aynı para iki kez sayılırdı.

Net varlık yazan her yer aynı kaynaktan okur: Hesaplar başlığı, Ana Sayfa
kartı ve grafiği, kenar çubuğu, Raporlar trendi, Detaylı İstatistikler, telefon
ana sayfası ve iPhone widget'ı.

### Nasıl buraya gelindi

Kullanıcının sözü: **"taksitler umrumda değil, her zaman net olarak her şey
dahil hesaplama gösterilsin."** Önceki iş (#267, #268) kredi kartının TOPLAM
borcunu kart detayında ve Hesaplar listesinde göstermişti; net varlık ise hâlâ
ham bakiyeyle hesaplanıyordu. Hesaplar sayfası kendi kendiyle çelişiyordu:
Genel Bakış kutucuğu 38.000 yazarken sayfanın başındaki toplam 48.000 yazıyordu.

Artık net varlık nerede görünürse görünsün vadesi gelmemiş taksitleri de borç
sayar: Hesaplar başlığı, Ana Sayfa Net Varlık kartı ve grafiği, kenar çubuğu
şeridi, Raporlar "Net Varlık Trendi", İstatistikler "Detaylı İstatistikler"
(güncel/en yüksek/en düşük) ve telefon ana sayfası. Toplam Varlık değişmez:
taksit kartın borcunu büyütür, varlığı değil.

Tek kural üç yardımcıda toplandı (`src/lib/utils/calculations.ts`):

- `withPendingInstallments(accounts, transactions)` — kart bakiyelerine vadesi
  gelmemiş taksitleri katar; sonra her zamanki `calcNetWorth` çağrılır, böylece
  kur çevrimi ve arşiv kuralı değişmez. Kenar çubuğundaki eski `navAccounts`
  kopyası da buna bağlandı.
- `calcPendingInstallmentsAsOf(...)` — "geçen aya göre" karşılaştırmaları için
  tek tarih.
- `buildPendingInstallmentSeries(...)` — grafiklerin geriye yürüyüşü için gün
  gün seri; `buildDebtBurdenSeries` ile aynı desen.

**Neden sabit bir tutar düşülmedi:** bugün bakiyede olan bir taksit geçmişte
gelecek taksitti, yani o gün de borçtu. Sabit tutar düşülseydi her taksit
gününde grafikte sahte bir düşüş çıkardı. Taksitin vadesi geldiği gün bakiye ve
seri aynı tutarda azalır → net varlık DEĞİŞMEZ (borç ödemesiyle aynı mantık).

**Alışveriş gününden önce sayılmaz** (`debtBirthDate` ile aynı kural): eylülde
yapılmamış bir alışverişin taksitleri eylül ayının net varlığını düşürmez. Grup
günü, grubun en erken taksit tarihidir; ileri tarihli girilmiş bir alışveriş
BUGÜN doğmuş sayılır, böylece serinin son noktası başlıktaki rakamla birebir
aynı kalır.

**Dikkat:** `calcAvailableCredit` ve Tahmin'e DOKUNULMADI. Tahmin bugünkü
bakiyeden başlayıp gelecek taksitleri olay olarak zaten ekliyor; oradan da
düşülseydi çift sayılırdı.

Yol üstünde çıkan iki kusur da düzeltildi:

- **Telefon kart şeridi** ham bakiye ve `limit + bakiye` yazıyordu: aynı kart
  telefonda −6.000 / kullanılabilir 54.000, bilgisayarda −12.000 / 48.000
  görünüyordu. Artık toplam borç, `calcAvailableCredit` ve "Vadesi gelen …".
- **Detaylı İstatistikler** net değeri takipli borcu İKİ KEZ düşüyordu (çıpada
  bir, günün noktasında bir); ayrıca en yüksek/en düşük, dönemin ilk günü
  işlem varsa hiç yaşanmamış bir ara değerle tohumlanıyordu.

**e2e zaman aşımı:** `check`/`database` yeşilken `e2e` iki kez tam 25 dakikada
"cancelled" düştü. Flake değil, `timeout-minutes: 25` sınırıydı; suite zaten
20–25 dk sürüyor ve 14 Ara'da `master`'da da bir koşu böyle düşmüştü. Zaman
aşımına uğrayan iş GitHub'da kırmızı değil "cancelled" göründüğü için sessizce
kaçıyordu. Sınır 45 dakikaya çıkarıldı.

Doğrulama: 1893 test, lint 0, typecheck 0. Gerçek uygulamada (50.000 banka +
12.000/6 taksit, 2 ay önce) 1440 px ve 390 px: Hesaplar başlığı, Genel Bakış,
Ana Sayfa kartı, grafik (düz çizgi — sahte düşüş yok), kenar çubuğu, Detaylı
İstatistikler ve telefon şeridi hepsi ₺38.000,00. Yatay taşma 0.
İlgili e2e: `e2e/networth-installments.spec.ts`.

**iPhone (#271, ayrı sohbette yapıldı):** aynı kural iOS'a da taşındı —
`Calculations.swift`'te `pendingInstallments` / `pendingInstallmentsAsOf` /
`pendingInstallmentSeries`, oradan `AppModel`, `NetWorthHistory`, kart kartları
ve widget. Web ile iPhone arasındaki fark kapandı; biri değişirse öteki de
değişmeli.

## Kırpılmış işyeri adı eşleşmiyordu (15 Aralık 2026)

Kullanıcı bildirdi: aynı gün, aynı tutar, aynı kart olduğu hâlde
"YEMEKSEPETIPAY/YEMEKSEPISTANBUL" satırı sistemdeki Yemeksepeti kaydına
eşleşmiyor; biri "Kontrol et"te "sistemde var, ekstrede yok", öbürü
"Girilecek"te duruyordu.

Sebep: banka işyeri alanını kırpıyor ve şehir ada bitişik geliyor.
`merchantCore` sondaki şehri atınca geriye `yemeksep` kalıyor; sistemdeki
kayıtta ise marka `yemeksepeti` (ya da başka bir kırpmadan `yemeks`).
`otherMerchant` markaları birebir karşılaştırdığı için eşleşmeyi engelliyordu.

- `sameBrand` eklendi (`merchant-match.ts`): biri ötekinin başlangıcıysa ve
  kısa olan en az 5 harfse aynı marka sayılır. 5 harf sınırı rastlantıyı
  önler ("duru" ile "durukebap" eşleşmez). `otherMerchant` artık bunu kullanır.
- Yetim satır açıklamasındaki `twin` dalı tutar aynıyken de "tutarı yanlış
  girilmiş olabilir" diyordu. Artık yalnız tutar FARKLIYSA o metni veriyor;
  tutar aynıysa doğru açıklama ("işyeri adı farklı olduğu için eşleşmedi")
  görünüyor.

Doğrulama: 1872 test, lint 0, typecheck 0; golden/snapshot bozulmadı. Gerçek
uygulamada ekstre önizlemesinde satır "Zaten sistemde" altına düştü; 1440 px
ve 390 px, yatay taşma 0.

## Tek çekim birleştirme: boş liste düzeltmesi (15 Aralık 2026)

Kullanıcı "Tek Çekim Girilmiş Taksitleri Birleştir"de hiçbir aday göremedi.
Kullanıcının verisinin birebir kopyası gerçek uygulamada kurulup denendi:
tarama üç grubu da buluyor (₺1.080 / ₺1.382,50 / ₺720, 7–8 Kas → 7–8 Ara).
Yani tarama mantığı doğru; kusur arayüzdeydi.

- Tarama sonucu artık saklanmıyor, canlı store verisinden türetiliyor. Eskiden
  store Dexie'den yüklenmeden "Tara"ya basılırsa boş sonuç donup kalıyor ve
  "aday bulunamadı" yazıyordu. Artık veri gelince liste kendiliğinden doluyor;
  yükleme sürerken "Veriler yükleniyor…" görünüyor. Onarımdan sonra düzelen
  gruplar da listeden kendiliğinden çıkıyor.
- Aday çıkmadığında sebep yazılıyor: kaç kredi kartında kaç tek çekim harcama
  tarandığı, kredi kartı türünde hesap yoksa bunun söylenmesi.

Doğrulama: 1865 test, lint 0, typecheck 0. Gerçek uygulamada 1440 px ve 390 px;
erken basılan "Tara" artık kendini toparlıyor, onarım sonrası (1/2) rozetleri
çıkıyor, yatay taşma 0.

## 1. Proje ve amaç

**FinTrack OS**, tek kişinin (ve ailesinin) kullandığı bir kişisel finans
uygulaması. Arayüz tamamen Türkçe. Çevrimdışı öncelikli bir PWA: veri önce
tarayıcıdaki IndexedDB'ye yazılır, bağlantı olunca Supabase'e eşitlenir.
Canlı adres: https://fintrack-os-ten.vercel.app

Kapsam: hesaplar, işlemler (taksit/iade/çoklu kategori dahil), banka dökümü ve
kredi kartı ekstresi içe aktarma, bütçe, borç, yatırım, rapor.

## 2. Nerede kaldık

### Son oturumlar (PR #101 – #158, hepsi canlıda)

**Kredi kartı detayında toplam borç (15 Ara 2026)** — Kart detay başlığı
bakiyeyi gösteriyordu; bakiye yalnız tarihi gelmiş taksitleri içerdiği için
kartın gerçek yükü görünmüyordu (3.600 yazıyordu, borç 18.150'ydi). Artık
büyük rakam **bakiye + vadesi gelmemiş taksitler**, altında küçük satırda
"Vadesi gelen … · kalan taksit …". Kenar çubuğu bunu zaten yapıyordu
(`useSidebarData` → `navAccounts`); detay sayfası da aynı kurala geldi.
Yalnız GÖRÜNTÜ: net varlık, dönem akışı ve kullanılabilir limit ham bakiyeyle
hesaplanmaya devam eder. Taksitsiz hesaplarda hiçbir şey değişmez
(`pendingInstall` 0).

Arkasından Hesaplar sayfası da aynı kurala getirildi (kullanıcı talebi):
`enrichAccounts` artık `displayBalance` (bakiye − vadesi gelmemiş taksitler) ve
`pendingInstallments` döndürüyor; `tryBalance` de `displayBalance`'ın TL
karşılığı. Izgara kartı, liste satırı ve Genel Bakış'ın Varlıklar/Borçlar/Net
Varlık kutucukları hep bu değeri kullanır; kartlarda altta "Vadesi gelen …"
yazar.

**DİKKAT — sayfanın başındaki "toplam net varlık" BİLEREK ham bakiyededir**
(`calcNetWorth(accounts)`), çünkü dashboard'daki Net Varlık kartıyla aynı değer
olmalı. Bu yüzden Genel Bakış'taki "Net Varlık" kutucuğu ondan gelecek taksitler
kadar düşük çıkar (ör. 78.800 ile 93.350). İkisini eşitlemek isteyen önce
dashboard/kenar çubuğu/trend tarafına bakmalı.

**Kuveyt Türk "kullanılabilir limit" incelemesi + mükerrer onarıcısı
(15 Ara 2026, #266)** — Kullanıcı kartta "kullanılabilir limit −₺15.650"
bildirdi. **Kodda hata çıkmadı:** uygulama kullanıcının verisiyle yerelde
ayağa kaldırılıp (39 işlem + 25.000 limit + −50,92 açılış borcu doğrudan
IndexedDB'ye yazılarak) bakıldı; "Kullanılabilir" alanı −₺5.200 gösteriyor.
−₺15.650 kartın BAKİYESİ ve hesap kartında "Kullanılabilir" etiketinin hemen
üstünde duruyor. `calcAvailableCredit` zaten banka mantığında:
`limit + bakiye − vadesi gelmemiş taksitler`.

Asıl sorun veride: 2026-11-09'da 12.000 ₺'lik 5 fazladan satır. Silinince
aynı kart +₺6.800 gösteriyor (banka ekstreleriyle birebir, uygulamada
doğrulandı).

- `calculations.test.ts`: açılış borcunun kuruşuyla sayılması, ödemenin limiti
  geri açması, taksitsiz mükerrer satırın taksit blokesini bozmaması.
- **Mükerrer İşlemleri Temizle** onarıcısı (Ayarlar → Veri Yönetimi):
  `lib/utils/duplicate-transactions.ts` + `DuplicateTransactionRepair.tsx`.
  İki desen: (1) aynı gün + hesap + işyeri + tutar tekrarı, (2) duran bir
  taksit planının TOPLAMI kadar tek çekim satırı (grubun ilk taksidinden 7 gün
  öncesine kadar). Taksit satırları, borca bağlı ve çoklu kategorili kayıtlar
  aday olmaz. Adaylar işaretli gelir ama aynı gün/hesap/işyerindeki diğer
  satırlar da kutusuyla listelenir — iki kural her deseni yakalamaz (Kuveyt
  Türk'te 5 satırın 4'ü otomatik, Duru 1.500 elle işaretlendi). Silme
  `applyDiffFixes` ile tek "Geri al"a bağlı.

**Tek çekim girilmiş taksitleri birleştiren onarım (14 Ara 2026)** —
Kullanıcının Odeabank Private kartında üç vet alımının altı taksidi (7–8 Kasım
ve 7–8 Aralık; ₺1.382,50 / ₺720 / ₺1.080) taksit bağı olmadan altı ayrı düz
harcama olarak duruyordu. Kart borcu doğru (limit tutuyordu), eksik olan tek şey
kayıtların birbirine bağlı olmaması; mükerrer yoktu. Kodu düzeltmek geçmişi
düzeltmediği için (AGENTS kuralı) Ayarlar → Veri Yönetimi altına yeni onarım
eklendi: **Tek Çekim Girilmiş Taksitleri Birleştir**.
`src/lib/utils/installment-regroup.ts` saf tarama: aynı kredi kartında, aynı
işyerinden (`merchantKey`), aynı tutarda, birer ay arayla (±4 gün) tekrar eden
tek çekim harcamalar bir taksitli alım adayı. Borca bağlı, iadeye bağlı ve çoklu
kategori paylı kayıtlara dokunulmaz, "elle kontrol et" diye listelenir. Aylık ve
etkin bir tekrarlayan şablonla (hesap + işyeri + tutar) eşleşen desen abonelik
sayılıp elenir. **Yanlış pozitif riski gerçek:** her ay aynı tutarda gelen
abonelik de aynı desene uyar, bu yüzden arayüzde hiçbir kutu işaretli gelmez;
kullanıcı teker teker seçer. Onarım (`regroupInstallments`) yalnız
`isInstallment/installIndex/installTotal/installGroupId` yazar; tutar ve tarih
değişmediği için `amountTry` damgası olduğu gibi kalır. Tek `pushUndo` ile geri
alınır (geri alma yaması alanları `undefined` gönderir, motor `null`'a çevirip
temizler). Gerçek uygulamada kullanıcının verisinin birebir kopyasıyla
doğrulandı: tarama 4 aday buldu (biri abonelik tuzağı), üç vet grubu seçilip
onarıldı, İşlemler'de "(1/2) · Alım ₺2.765,00" rozetleri çıktı, Google One'a
dokunulmadı; 390 px'te taşma yok, sayfa hatası yok.

**Dönem içi listeden tek çekim girilmiş taksitler (14 Ara 2026)** — Kullanıcı
"Odeabank Private'ta dönem içi işlemlerde taksitler tekil alım gibi girilmiş"
dedi ve iki PDF verdi. Gerçek belgelerle doğrulandı:
- **Dönem içi işlemler** listesinde taksit bilgisi *hiç yok* (yalnız Tarih,
  İşlem, Tutar). Ayrıştırıcıyla çıkarılamaz. Banka taksitleri bu listeye
  **vade tarihleriyle** yazıyor (14 Aralık'taki listede 23–24 Aralık tarihli
  satırlar var).
- **Aylık ekstrede** taksit bilgisi var ("2/1. taksit" + "07/11/2026 vadeli").
Sonuç: dönem içi listeden gelen taksit tek çekim diye giriliyor; bir sonraki ay
ekstre o alımı "1/2. taksit" diye getirince grup kuruluyor ve alım iki kez
sayılacak oluyordu. Düzeltme (`classify.ts`): grup kurulmadan önce
`lumpInstallments` grubun her taksit tarihi/tutarı için sistemde aynı işyerinden
tek çekim kaydı arıyor; bulursa satır yeni `installment-lump-dup` türüne düşüyor
ve önerilen karar **"Taksitli alımı kur, tek çekim kaydını sil"** oluyor
(`delete` + `create` tek seçenekte). "Yine de tüm taksitleri gir", "Yalnız bu
taksiti gir" ve "Girme" de duruyor. Yan düzeltme (`odeabank-card.ts`): taksit ve
vade metni aynı satıra sığdığında ("9014 nolu vergi odemesi 2/1. taksit
02/11/2026 vadeli") açıklamaya karışıyor ve vade tarihi kullanılmıyordu.
Kullanıcının gerçek Kasım ekstresiyle denendi: altı taksit satırının altısı da
doğru tek çekim kaydıyla eşleşti. Gerçek uygulamada görsel olarak doğrulandı
(1440 px ve 390 px, taşma yok, sayfa hatası yok).

**Eski alımın 2./3. taksiti ekstreye girince eşleşmiyordu (14 Ara 2026)** —
Kullanıcı "eski taksitlerin 2. 3. taksitleri ekstreye girince sistemin kafası
karışıyor" dedi. Sebep: bankalar (Garanti dahil) taksit satırına **alım
tarihini** yazıyor, uygulama ise 2. taksidi alım + 1 ay tarihiyle tutuyor. Eski
eşleştirme yalnız satır tarihine ±4 gün bakıyordu; 2. taksitte fark ~30 gün
olduğu için hiç eşleşme bulamıyor, ekran "Taksitli alımın önceki taksitleri
sistemde yok · Tüm taksitleri gir (3)" diyordu — yani aynı alımı ikinci kez
girmeyi öneriyordu. Düzeltme (`src/lib/statement-import/classify.ts`): yeni
`instDayDiff` yardımcısı taksit satırını **hem** satırdaki tarihe **hem de**
"satır tarihi + (sıra − 1) ay" tarihine göre ölçüyor, küçük olanı kullanıyor;
hem aday toplamada (1c) hem de tutar farkı arayan bölümde geçerli. İkisine de
`otherMerchant` koruması eklendi ki başka işyerinin aynı sıradaki taksidine
bağlanmasın. `classify.test.ts`'e 7 regresyon testi eklendi. Gerçek uygulamada
doğrulandı: 2. taksit satırı artık "Zaten sistemde · Tekrar girilmeyecek"
diyor ve sistemdeki 11 Eki tarihli taksit 2/3 kaydını gösteriyor.

**iOS Raporlar: hazır dönem süzgeçleri (13 Ara 2026, PR #258)** — Kullanıcı
"ay ay geçebiliyorum ama tüm zamanları ya da son 3 ayı göremiyorum" dedi.
Raporlar sayfasının üstüne webdekiyle aynı çip şeridi geldi: Bugün, Bu hafta,
Bu ay, Geçen ay, Son 3 ay, Bu yıl, Tümü. Gezinilebilen dönemlerde altta
‹ başlık › satırı var (Tümü'de yok). Yeni `FinTrackCore/ReportPeriod.swift`
(web `src/lib/reports/period.ts` karşılığı) ve `PeriodCompare.swift`
(web `src/lib/utils/period-compare.ts`, 'previous' kipi): özet kartındaki
"önceki döneme göre" karşılaştırması artık yalnız bu ay için değil her dönem
için çalışıyor, süren dönem önceki dönemin aynı kesitine kırpılıyor.
`TrendChart` birden çok yıla yayılan dönemlerde ay etiketine yılı ekliyor
(yoksa iki yılın aynı ayı tek çubukta birleşiyordu). Seçili çip görünür alana
kaydırılıyor. Yan iş: iOS CI'da tek bir yavaş ekran görüntüsü `bash -e`
yüzünden adımın tamamını öldürüyordu (58 ekranın hiçbiri çekilmiyordu); süre
60 sn'ye çıkarıldı ve başarısız ekran atlanıyor.

**iOS: hesap mutabakatı, transfer süzgeci, fiyat serisi önbelleği (13 Ara 2026)**
— Kullanıcı "webde yaptığım değişikliklerden hangileri iOS'a gelmeli" diye
sordu; gerekli görülen üçü iOS'a taşındı (`ios/`, ayrı uygulama).
1. **Mutabakat (web #248/#251/#256).** Web her onayda hesabın
   `reconciliations` sütununa damga yazıyor (migration 0041); iOS bu sütunu
   bilmiyordu, iki uygulama aynı defteri görmüyordu. Yeni
   `FinTrackCore/AccountReconcile.swift`: `ReconcileStamp`, defter işlemleri
   (`pushStamp`/`removeStamp`/`lastStamp`), tazelik (eşik 45 gün), son işlem
   tarihi, damganın yazdığı düzeltme satırının geri bulunması. Damga fark sıfır
   olsa bile yazılır; düzeltme satırının tarihi artık bugün değil **mutabakat
   günü**; limiti girilmiş kartta soru **kalan limit** üzerinden sorulur.
   Hesap detayına `ReconcilePanel` kondu (son mutabakat, son işlem, tazelik
   uyarısı, silinebilir geçmiş). iOS'ta ekstre içe aktarma olmadığı için
   webdeki "ekstre kapsaması" ve mükerrer ekstre uyarısı **taşınmadı**.
2. **Çalışma alanı transferleri Transfer süzgecinde (web #255).** `Calc.listType`
   eklendi (web `listTypeOf`), `TxFilter` onu kullanıyor.
3. **Geçmiş fiyat serileri diskte (web #243).** Döviz/altın zaten saklanıyordu;
   TEFAS fonu ve BIST/kripto serileri `PriceSeriesCache` ile saklanıyor, kaynak
   kapalıyken grafikler boşalmıyor.
iOS'a **gelmeyenler** ve nedenleri: ekstre ayrıştırıcı düzeltmeleri (#254),
çoklu belge sırası (#242), Yüklenen Ekstreler tasarımı (#244) — iOS'ta ekstre
yükleme yok; tablo başlığından sıralama (#249/#252) — iOS listelerinde kendi
sıralama seçicisi var; iskelet kenar ışığı (#250) — saf CSS. Ana sayfa "Durum"
kartı (#247) **isteğe bağlı bırakıldı**, henüz taşınmadı.

**Tüm kolonlu tablolarda başlıktan sıralama (13 Ara 2026, #249 + #252)** —
Kullanıcı önce Yatırımlar'daki Portföy tablosunun başlıklarını sıralanabilir
istedi (#249), ardından "mantıklı olan her sütun" için aynısını (#252).
Davranış TEK YERDE: `src/lib/hooks/useColumnSort.ts`. Başlık bileşenleri
`ColTh` / `SortButton` (`src/components/ui/BoardBits.tsx`); eski tek yönlü
`SortTh` kaldırıldı, onunla gelen `onSort` bağlantıları da.

- Döngü: 1. tık sıralar (sayısal sütunlarda büyükten küçüğe, metin sütunlarında
  A→Z), 2. tık yönü çevirir, 3. tık varsayılan sıraya döner.
- Değeri olmayan satır (`null`/`''` → "—") YÖNDEN BAĞIMSIZ sona iner; 0 gibi
  sıralanıp listeye karışmaz. Metin `Intl.Collator('tr-TR')` ile. Eşitlikte
  `tiebreak` sırayı sabitler.
- Kabuktaki "Sırala:" seçicisi artık tablonun VARSAYILAN sırası (`fallback`).
  Kolon seçilince o geçerli olur; seçiciden sıralama değişince kolon seçimi
  düşer. Bu, effect ile DEĞİL türeterek yapılır (seçim, yapıldığı andaki
  kabuk sırasıyla `under` alanında saklanır) — `react-hooks/set-state-in-effect`
  kuralı effect'li çözümü reddediyor.
- Ağaç/gruplu tablolar `sorted` yerine `sort.compare`'i kullanır: ölçüt her
  seviyede kardeşlere uygulanır, yapı bozulmaz (`buildTree`'ye üçüncü parametre
  olarak geçer; Ödeme Takibi'nde her bölümün içinde).
- Etkin sütunda yön oku ve `aria-sort`. Ok karakteri 12 px alt sınırının
  izinli istisnası.

Uygulananlar: Yatırımlar (Klasik · Konsol · Sınıf · Dağılım portföy tabloları —
ortak başlık `AssetTableHead` + `ASSET_COLUMNS` (`board/bits.tsx`) —, Getiri
paneli, Kapanan Pozisyonlar, İşlem Geçmişi), Kişiler (Net/Ortalama/Pay da
sıralanır oldu), Kategoriler, Ödeme Takibi listesi, içe aktarma önizlemesi
(seçim kutuları özgün satır indeksine bağlı kaldığı için satırlar
`{t, i}` çifti olarak taşınır).

BİLEREK sıralanmayanlar — yeni tablo eklerken aynı ölçüt: yürüyen bakiyeli
defterler (Tahmin `LedgerView`, `TransactionList` — bakiye yalnız tarih
sırasında doğru, liste ayrıca güne göre gruplu ve başlıkları sürüklenebilir),
ödeme matrisi (eksenleri ay/hesap), ekstre kolon eşleştirme (başlıkları açılır
menü), Konsol'daki "30 Gün" eğrisi (sayı değil şekil), serbest metin "Not",
Kategoriler'deki "Pay" (üstüne göre hesaplanır, seviyeler arası kıyaslanamaz)
ve satır aksiyonları.

Testler: `src/lib/hooks/useColumnSort.test.ts` (9) — saf çekirdek
(`columnComparator`, `nextPick`). Doğrulama: dört yatırım görünümü, Getiri,
İşlem Geçmişi, Kişiler (iki sekme) ve Kategoriler gerçek uygulamada tek tek
tıklanarak denendi; 390 px'te de. Ödeme Takibi yerel AUTH_BYPASS ortamında
`paymentsReady` false kaldığı için açılamıyor (master'da da öyle — bu işle
ilgisi yok), CI e2e kapsıyor.

**Yüklenme iskeleti telefonu yatay kaydırmıyor (12 Ara 2026)** — Hesap detay
sayfası (`/accounts/<id>`) 390 px'te yüklenirken sayfa 1 px sağa sola
kayıyordu. Sebep: iskeletin kenar ışığı (`.skel-beam`) `inset: -1px` ile
taşıyıcının 1 px dışına çıkıyordu; üstelik o sayfadaki taşıyıcı `<section>`
olduğu için `position: relative` almıyor, ışın karta değil doğrudan ekrana
oturuyordu (x = −1, genişlik = ekran + 2). İki satırlık düzeltme
(`src/app/globals.css`): ışın `inset: 0`, ve `section:has(.skel-beam)` de
konumlanıyor. Görünüm korundu (1440/390, açık ve koyu tema ekran
görüntüsüyle karşılaştırıldı); ışın artık hesap detayında da kartın kenarında
dönüyor. Testler: `e2e/skeleton-overflow.spec.ts` (yeni; taşmayı iskeletler
**görünürken** ölçer) ve `e2e/mobile-shell.spec.ts` ROUTES listesine hesap
detayı eklendi. Hesabı doğrudan IndexedDB'ye yazan `seedAccount` yardımcısı
`e2e/helpers.ts`'e eklendi.

**Mutabakattan bu yana raporu + mutabakat genel görünümü (13 Ara 2026)** —
Damganın asıl işi: çapa. Kullanıcı istedi.

- **Rapor** (`ReconcileReviewModal`, `reconcile-review` penceresi): hesap
  içgörü sütunundaki "Mutabakattan bu yana" düğmesiyle açılır (doğrulanmış
  tarih yoksa düğme çıkmaz). Çapa (damgadaki bakiye) + o tarihten sonraki
  hareket = olması gereken bakiye; bugünküyle tutmazsa "Açıklanamayan fark"
  gösterilir ve farkın mutabakat gününden ÖNCEKİ kayıtlardaki bir değişiklikten
  geldiği yazılır. Aşağıda o tarihten sonraki işlemler (`TransactionList`,
  `dense`, hesap sütunu kapalı — pencerede tutar sütunu kırpılıyordu).
- Yalnız ekstre kapsaması varsa (elle damga yok) beklenen bakiye hesaplanmaz;
  ekstre işlemlerin eksiksizliğini gösterir, bakiyeyi teyit etmez.
- Hesap: `sinceReview` (`account-reconcile.ts`, saf). Bakiyeyle aynı kümeye
  bakar (`excludeFuture`), gelen transferi de sayar (`computeTransactionEffect`).
- **Genel görünüm** (`ReconcileOverview`): Hesaplar sayfasının başında.
  Varsayılan yalnız bekleyenleri listeler (önce "mutabakat yok", sonra en eski);
  "tümü (N)" hepsini açar. Her satırdan doğrudan mutabakat penceresi açılır.
- Bu ikisi UYARI DEĞİL, istenince bakılan ekranlardır: kullanıcı 11 Ara'da
  kendiliğinden çıkan fark uyarılarını kaldırtmıştı.
- Testler: `account-reconcile.test.ts` 44 → 52, `e2e/reconcile.spec.ts` 7 test.

**Kredi kartı mutabakatı kalan limit sorar (13 Ara 2026)** — Kullanıcı istedi:
banka uygulaması ve SMS'i borcu değil kalan limiti gösteriyor, borcu hesaplamak
kullanıcıya kalıyordu. Limiti girilmiş kartlarda pencere artık "Bankadaki Kalan
Limit" soruyor, referans satırı "Uygulamadaki Kalan Limit" gösteriyor
(`calcAvailableCredit`: limit + bakiye − bakiyeye düşmemiş taksitler) ve başlık
"Kalan Limit Mutabakatı" oluyor.

- Matematik: kalan = limit + bakiye − taksit olduğundan Δbakiye = Δkalan;
  düzeltme kaydı ve damga eskisi gibi İMZALI BAKİYE üzerinden yazılır (veri
  şeması değişmedi, geçmiş damgalar aynı anlamda kalır).
- Limiti girilmemiş kartta eski soru (güncel borç) sorulmaya devam eder —
  kalan limitten borca çevirmek mümkün değil.
- Test: `e2e/reconcile.spec.ts` "kredi kartında mutabakat kalan limit sorar".

**Mutabakat kaydı silinebilir (13 Ara 2026)** — Kullanıcı istedi: yanlış tarihe
ya da yanlış bakiyeye atılmış bir damga defterde kalırsa sonraki her fark
analizi yanlış günden başlar. Mutabakat geçmişindeki her satırda çöp kutusu
düğmesi var; 3'ten fazla damga varsa "tümünü göster (N)" ile hepsi açılıyor.

- İki şey ayrı tutulur: **damga** (kontrol kaydı, silinmesi bakiyeye dokunmaz)
  ve **düzeltme işlemi** (fark varken yazılan hayalet satır, bakiyeyi oynatır).
  Onay penceresi hangisinin ne yapacağını yazar; düzeltmenin de silinmesi
  **varsayılan işaretlidir** (yanlış mutabakatın yazdığı düzeltme de yanlıştır).
- Düzeltme satırı `stampCorrection` ile bulunur: aynı hesap + aynı gün + aynı
  tutar (kuruşta karşılaştırılır) + `isReconciliation`. Bulunamazsa pencere
  bunu ayrıca söyler ("düzeltme işlemi artık yok"), fark sıfırken ayrı metin.
- Silme `src/lib/reconcile-actions.ts` içinde: hesap yaması + işlem tombstone'u
  TEK `localBatch` işleminde, tek "geri al" ikisini birlikte geri getirir.
  Mutabakat satırının borcu/taksiti/transfer bacağı olmaz, bu yüzden
  `transactions.store.remove`'un ağır yolu gerekmez.
- `ReconcilePanel` artık `currency`/`stamps` yerine `account` alıyor (defter
  silme için hesabın kendisi gerekiyor).
- Testler: `account-reconcile.test.ts` 32 → 44 (`removeStamp`, `stampCorrection`),
  `e2e/reconcile.spec.ts`'e silme + geri alma senaryosu eklendi (4 test).

**Hesap mutabakatı — tarih damgası, kapsama ve mükerrer ekstre uyarısı
(12 Ara 2026)** — Kullanıcı muhasebedeki banka mutabakatının karşılığını istedi:
"21 Kasım'a kadar yükledim" bilgisi uygulamada yazsın. Üç amaç: aynı ekstreyi
tekrar yüklememek, aylarca işlem girmese de en son ne zaman doğruladığını
görmek, ve fark analizinde yapay zekâya net bir başlangıç noktası vermek
("30 Kasım'da mutabakat var, fark sonrasından gelir").

- Üç bilgi birbirine karıştırılmadan tutulur (`src/lib/utils/account-reconcile.ts`,
  saf modül): **mutabakat** (elle onay, `Account.reconciliations` damgası),
  **kapsama** (onaylanmış ekstrelerden TÜRETİLİR, yeni alan yazmaz),
  **son işlem** (hesaptaki en geç kayıt). `verifiedThrough` ikisinden ileri
  olanıdır; `STALE_DAYS = 45` geçilince durum `stale`.
- Kapsama DÖNEM SONUNA göre seçilir, yükleme sırasına göre değil: eski bir
  ekstre sonradan yüklenince kapsama geriye kaymaz. Yarım taslak saymaz.
- "Bakiye Eşitle" artık mutabakat penceresi: **fark sıfır olsa bile damga
  düşer** (eskiden hiç iz kalmıyordu) ve mutabakat tarihi girilebilir
  (geçmişe de). Fark varsa düzeltme kaydı artık bugüne değil MUTABAKAT
  gününe yazılır.
- Göstergeler: hesap kartlarında/satırlarında tek satır damga, hesap detayında
  blok + mutabakat defteri (son 24 damga, `jsonb` sütun, migration 0041),
  ekstre yükleme ekranında "hangi hesap hangi tarihe kadar yüklü" listesi ve
  kapsanan dönemi tekrar yüklerken uyarı.
- Testler: `account-reconcile.test.ts` (32) + `e2e/reconcile.spec.ts` (3).
- **Kutunun yeri (kullanıcı talebi, 12 Ara 2026):** önce hesap özetinin altına
  konmuştu, işlem listesini aşağı itiyordu. `AccountInsights` içgörü sütununa
  son widget olarak taşındı: ≥1760 px'te sağda, daha dar ekranda ve telefonda
  listenin altında. Kart biçimi diğer widget'larla aynı (`rounded-3xl`,
  `border-border/70`, `p-5`); mutabakat defteri kartın İÇİNDE, son 3 damga.
- **Not:** burada bildirilen iskelet ışığı taşması (`.skel-beam`,
  `inset:-1px`) ayrı bir işte düzeltildi — bir üstteki nota bak.
- `e2e/skeleton-overflow.spec.ts` bu işte kararlı hale getirildi (test başka
  bir oturumun eseri, davranışı değişmedi): iskelet penceresi yakalanamayınca
  CI'de "iskelet hiç görülmedi" diye kırmızı oluyordu. Artık `_next` parça
  yanıtları 400 ms geciktiriliyor, böylece pencere her koşuda açılıyor;
  ölçülen şey (yatay taşma) aynı. Koruyuculuğu doğrulandı: #250'nin iki
  satırlık CSS düzeltmesi geri alınınca test yine kırmızıya düşüyor.

**Ana sayfa "Durum" kartı — finansal sağlık (12 Ara 2026)** — Kullanıcı bir
makaleden yola çıkıp "net varlık beni işsiz kaldığımda beslemiyor" diyen üç
göstergeyi istedi. Yerleşim için 5 HTML alternatifi sunuldu, **E seçildi**:
masaüstünde Bütçe + Borç satırı iki kolondan üçe çıktı ve üçüncü kart "Durum"
oldu (üç SVG halka, dili MobileBudgets'teki bütçe halkasıyla aynı); telefonda
ay özetinin altında kaydırmalı şerit (`HealthStrip`, hesap kart şeridiyle aynı
desen — net varlık kartı üstte kalsın diye 120 px yükseklik). Üstteki 5 KPI
kartına dokunulmadı (kullanıcı şartı).

- Hesap: `src/lib/utils/financial-health.ts` (saf; store import etmez —
  investment.store üstünden sync motoru testlere sızıyordu). Üç gösterge:
  **özgürlük ayı** (nakit ÷ aylık gider, hedef 6), **tasarruf oranı / aylık
  açık** (+ açık varsa "nakit kaç ay sonra biter"), **yoğunlaşma** (en büyük
  tek varlık ÷ yatırılabilir servet, sınır %10; altın türleri tek varlık).
- Ortak kaynak `src/lib/hooks/useFinancialHealth.ts` — masaüstü ve telefon
  asla ayrışamaz.
- Akış tabanı Raporlar → Aylık Özet ile aynı (`calcPeriodFlow`,
  `collapseInstallments`). İki ek kural: (1) kendi kartına yapılan ödeme iki
  bacağıyla düşülür (`assignCardPayments` + `isCardPaymentText`), yoksa aynı
  para iki kez yanıyordu; (2) **gerçekleşen yatırım K/Z akışa girmez** —
  kullanıcının Eylül 2026'daki 1,65 milyon ₺'lik fon satış zararı o ayın
  giderini on katına çıkarıp özgürlük ayını anlamsız kılıyordu.
- Ortalama son **3 TAM ay**; içinde bulunulan ay hariç (yarım ay ortalamayı
  aşağı çeker). `completeMonthsBefore` saf, `new Date()` kullanmaz.
- Halka içine en çok 5 karakter sığıyor: `ringPct` ondalığı atar ("−%120,5"
  halkadan taşıyordu), telefonda eksi işareti yüzde iminin önüne alındı.
- Testler: `financial-health.test.ts` (28) + `e2e/health-card.spec.ts` (2).
- **Doğrulama notu:** kullanıcının gerçek yedeği IndexedDB'ye yazılıp iki
  çalışma alanında da görüldü. Sayılar **alana göre** değişiyor: Kaan
  (varsayılan) alanında nakit yalnız 87.122 ₺ → özgürlük 0,4 ay, aylık açık
  −134.735 ₺, en büyük varlık Altın %86,5; Damla alanında Odeabank 1,28 M₺ ve
  ZBJ fonu 5,48 M₺ → özgürlük 129 ay, ZBJ %81. Yani para bir alanda, harcama
  öbüründe.

**Yüklenen Ekstreler hesaba göre gruplandı (12 Ara 2026)** — Kullanıcı sayfanın
yazı hiyerarşisinin bozuk, görsel ayrıştırmanın zor olduğunu bildirdi; beş HTML
tasarım alternatifi sunuldu (`tasarim/yuklenen-ekstreler.html`), **E seçildi**:

- Her hesap kendi kutusunda. Başlıkta banka ikonu, hesap adı, "Banka · N belge"
  ve sağda son ekstrenin tutarı ("son dönem borcu" / "son kapanış bakiyesi").
- İçeride satırlar dönem odaklı: "19 Eki – 18 Kas 2026" 14 px kalın; altında
  12 px soluk tek satır (tür · dosya · satır · girilen kayıt · onay zamanı);
  sağda tutar ve son ödeme günü. Satıra tıklamak "İşlemleri aç" demek.
- Dört düğme kalktı; Satırlar ve kararlar / Geri al / Listeden kaldır satırdaki
  **⋯** menüsünde (Radix DropdownMenu, Esc ile kapanır). Onay (Geri al/Kaldır)
  akışları aynı, satırın altında açılıyor.
- Hesap filtresi çipleri kalktı (sayfa zaten hesaba göre bölünmüş).
- Telefonda tutar kendi satırına iniyor, ⋯ sağ üste sabit.
- `StatementCardHeader.tsx`'e `statementKindLabel` ve `statementAmount`
  yardımcıları eklendi. Testler: `e2e/statement-history-groups.spec.ts` (yeni),
  `statement-history*.spec.ts` ⋯ menüsüne göre güncellendi.

**Çalışma alanları arası transfer "Transfer" filtresinde (13 Ara 2026)** —
Başka alana aktarım defterde gider/gelir tipli iki bacaktır; tür filtresi
`t.type`'a baktığı için "Transfer"de görünmüyor, "Gider"/"Gelir"de
görünüyordu. `listTypeOf` (calculations.ts) bacağı transfer sayar; İşlemler
(`getFiltered` + planlananlar), hesap, kişi ve kategori detaylarındaki tür
filtreleri bunu kullanır. İşlemler özetindeki transfer toplamına da eklenir
(akış toplamlarına girmez). Test: `transactions.store.test.ts`,
`e2e/tx-ws-transfer-filter.spec.ts`.

**İşlemlerde arama sonucunun toplam satırı (13 Ara 2026)** — Kullanıcı
talebi: arama yapınca sonucun gelir/gider/net toplamı Excel'deki gibi
tablonun en altında bir satır olarak görünür. İşlemler sayfası yalnız arama
varken gösterir, üstteki özetle aynı kural (`isFlowTx`). İlk sürüm tablo
çerçevesinin dibindeydi; kullanıcı "çıkmıyor" dedi (720 px ekranda ekran
dışında, telefonda uzun listenin sonunda). Şimdi sayfa düzeyinde `sticky`:
bilgisayarda ekranın altında, telefonda alt menünün üstünde hep görünür. Bunun
için liste kutusunun `overflow-auto`'su `overflow-x-clip` oldu (kaydırmayan
`overflow-auto` sticky'yi bozuyordu). Test: `e2e/tx-search-footer.spec.ts` ve
`e2e/tx-search-footer-sticky.spec.ts` (40 satır, 1280×720 + 390 px).

**Yapı Kredi: fazla ödenmiş kartın ekstresi (13 Ara 2026)** — Kart fazla
ödenince "Dönem Borcu" alacak bakiyedir ama ekstrede işaretsiz basılıyor;
satırlar −1.386,25 tutarken kontrol +1.386,25 bekleyip kaydı engelliyordu.
Özet (önceki − ödemeler + harcamalar) alacağı gösteriyorsa borç eksiye
çevrilir (`yapikredi-card.ts`).
Burgan (`burgan-card.ts`) üç düzeltme: (1) Taksitli satırlar taksit olarak
okunur ("1,133.34 (1/3)" → toplam = kalan + ödenen); eskiden açıklamaya
"(1/3)" eklenip tek çekim sayılıyordu, sonraki taksitler takip edilmiyordu.
(2) Kart toplamı devri içerse de (Kasım) içermese de (Aralık) kabul edilir.
(3) Aralık ekstresi ZARA HOME 2/3 taksidini (566,67) borca katıp satır
basmadı: kart toplamları ve "Toplam Tutar" tutuyorsa fark tarihsiz "Ekstrede
satırı olmayan tutar (taksit ya da faiz)" satırı olur; `classify.ts` bunu
dönem içindeki aynı tutarlı sistem taksidiyle eşler, yoksa ücret olarak girer.
Kullanıcının Kasım ve Aralık PDF'leriyle uygulamada denendi.

**Son fon fiyatı bulutta + son işlem fiyatı yedeği (12 Ara 2026)** — TEFAS
bakımdayken kullanıcının ekranında fonlar 0 / "fiyat bekleniyor" görünüyordu:
son fiyat yalnız cihazda (`last-prices`) saklıydı, o cihazda yoksa hiçbir
yedek yoktu. İki katman eklendi:
1. `fund_prices` tablosu (migration 0040, canlıya elle uygulandı): başarıyla
   gelen her fon/hisse fiyatı `put_fund_prices` ile kullanıcıya bağlı yazılır
   (eski tarih yeniyi ezmez). Fiyatı olmayan varlık önce buradan doldurulur
   (`src/lib/fund-price-cloud.ts`).
2. Bulutta da yoksa son alım/satım işleminin birim fiyatı kullanılır
   (`src/lib/fund-price-fallback.ts`, `source: 'trade'`); saklanmaz, gerçek
   fiyat gelince ezilir. Yatırımlar fiyat şeridinde "ZBJ güncel fiyatı
   alınamadı; son işlem fiyatı (8 Eki) kullanılıyor" yazar. Akış:
   `investment.store.ts` → `fillPriceGaps`. iOS'a geçmez. Test:
   `fund-price-*.test.ts`, `e2e/fund-price-fallback.spec.ts`.

**Geçmiş fiyat serileri cihazda saklanıyor (12 Ara 2026)** — TEFAS planlı
bakımdayken (Takasbank bakım sayfası dönüyordu) fon grafikleri "Veri
alınamadı" diyor, net varlık grafiği düzleşiyor, dönem getirileri boşalıyordu.
`/api/prices/history` isteyen 8 yer artık `fetchPriceHistory`
(`src/lib/price-history-cache.ts`) kullanır: başarılı seri varlık+kod
anahtarıyla localStorage'a birleştirilir (`fintrack:price-hist:*`); kaynak
düşer ya da boş dönerse saklanan seri `from`dan kırpılıp 200 olarak döner.
Anlık fiyatlar zaten `last-prices` ile saklanıyordu. Yeni cihazda ilk açılış
kaynak kapalıyken yine boştur. iOS'a geçmez. Test:
`price-history-cache.test.ts`, `e2e/price-history-offline.spec.ts`.

**Çoklu belge yükleme ve mükerrer kayıt gerekçesi (12 Ara 2026)** — İki iş:

- **Birden çok belge birlikte yüklenir.** Ekstre Yükle'ye birkaç dosya birden
  seçilince (ya da sürüklenince) hepsi okunur, **hesap dökümleri önce, kart
  ekstreleri sonra** olacak şekilde sıraya girer (kart ödemesi transferi önce
  girilsin, kart ekstresinde "zaten var" görünsün). Her belge kendi
  önizlemesinde tek tek onaylanır; başlıkta "belge 1/2" yazar, onay ya da
  "Kapat" sonrası "Sıradaki belge (2/2)" düğmesi çıkar. Okunamayan (sütun
  eşleme isteyen) belgeler sıranın sonuna kalır. Eski davranış korundu: hepsi
  ekran görüntüsüyse tek uzun liste olarak birleştirilir.
  `StatementImport.tsx` (`readFiles` → `tryParse`/`openFile`/`openQueueItem`),
  `e2e/statement-multi-file.spec.ts`.
- **"Sistemde var, ekstrede yok" satırı nedenini söylüyor.** Kullanıcı "ekstrede
  11 Kasım Şimşek Fırın satırını okumuyor" diye bildirdi; ekli PDF ile denendi,
  **ayrıştırıcı satırı doğru okuyor**. Sorun eşleşmede: aynı alışveriş sistemde
  iki kez girilmişse ekstredeki tek satır birine eşleşir, öteki kayıt "ekstrede
  yok" diye kalır. Artık gerekçe bunu yazıyor: mükerrer kayıt, ya da "ekstrede
  aynı tutarda şu satır var ama işyeri adı farklı". `classify.ts` 5. adım.

**Yüzde biçimi ve ekstrede silme (12 Ara 2026, #240)** — Üç iş:

- **Yüzde işareti her yerde sayının ÖNÜNDE** (`%47`, `+%12,35`). Son ekli
  biçim (`12,35%`) kalmadı: `fmtPct` (yatırım panosu), `DetailedStats`,
  ilerleme çubuğu, kategori payları, rapor kartları, net varlık, hesap bakiye
  grafiği, fiyat geçmişi. Sayı biçimi tr-TR (virgüllü) olarak kalıyor.
- **"Sistemden sil" artık her satırda.** Ekstre önizlemesinde silme yalnız
  "ekstrede karşılığı yok" satırında, orada da yalnız borçsuz/taksitsiz/iadesiz
  kayıtta çıkıyordu; "zaten var" diyen satırda hiç yoktu. Artık sistemdeki bir
  kayda denk gelen her satırda var (`classify.ts` 7. adım). Riskli durumlar
  etiketin sonunda yazar ("borç ödemesi geri alınır", "kategori payları da
  silinir", "bağlı iade açıkta kalır", "alımın öteki taksitleri kalır").
  `commit.ts` silinen kaydın **borç ödemesini de geri alıyor** (eksi işaretli
  `debtPayments`); eskiden yalnız tombstone yazılıyor, borcun "ödenen" tutarı
  silinen ödemeyi saymaya devam ediyordu.
- **Karar gerekçesi satırda görünüyor.** Eskiden yalnız "Karar bekliyor"un
  üstüne gelince ipucu olarak çıkıyordu; kullanıcı satıra bakıp nedenini
  anlayamadığını bildirdi. Artık seçenek düğmelerinin üstünde tam cümle yazar.
  "Zaten sistemde" satırlarında da karar hücresi ve "Değiştir" var.
- Test: `e2e/statement-delete-option.spec.ts` (bilgisayar + telefon),
  `commit.test.ts`'e iki birim testi.

**iOS denetimi: güvenlik, tasarım, dil (12 Ara 2026, #237)** — iPhone
uygulamasının baştan sona denetimi; rapor `audit/ios-audit-2026-12-12.md`.
Çıkan ve düzeltilenler:

- **Güvenlik:** Ayarlar → Gizlilik'teki "Face ID kilidi" anahtarı ve "Kilitle"
  süresi doğrulama sormadan değiştirilebiliyordu. Artık kilidi **kapatmak** ve
  süreyi **uzatmak** Face ID (yoksa cihaz parolası) ister; açmak ve kısaltmak
  serbest (`AppLock.confirmWeakening`, `SettingsView`). Anahtar zinciri, yerel
  önbellek, çıkış temizliği, widget gizliliği, derin bağlantılar ve ağ tarafında
  düzeltme gerekmedi (ayrıntı raporda).
- **Tasarım:** Ödemeler özetindeki üç not (gecikmiş / tutarı girilmemiş /
  sıradaki) ikonlu, renk zeminli uyarı satırlarına döndü (`PaymentsView.note`).
  İstatistikler → Dönem toplamı'nda "Net" soluk gri yerine işaretine göre
  yeşil/kırmızı ve kalın.
- **Dil:** "siz" kalmış dört cümle "sen" diline çevrildi. Dikkat:
  `SupabaseService` içindeki `msg.contains("kendi alanınıza")` **sunucunun**
  ürettiği hata metnini arar, arayüz yazısı değildir; çevrilmez.
- **CI ekran görüntüleri artık güvenilir:** iş akışı uygulamayı açtıktan sonra
  sabit 6 sn bekliyordu; yavaş turlarda 56 görüntünün 9-11'i MainTabView'ın ön
  kurulum perdesinde (SplashView) çekiliyordu, yani değişiklikler görsel olarak
  doğrulanamıyordu. Uygulama örnek veri modunda perde kalkınca
  (`MainTabView.markReadyForScreenshots`) `Documents/hazir.txt` yazıyor; iş akışı
  bu dosyayı en çok 30 sn bekleyip 4 sn oturma payı bırakıyor. Düzeltmeden sonra
  56/56 görüntü gerçek arayüzü gösterdi.

**iOS: veri denetimi düzeltmeleri web ile eşitlendi (11 Ara 2026, #230, #231)** —
`audit/bug-audit-2026-12-10.md`'deki web düzeltmeleri `ios/` uygulamasına
taşındı: taksitli iadede grup toplamı (`Refund.swift`), "12.50" yazımı
(`Fmt.normalizeTypedAmount`), transferde aynı hesap engeli
(`TransactionDraft.sameAccountError`), tekrarlayanda başlangıç değişince ve
sürdürünce sıradaki tarih (`Recurrence.rescheduledNextDue/resumedNextDue`), borç
ödemesi en eski aydan dağıtım ve silinen ödeme işlemi (`PaymentSchedule.swift`),
kesim günü değişince geçmiş ekstre tarihlerinin dondurulması
(`CardCycles.freezeClosedCycles`, `PaymentEdits.freezeCardHistory`), net
varlıkta borç ödemesi çıkış ve fiyatsız varlık hariç + not, bayat altın fiyatı
ortak kayda yazılmaz (`PricesService`), sunucunun reddettiği eski yazmada
buluttaki sürüm cihaza (`SupabaseService.upsertRow` → `adoptCloudRow`), borç
ödemesi ve hesap silme tek birim (`AppModel.writeUnit` + `Outbox.enqueueAll`),
iç içe bütçe bir kez, satış K/Z kuruşla ve satış sınırı satış günündeki miktar,
arayüz metinleri "sen" dili. #231: alım değişince/silinince sonraki satış
aşıma düşüyorsa kayıt engellenir (`InvestmentTrade.findNewOversell`), sonraki
satışların defter satırları yeni maliyetle yeniden yazılır
(`SellResync.swift`, web `planSellResync`). Madde 13 (şifre değiştirmede
yeniden doğrulama) ve 14 (ekstre eşleştirme) iOS'ta yok: iPhone'da şifre
değiştirme ekranı ve ekstre içe aktarma bulunmuyor.

**TP2/THF logosu (11 Ara 2026)** — Kullanıcı: "TP2 Tera Portföy fonu, Tacirler
logosu olmamalı." iPhone eski adı ("Tacirler…") önbellekten okuyup yanlış logo
gösteriyordu. Artık bilinen fon kodu addan önce bakılır (web
`FUND_CODE_DOMAINS`, iOS `AssetLogos.fundCodeDomains`). Tera logosu iOS'ta
uygulamayla gelir (`fund-teraportfoy` görseli, `AssetLogos.localAssets`).

**iOS yatırım grafikleri (11 Ara 2026, #234, #235; yalnız iOS, web'e taşınmayacak)** —
Kullanıcı seçimi A (HTML örnekleriyle): yatırımlarda grubun toplam sayfası.
- Yatırımlar listesinde birden çok türü olan grubun ilk satırı "Tüm altın ·
  2 tür · 24,82 gr" (`GroupTotalRow`); değer dışı sıralamada "Gruplar" bölümünde.
  Bölüm başlığındaki bağlantı fark edilmiyordu, kaldırıldı.
- Grup sayfası (`InvestmentGroupView`): toplam değer, K/Z, altında gram
  karşılığı ve gram başına ortalama maliyet, türler listesi.
- Her varlığın detayında (fonlar ve kapanan pozisyonlar dahil) ana sayfadaki
  net varlık grafiğiyle aynı görünümde tek çizgi (`InvestmentHistoryCard`):
  Değer (o günkü değer, yanında K/Z) / Fiyat (alım yeşil, satış kırmızı nokta);
  1A/3A/1Y/Tümü. Kapanan pozisyon Fiyat ile açılır. Hesap:
  `FinTrackCore/InvestmentGroup.swift`.
- Kullanıcı üst üste katmanlı (çeyrek/gram ayrı renk) grafiği "anlaşılmıyor"
  diye reddetti; tek çizgi kullanılır.

**Ana sayfa "Son İşlemler" eski listesine döndü (11 Ara 2026, kullanıcı talebi)** —
#224 bilgisayardaki kartı ortak `TransactionList` tablosuna çevirmişti (iç
çerçeve, sütunlar, satır arka planları). Kullanıcı eski hâli istedi: #223'teki
sade liste geri kondu (`dashboard/page.tsx`). Telefon ana sayfası değişmedi.
AGENTS.md'deki "her yerde TransactionList" kuralına istisna olarak yazıldı.

**Ekstre eşleştirmesi yalnız aynı gün (11 Ara 2026, kullanıcı: "toleransı aynı gün olsun")** —
Tek çekim ve iade satırı yalnız AYNI GÜNDEKİ aynı tutarlı kayıtla kendiliğinden
"zaten var" olur (eskiden ±4 gün; Emaar 125 TL böyle sessizce atlanmıştı).
Tarihi farklı kayıt: bu hesabın bir ekstresinden girilmişse
(`PlanInput.importedTxIds`, aynı hesabın taslaklarının `createdTxIds`'i) ayrı
harcamadır, sorulmaz; elle girilmişse "olası mükerrer" sorulur, "Aynı kayıt
(tarihi X olsun)" kaydın tarihini ekstredeki güne çeker. Öneri: ≤3 gün aynı
kayıt, daha uzak ayrı harcama. Vadesizde (`classify-account.ts` adım 5) 1–3 gün
kaymış elle kayıt önceden ayrılır, satırın kendi seçenekleri "Ayrı kayıt — …"
olur (öğrenilmiş biçimle kendiliğinden yeni kayıt girilmesin). Taksit, ödeme
transferi, aracı kurum ve elle girilmiş ücret satırları eski pencereyle kaldı.
Gerçek 21 ekstrede yeniden oynatıldı: yalnız 7 satır sorulur (6 gerçekten aynı
kayıt, 1 ayrı Uber Eats). Başka hesabın ekstresinden gelen kayıt (karttan
girilen transfer) "elle" sayılır. Test: `classify.test.ts`,
`classify-account.test.ts`, `e2e/statement-same-day.spec.ts`.

**Ekstrede gelen transferin kaynağı diğer çalışma alanı (10 Ara 2026)** —
Satır penceresinde gelen transferin "Kaynak" alanında "Hesap / Diğer Alan"
seçimi (`TransferSourceSelect`). Diğer alan + o alandaki TL hesap seçilince
`buildCommit` iki bacak yazar: bu hesapta gelir (satırın kendi kaydı, kimlik
tohumdan), kaynak alanda gider; ortak `workspaceTransferId`
(addCrossWorkspaceTransfer ile aynı biçim, yön ters). Düzenleme
`RowEdit.fromWs` (null: bu alandaki hesaba dönüldü). Test:
`e2e/statement-cross-ws-source.spec.ts`.

**Ekstre satırında çoklu kategori (10 Ara 2026)** — Ekstre önizlemesindeki
satır penceresinde (RowModal) kategori yanında "Böl": İşlem Ekle'deki
`CategorySplitField` ile aynı. Paylar `RowEdit.categorySplits` (büyüklük) olarak
taslakta durur (taslağın `data` JSON'una isteğe bağlı alan; eski sürümler
yok sayar, iOS taslağı okumuyor). Kayıtta `buildCommit` payları kaydın tutarına
ölçekler, iadede eksi işaret verir, taksitli alımda `splitsForInstallments` ile
dağıtır; kategori en büyük pay. Toplu kategori seçimi ve tür değişimi bölmeyi
kaldırır. Test: `e2e/statement-row-split.spec.ts`.

**Sistem geneli hata taraması (10 Ara 2026)** — Altı alan (para, ekstre,
veri/eşitleme, ödemeler, yatırım/kur, arayüz/formlar) ayrı ayrı tarandı; tüm
bulgular `audit/bug-audit-2026-12-10.md`'de. Düzeltilenlerin özeti:
- Formlar: "12.50" gibi noktalı tutar, eksi taksit grubu, transferde aynı hesap
  engeli, taksitli alımda iade sınırı grup toplamı (`refund-target.ts`).
- Ödemeler: tekrarlayanın başlangıcı değişince/duraklatılıp açılınca sıradaki
  tarih, silinen ödeme işlemi ayı ödenmemiş yapar, borç ödemeleri en eski aydan
  dağıtılır, kesim günü değişince geçmiş ekstre tarihleri dondurulur.
- Ekstre: vadesiz dökümde gider yazılan iadeler için yeni onarım; geçmiş
  düzenleme yalnız değişen alanları yazar.
- Veri: `/reset-password` yalnız e-posta bağlantısıyla açılır (15 dk çerez);
  sunucunun sessizce reddettiği eski yazma yerele geri yazılır; geri yükleme önce
  buluta, paylaşılan alanlara dokunmaz (`backup-restore.ts`); borç ödemesi ve
  hesap silme tek yazmada.
- Net varlık/tahmin: borç ödemesi (hedefsiz transfer) net varlıkta çıkış,
  süren dönem kıyası geçen gün sayısına kırpılır, iç içe bütçe bir kez sayılır.
- Yatırım: fiyatı/kuru gelmeyen varlık 0 ya da 1:1 sayılmaz, "hariç" notu
  çıkar (`last-prices.ts`); satış sınırı satış günündeki miktar; alım değişince
  sonraki satışların kâr/zarar satırları yeniden hesaplanır (yeni onarım:
  "Yatırım Satışlarının Kâr/Zarar Satırlarını Onar"); eski altın fiyatı ortak
  fiyat kaydına yazılmaz.
- Açık kalanlar: ~200 arayüz metninde "siz" dili (ayrı iş), TEFAS/Yahoo
  önbelleği (#12, ertelendi), Supabase panelinde "Secure password change"
  ayarı (kullanıcı açacak). iOS'a taşınacak maddeler kullanıcıya liste olarak
  verildi.

**iOS çökmesi: Bütçe → Yemek → geri (9 Ara 2026)** — Kök neden: tab kök
sayfalarında **büyük başlık**. İç sayfadan (küçük başlık) geri dönünce iOS 26
gezinme çubuğu kaydırma alanının iç boşluğunu değiştiriyor, kaydırma alanı da
çubuğu yeniden güncelletiyor; sonsuz düzen döngüsü (`UIObservationTrackingFeedbackLoopDetected`).
İçerik yüksekliği ekrana yakın sayfada çıkıyor (veriye bağlı). Simülatörde
telefon gibi 1 MB ana yığınla (`-smallstack`) ve UIKit geri düğmesiyle
(`DebugNav.popVisible`) yeniden üretildi; bayraklı karşılaştırmada yalnız küçük
başlık döngüyü bitirdi (4/4). Düzeltme: `PageEntrance` (tüm sekme kökleri ve
iç sayfalar) `.navigationBarTitleDisplayMode(.inline)`; büyük başlık
kullanılmaz. Kayıt da güçlendi: sinyal işleyicisi ayrı yığında (`sigaltstack`,
yığın taşmasında da yazar, çerçeveler kesme bağlamından yürünür), iOS'un kendi
çökme raporu MetricKit'ten (`SystemCrashReports`) Ayarlar → Destek'e düşer.
CI "Çökme ve donma kaydı denemesi" adımı 4 gir–çık'ı ölçer: `TAMAM (4/4)` /
`TAKILDI`.

**iOS Raporlar ve çökme kaydı (9 Ara 2026, #210)** — Raporlar sekmesi
`ReportsView`: ay seçici, net/gelir/gider/tasarruf özeti, nakit akışı (6 ay),
gider ve gelir dağılımı, kategori trendi, net varlık, etiketler, diğer raporlara
kısayollar (Kategori raporu, Aylık özet, İstatistikler, Tahmin). Çökme kaydı:
`CrashCatcher` sinyal yakalayıcısı yığını `Documents/son-cokme.txt`'ye yazar;
Ayarlar → Destek → "Son çökme kaydını kopyala". TestFlight çökme raporu yalnız
kullanıcı geri bildirim gönderirse geliyor (API `betaFeedbackCrashSubmissions` boştu).
Yayın sürümünde adresler `__mh_execute_header + N` → `dsym-build-<n>` ile
0x100000000+N çözülür. iOS CI artık yalnız dal gönderiminde bir kez çalışır (PR ve
master için ikinci kez değil); simülatörü erken açmak denendi, testleri yavaşlattı.

**iOS sekmeler ve görünüm (9 Ara 2026)** — Alt sekmeler artık: Ana Sayfa,
İşlemler, Raporlar, Yatırımlar, Bütçe (Menü sekmesi kalktı). Çekmece ana sayfanın
sol üstündeki düğmeyle açılır (bekleyen ödeme rozeti orada); yanında çalışma alanı
seçici. Ana sayfada göz düğmesi yok (çekmecede "Tutarları gizle" var). `MenuPage.reports`
ve `.investments` sekmeye yönlenir. Listeli sayfalar `homeList()` ile ana sayfa
zemininde; tutarlar `RollingText` ile her açılışta sıfırdan yuvarlanır, sayfalar
`pageEntrance()` ile yaylanarak gelir. Bütçe sayfası ana sayfa kartlarıyla yeniden
yazıldı (özet kart + halka ızgara).

**iOS hız sorunu çözüldü (9 Ara 2026, #204–#207)** — Kullanıcı "takılma yok"
dedi. Asıl sebep telefondaki performans raporundan bulundu: SwiftUI işlem
dizilerini eleman eleman karşılaştırıyor, `Transaction` eşitliği ham JSON
sözlüğünü alan alan tarıyordu (ilk İşlemler geçişi ~400 ms). Artık ham satırın
parmak izi bir kez hesaplanıyor (`Transaction.rawStamp`); ilk geçiş 137 ms,
diğerleri 16–35 ms. Simülatör/demo veride görünmüyordu. Ayrıca: açılışta sekmeler
örtü altında önceden kuruluyor (`MainTabView.prewarm`), logolar arka planda
yükleniyor. **Ayarlar → Destek → Performans kaydı** gerçek cihazda geçiş süresi ve
donma yığınlarını toplar; adresler TestFlight iş akışının sakladığı
`dsym-build-<n>` (n = sürüm − 100) ile çözülür. Artefakt buradan indirilemiyor
(proxy); geçici bir `ubuntu` iş akışında `actions/download-artifact` +
`llvm-symbolizer` ile çözüldü, adres + 0x100000000.

**iOS alt sekmeler ve gezinme (8 Ara 2026; sekmeler 9 Ara'da değişti, yukarıda)** — Alt sekmeler: Ana Sayfa, İşlemler,
Bütçe, Yatırımlar, Menü. Ödeme Takibi Menü'de (`MenuPage.payments`); bekleyen
ödeme rozeti Menü sekmesinde. Her sekmenin yolu `Router.stacks[tab]` (TabPath)
nesnesinde. Yatırımlar ikinci açılışta ~30 sn takılıyordu: iç sayfadaki
`navigationDestination(for: String.self)` kaldırıldı, `InvestmentAssetRoute`
köke (`appDestinations`) taşındı. CI ölçümü (`-perfnav`): Yatırımlar → detay →
geri → tekrar aç, üç turda 0,2 sn altında.

Her PR'da CI'ın üç kontrolü (`check`, `e2e`, `database`) yeşildi, squash merge
edildi ve Vercel üretim deploy'u **success** döndü.

**Kart mutabakatı (#101, #102)** — Garanti Business kartında uygulama ile banka
arasındaki 2.966,75 TL farkın 2.970 TL'si taksitli iadenin yön hatasıydı.
Düzeltildi; geçmiş kayıtlar için Ayarlar → Veri Yönetimi → "Taksitli
İadelerin İşaretini Onar" eklendi. Ayrıntı: bölüm 3 ve 8.

**Okunabilirlik (#103 – #106, #135)** — 12 px altı yazı yok; işlem listesi 14 px;
etiket/başlıklar 12 px, `font-medium`, soluk ve **büyük harfsiz**. #135 ile
sistem genelinde kalan 158 `uppercase`/`tracking-*` kullanımı kaldırıldı
(istisna: yatırım varlık kodu giriş alanı) ve eski kenar çubuğu türlerindeki
`text-[9.5px]` → `text-xs` yapıldı.

**Ortak işlem tablosu (#107 – #114, #129, #135)**
- Hesap detayı ve İşlemler sayfası **aynı** tabloyu kullanır:
  `src/components/transactions/views/TableView.tsx` → `TransactionList`
  (`layout="table" framed`). Biri değişince öteki de değişir.
- İki stil: "Ekstre" (Tarih/Açıklama/Hesap/Kategori/Çıkan/Giren/Bakiye) ve
  "Liste" (İşlem/Hesap/Kategori/Tutar/Bakiye). Seçim iki sayfada ortak
  (`useAccountListStyle`, `ListStyleToggle`). Sütunlar sürükle-bırak sıralanır
  (`useColumnOrder`; sonradan eklenen sütun varsayılan yerine girer).
- `account` verilirse (hesap detayı) Hesap sütunu gizli, Güncel Bakiye görünür;
  verilmezse (İşlemler) tersi — `visibleAltCols`.
- Çok hesaplı listede **transfer nötr**: gri ⇄ tutar, Hesap sütununda kaynak ve
  altında "→ hedef", gün toplamına sayılmaz. Hesap defterinde yönlü kalır.

**Kenar çubuğu ve açılır panel (#118, #124 – #128, #129, #130, #132)**
- Supabase düzeni: bölümü olan menü öğesi (Hesaplar, İşlemler, Ekstre Yükle,
  Bütçeler) sayfaya gider ve sağda panel açar; panel açıkken ana menü ikonlara
  daralır, fareyle üstüne gelince panelin üstüne açılır (hover peek).
- Panel başlığı **tıklanmaz**; altındaki ilk satır bölümün ana sayfasıdır:
  Tüm Hesaplar, Tüm İşlemler, Yeni Ekstre, Tüm Bütçeler (`nav.ts` → `panelLabel`).
- Favoriler bloğunun boyu çereze (`fintrack-sidebar-fav-h`) yazılır; kök layout
  sunucuda `--sb-fav-h` verir. Yüklenirken o boyda iskelet durur, menü kaymaz.

**Yükleme animasyonları (#115, #116, #125, #127, #134)**
- Grafik iskeleti "Kenar ışını" (`ChartSkeleton.tsx`, `globals.css` → `.skel-beam`,
  `.skel-breathe`). İskeletten veriye geçişte `SmoothHeight` boyu yumuşatır.
- Çalışma alanı değişince `resetDataStores()` (`src/lib/reload-stores.ts`) tüm
  veri store'larını "yükleniyor"a döndürür ve grafik kilidini sıfırlar.
- Hesap store'u `load`'da değil `recomputeBalances`'te `ready` olur (arada
  bakiyeler yalnız açılış bakiyesiydi). Ana sayfa özet kartları `statsReady`'ye
  kadar iskelet gösterir; sayaçlar 0'dan sayar.

**Raporlar → Aylık Özet (#131, #133)** — `src/lib/utils/monthly-summary.ts`:
"Hesaplara göre harcama" kutusu (`accounts`), En büyük giderlerde Hesap sütunu,
kategori satırına tıklayınca o ayın harcamaları pencerede (`expenseItems`;
toplamı kategori tutarına eşit, testli).

**#136 — faiz, kur, mobil ekstre**
- Faiz stopajında varsayılan artık **brüt** (`useTransactionFormState`):
  bankalar faizi brüt gösterip stopajı ayrı keser (22,27 → stopaj 3,90).
  Net seçeneği duruyor. Eski PR #12 bunun yerine geçtiği için kapatıldı.
- "Geçen aya göre" (kenar çubuğu) ve ana sayfa Net/Toplam Varlık kıyası,
  yabancı paralı hesapların önceki bakiyesini **o tarihteki kurla** çevirir
  (`fxPricesAt`, `useFxHistories`). Kur serisi grafiğin önbelleğine yazılır;
  seri yoksa canlı kur kalır. Ana sayfa kıyası yatırımları da artık o tarihin
  fiyatıyla değerler (kenar çubuğuyla aynı kural).
- Ekstre yükleme telefonda uçtan uca test edildi (`e2e/mobile-statement.spec.ts`).
  Bulunan tek sorun: yuvarlak "+" düğmesi onay çubuğunun üstüne biniyordu;
  `/ekstre-yukle`'de gizlendi.

**#138 — ekstre kıyası, iade bağı, mobil düzeltmeler**
- Ekstre Yükle bankayla kıyas: kartta da (kesim tarihindeki borç ↔ dönem
  borcu) yapılıyor; fark varsa önizlemede (kararlar bitince) ve sonuç
  ekranında turuncu uyarı (`src/lib/statement-import/bank-diff.ts`,
  `BankDiffWarning`). Kıyasa yalnız kesim tarihine kadarki kayıtlar girer
  (`commitEffect(..., upTo)`); ileri taksitler hariç.
- "Tek iade olarak gir" asıl alıma bağlı gelir: aynı işyerinin adaylarından
  ilki (tutarı tutan, yoksa en yakın tarihli); sistemdeki taksitli alımda grubun
  1. taksidine. Aday yoksa bağ yok. Kullanıcı satırda değiştirebilir.
- Önizlemede "Girme" seçilen satır artık turuncu "Seçin" göstermiyor.
- Telefonda Tahmin'in üç toplam kartı tek satırlık oldu; Ödeme Takibi'ndeki
  "ödeme gününü gir" düğmesi kelime kelime kırılmıyor. Ödeme Takibi
  telefonda gezildi, başka sorun görülmedi.

**#139 — bütçe gidişatı, ay özeti, kategorisiz kayıtlar**
- Bütçe gidişatı (`src/lib/utils/budget-pace.ts`): eşik geçilmeden "bu hızla
  ay sonunda ~X olur" uyarısı; zilde "Gidişat" rozetiyle (aynı `budget-alert`
  türü, `pace` alanı) ve bütçe kartında. Hız, ayın en büyük tek kalemi
  çıkarılarak hesaplanır (kira gibi tek ödemeler sahte uyarı üretmesin);
  ayın 7. gününden önce, 3 kalemden azsa ya da aşım %5'in altındaysa yok.
- Ay sonu özeti (`month-recap.ts`, `MonthRecap.tsx`): yeni ayın ilk 7 günü ana
  sayfada geçen ayın özeti bir kez (alan başına localStorage). Geçen ay 3'ten az
  kayıt varsa ya da tüm kayıtlar bu ay eklendiyse çıkmaz (e2e verisi dahil).
- Kategorisiz kayıtlar (`uncategorized.ts`, `UncategorizedModal.tsx`):
  Kategoriler sayfasında şerit → alıcıya/açıklamaya göre gruplu pencere → tek
  seçimle toplu kategori (`updateMany`, geri alınabilir; "Geri al" pencerenin
  içinde de var, köşedeki bildirim açık pencerenin arkasında kalıyor).

**#140 — Kart Takvimi Ödeme Takibi'ne katıldı**
- Ayrı sayfa ve menü girişi kalktı; `/kart-takvimi` → `/payments` yönlenir.
- Kartın ekstre günleri (kesim günü, fark, son ödeme günü, tatil kuralı,
  asgari %) Ödeme Takibi → kartın "takip ayarları" penceresinde
  (`PlanSettingsModal.tsx`). Fark girilmişse son ödeme kendiliğinden; son
  ödeme elle yazılınca fark silinir. Hesap alanları plan kaydından **sonra**
  yazılır (geçmiş aylar eski günlerle sabitlensin).
- Aya özel kesim tarihi o ayın ödeme penceresinde ("Ekstre kesim tarihi",
  `PaymentEditModal.tsx`); kapsamdan bağımsız hep yalnız o aya yazılır.
  Asgari % girilmişse tutar kısayollarında "Asgari ödeme" çıkar.
- Düzeltilen eski hata: ayın diğer alanları varsayılana dönünce ay kaydı
  silinip aya özel kesim tarihi de gidiyordu (`actions.ts`).

**#141 — geniş pencereler**: `Modal` boyutları masaüstünde büyüdü; tam
genişlik düğmeler daralabiliyor (yan yana iki düğmeden ikincisi taşıyordu).

**#142 — Kişiler sayfası ve Esc**
- Aile Üyeleri ve Alıcılar tek sayfa: `/kisiler?tur=aile|alici`
  (`PeopleTabs.tsx`). İki tür ayrı kalır (rol, işlemde ayrı alan); sekmede
  farkı anlatan satır var. Eski liste adresleri yönlenir; detay sayfaları
  `/alicilar/[id]`, `/aile-uyeleri/[id]` yerinde (menüde Kişiler aktif:
  `NAV_ALIASES`).
- Esc her pencereyi kapatır: ortak `DialogContent` artık Esc'i engellemiyor
  (önceden titretiyordu). Radix dışı katmanlar `useEscapeKey` kullanır —
  nakit akışı paneli, toplu düzenleme, ikon seçici, çalışma alanı menüsü,
  bildirim paneli, kenar çubuğu paneli. Kural AGENTS.md'de.

**#143 — Tahmin: aralıktaki taksitler** — Tahmin sayfasında, her görünümün
altında ayrı kutu (`InstallmentsCard.tsx`, hesap `forecast-installments.ts`):
bugünden sonra, ufuk sonuna kadar tarihli taksitli gider satırları alım alım
toplanır; ay ay yük şeridi, aralık sonrasına kalan taksitler. "Sadece Nakit"
kapsamında kart taksitlerinin bakiyeye ayrıca eklenmediği notu çıkar.

**#144 — Standart işlem listesi + etiket özeti** — `TransactionList`
varsayılanı artık tablo + çerçeve + kullanıcının hesap listesi stili
(`useAccountListStyle`). Kişi, kategori, bütçe, etiket, abonelik detayları,
ekstre geçmişi, nakit akışı paneli ve rapor kırılımları aynı tabloyu kullanır
(mobilde kart). Etiket detayına büyük özet kartı: işlem / gelir / gider / net,
gelir-gider dengesi çubuğu, son 12 ay gider grafiği.

**#145 — Kaydırma çubuğu** — çerçeveli tabloda dikey iz sütun başlığının
altından başlar (`--frame-head`, globals.css).

**#146 — Etiket özeti A3 + sıkı liste B1** — kullanıcı HTML seçeneklerinden
seçti. Etiket başlığı: tek büyük rakam (toplam harcama; yalnız gelirli
etikette toplam gelir), tek cümle özet (işlem sayısı, ortalama, en büyük
harcama, gelir/net), yanında 12 aylık gri gider çubukları (bu ay koyu).
Detay sayfalarında `TransactionList dense`: 36 px satır, Tarih / Açıklama /
Hesap / Kategori / Tutar, sütun sırası sabit; mobil kartlarda etiket rozeti yok.

**#147 — Başlık kaydırma dışında + abonelik ikonu** — #145'teki iz kısaltma
Safari/Firefox'ta işlemedi. Tablo artık üç parça: özet şeridi, sütun başlığı
(kaydırmanın dışında, yatayda satır alanının scrollLeft'iyle eşlenir, çubuk
oluğu kadar sağ boşluk), kaydırılan satır alanı (`parentRef`). Özet şeridi
(İşlemler) artık kaydırınca yukarı akmıyor, sabit duruyor. Abonelik
detayında sıkı tabloda marka ikonu görünür. #149: ikon tüm sıkı listelerde
(etiket, kişi, kategori, bütçe) — `denseIcons` kalktı.

**#148 — Etiket özeti dökümü** — kullanıcı tek cümlelik özette gelir ve
gideri ayırt edemedi. Büyük rakamın altında 3×2 döküm (`Fact`): Gelir, Gider,
Net / İşlem, Ortalama harcama, En büyük harcama. Tarih aralığı başlığın altında.

**#150 — Kategori detayı aynı özette** — etiket özeti ortak bileşene taşındı
(`src/components/overview/FlowOverview.tsx`); kategori detayı da onu kullanır
(tutarlar kategori + alt kategori PAYları, bölünmüş işlem tek sayılır). Yalnız
gelir taşıyan etiket/kategoride büyük rakam ve çubuklar gelir olur. Düzenle
düğmesi özet başlığında; alt kategori seçimi özetin altında kaldı.

**#151 — Üç küçük istek** — (1) Kategori detayında "Tüm Türler"in yanında
"Gelecek işlemler" kutusu (İşlemler/hesap detayıyla ortak `showFutureTxs`;
açıkken tekrarlayan şablonlardan 12 ay ileri planlananlar da gelir). (2)
İşlemler sayfası her açılışta Tüm Zamanlar: dönem artık sayfaya yerel, Ana
Sayfa'nın global dönemini etkilemez. (3) Kenar çubuğu Hesaplar panelinde
sürükle-bırak sıralama; sıra bu tarayıcıda (`fintrack-sidebar-account-order`,
`useAccountOrder` / `applyOrder`). Hesaplar sayfası ve favoriler bu sırayı
henüz kullanmıyor.

**#152 — Hesap widget'ları banka logosunun renginde** — Hesap detayındaki
"Nereye gitti?", "En yüksek harcamalar", "Aylık harcama" ve "Taksitler"
renklerini hesabın logosundan alır. `src/lib/colors/palette.ts` (saf:
`extractDominant` logodaki baskın renkleri bulur; `buildPalette` eksikleri ana
rengin tonunu döndürerek uyumlu yardımcı renklerle tamamlar, açık/koyu temada
okunur aralığa çeker). `useAccountPalette` logoyu avatarla aynı kaynaktan
(`resolveAccountIcon`) 48×48 tuvale çizip bir kez okur, sonucu localStorage'da
(`fintrack-palette-v1:<logo adresi>`) saklar; ikon değişince adres değiştiği
için palet kendiliğinden yenilenir. Okunamayan logo (izin vermeyen favicon)
→ bankanın bilinen rengi → hesabın rengi. "Diğer" dilimi nötr gri kalır.

**#153 — Tahmin sayfası kısaldı; kişi/alıcı detayı kategoriyle aynı** —
Tahmin: bakiye kartı ve üç toplam kartı tek özet şeridinde
(`forecast-summary`; telefonda toplamlar alt alta). Projeksiyon görünümünde
grafiğin altı iki sütun: solda yaklaşan işlemler (tek satırlık 36 px
satırlar, 12 adet + "Tümünü göster"), sağda Aylık Etki + Aralıktaki
taksitler (`aside` prop'u; diğer görünümlerde taksitler eskisi gibi altta).
1440 px'te sayfa 2.658 → 1.305 px. Kişi/alıcı detayı (`PersonDetailClient`)
artık `FlowOverview` (testId `person-stats`), başlıkta düzenle düğmesi
(`PersonEditModal`) ve "Gelecek işlemler" kutusu kullanıyor.

**#154 — Özet grafiği net varlık tarzında** — `FlowOverview`'daki 12 aylık
gri çubuklar, Ana Sayfa'daki net varlık grafiği gibi dolgulu çizgi grafiğe
döndü (`overview/_FlowAreaChart.tsx`, recharts, `--primary` + gradyan, sağda
kısa eksen, 12 px eksen yazıları). Tooltip'i pencere içinde tutan
`useKeepInViewport` ortak dosyaya taşındı
(`src/components/charts/useKeepInViewport.ts`).

**#155 — Bütçe/abonelik detayı ortak özette; hesap sırası her yerde** —
`FlowOverview` parçalara ayrıldı (`OverviewFrame`, `OverviewBig`,
`OverviewFacts`, `Fact`, `monthlySeries`, `OverviewChart`). Bütçe detayı: büyük
rakam = seçili ayın harcaması / limit, ilerleme çubuğu, döküm (limit, kalan/aşım,
işlem, 12 ay ortalaması, en yüksek ay, aşılan ay); grafik 12 ay, limit kesik
çizgi, seçili ay noktalı, bir aya tıklamak o ayı seçer; düzenle kalemi başlıkta.
Abonelik detayı: toplam ödeme, son ödeme, aylık/yıllık tahmin, ödeme sayısı,
ortalama, zam; 12 aylık ödeme grafiği. Kenar çubuğundaki sürükleme sırası
(`useAccountOrder`) artık `useSidebarData` içinde uygulanıyor → tüm kenar
çubuğu görünümleri, favorilerdeki hesaplar (bütçe favorileri yerinde kalır) ve
Hesaplar sayfası aynı sırada. Eksen yazısı 10 binin altında bir ondalıklı
(1.500 → ₺1,5B; önce ₺2B görünüyordu).

**#156 — Tahmin: taksitlerin ay ay yükü yana kaydırmasız** — "Aralıktaki
taksitler" kartındaki yatay ay şeridi (dar sağ sütunda 12 ay sığmıyor, yana
kaydırma istiyordu) dikey satırlara döndü: ay · çubuk · tutar, geniş ekranda iki
sütun (CSS `columns-2`, aylar yukarıdan aşağı akar). e2e: kartta ve sayfada
yatay taşma yok (1440 px ve 390 px).

**#157 — Hız (25 bin işlemlik veriyle ölçüldü)** — Ölçüm betiği repoda yok
(geçici `e2e/_perf.spec.ts`: 5 yıl, 8 hesap, 300 alıcı; CDP profili). Bulunan ve
düzeltilenler: `isInRange` her işlemde `parseISO` yapıyordu → 'yyyy-MM-dd' metin
karşılaştırması (biçim tutmazsa eski yol); arama her harfte 25 bin
`toLocaleLowerCase('tr-TR')` → `trLower` (aynı sonuç, hızlı) + işlem başına
`WeakMap` önbellekli arama metni; İşlemler araması `useDeferredValue`; bildirim
zili her sayfada yeniden hesaplıyordu → modül düzeyi önbellek;
`calcBudgetSpent` paylara açmadan önce tarih/tür eler; `isCardPaymentText`
"kred" ön elemesi; net varlık grafiği her gün için `toLocaleDateString` →
sabit `Intl.DateTimeFormat`. Sonuç (geliştirme sunucusu): arama harf başına en
uzun donma 1 sn → 0,25 sn; açılış toplam donma ~2,2 sn → ~1,1 sn; İşlemler'e
geçiş 2,8 → 1 sn. Kalan süre çoğunlukla React çizimi (Radix Select, sanal liste).

**#158 — Net varlık grafiğine "3 Aylık"** — Ana sayfadaki net varlık
grafiğinin aralıkları: Haftalık, Aylık, 3 Aylık (son 91 gün), Yıllık, Tümü.

**Enflasyon (#161, kullanıcı seçimi A)** — Ana sayfa net varlık grafiğine
soluk kesik "Bugünün parasıyla" çizgisi, başlığa "enflasyondan arındırılmış"
değişim, altına açıklama satırı. Raporlar KPI kartlarına karşılaştırma
dönemine göre değişim + "gerçekte" (önceki dönem tutarı bu dönemin parasına
çevrilir; iki dönemin orta günü arasındaki TÜFE). Tasarruf oranı enflasyondan
etkilenmez, yalnız önceki oran yazılır. Kod: `src/lib/inflation/`.

**Logo çerçevesi (#160)** — `LogoTile` logonun kenar piksellerini okur
(`src/lib/colors/logoEdge.ts`): saydam kenarda zemin yok, tek renk kenarda
zemin o renk, okunamazsa beyaz.

**Hesap bakiye grafiği ve kart dizilişi** — Hesap detayındaki içgörü
sütununun ilk kartı hesaba özel bakiye grafiği (`AccountBalanceChart`, ana
sayfa net varlık grafiğiyle aynı çizim; TL hesapta "bugünün parasıyla" çizgisi).
Günlük bakiye `src/lib/reports/account-balance.ts`'te güncel bakiyeden geriye
yürünerek bulunur. Kartlar iki bağımsız yığında dizilir (ızgara kısa kartların altında boşluk
bırakıyordu; CSS `columns` tooltip'i sütun kenarında kesiyordu). Grafik
tooltip'leri solda kenar çubuğuna değil içerik alanına (`data-content-area`)
yaslanır.

**Menü sadeleştirme reddedildi (6 Ara 2026):** Raporlar + İstatistikler ve
Tekrarlayan + Abonelikler birleştirmesi için A/B/C örnekleri gösterildi;
kullanıcı "mevcut haliyle kalsın dokunma" dedi. Menü yapısı yeniden önerilmez.

**Mobil yeniden tasarım (7 Ara 2026, yön B).** Kullanıcı mobilden memnun
değildi: gezinme zor, ekranlar kalabalık. Telefonda en çok durum kontrolü,
işlemler, bütçe ve ödemeler kullanılıyor. Üç yön (A/B/C) gösterildi, **B**
seçildi. 1. parça: alt menü Ana Sayfa · İşlemler · Bütçe · Ödemeler · Menü
(`MOBILE_PRIMARY_HREFS`, kısa adlar `mobileLabel`; Ödemeler sekmesinde
gecikme rozeti); tek ekleme yolu üst çubuktaki "+" (`MobileTopBar`; yüzen
düğme `QuickAddFAB` ve başlıktaki mobil "+ İşlem" silindi); telefon ana
sayfası `MobileDashboard` (kart şeridi, ay özeti, "Dikkat", son işlemler) —
masaüstü panosu `useIsMobile` ile hiç kurulmaz. 2. parça: Bütçeler telefonda
"kalan" kartı + iki sütun halka ızgarası (`MobileBudgets.tsx`; silme artık
bütçe detayının Düzenle penceresinde de var), Ödemeler'de bugünden başlayan
hafta şeridi (`WeekStrip.tsx`) + Toplam/Ödenen/Kalan kutuları, hesap
detayında hesabın renginde kart başlığı.
TestFlight (Mac'te kurulan ayrı iOS uygulaması) sonra konuşulacak.

**Yatırımlarda dönem filtresi (7 Ara 2026).** Ana Sayfa'daki gibi
Günlük/Haftalık/Aylık/Yıllık/Tüm Zamanlar + ay gezintisi + Özel; sayfaya özel,
her açılışta Tüm Zamanlar (eski tanım: değer − maliyet). Dönem seçilince K/Z =
dönem sonu − dönem başı − alımlar + satışlar, yüzde Modified Dietz
(`board/period.ts`, `usePeriodStats.ts`). Dönem başı fiyatı geçmiş seriden
(`from`'dan önceki son kapanış), süren dönemin sonu canlı fiyat; Günlük-bugün
canlı önceki kapanışla. Ziynet altınları gram serisi × bugünkü işçilik oranıyla.
Geçmiş dönemde satırlar dönem sonunda elde olanlar; işlem geçmişi, Kapanan
Pozisyonlar ve Getiri paneli de döneme göre. Stopaj ve "Bugün" canlı kalır;
XIRR tanımı gereği tüm zamanlar. Varlık fiyat grafikleri de (Klasik, Konsol,
Odak) sayfa filtresini izler: `PriceHistoryChart`'a `range` verilir, kendi
1H/1A/3A düğmeleri gizlenir; Tüm Zamanlar = ilk alımdan bugüne. Kapanan
Pozisyonlar grafiği kendi düğmeleriyle kalır.

**Hesap belge arşivi (7 Ara 2026).** Ekstre Yükle'de onaylanan ekstrenin
asıl dosyası (PDF / CSV / Excel / ekran görüntüleri) hesabın arşivine gider
(`src/lib/account-documents.ts`, migration `0032_account_documents.sql`):
özel `statements` kovası, `account_documents` tablosu, SHA-256 ile aynı dosya
ikinci kez yüklenmez, dosya üzerine yazılamaz (kovada UPDATE yok), "Doğrula"
özeti yeniden hesaplar. Satırda bankanın beyan ettiği rakamlar (`summary`:
dönem borcu, asgari, devir, dönem başı/sonu bakiyesi, satır toplamı, ekstrenin
kendi içindeki tutarlılığı) durur — ileride uyuşmazlık incelemesi bunlarla
başlar. Arayüz: hesap detayında "Belgeler" penceresi (liste, elle belge ekle,
aç / indir / doğrula / sil), Yüklenen Ekstreler detayında "Asıl belge".
Kişisel (paylaşılan alanda da yalnız yükleyen görür). Hesap silinince dosyalar
da silinir. Arşivleme hatası ekstre onayını bozmaz; bitiş ekranında söylenir.
E2E testi Supabase'i sahte oturum çereziyle taklit eder
(`e2e/account-documents.spec.ts`).

**Tekrarlayan işlemler ekranı (7 Ara 2026, kullanıcı seçimi A).** Solda liste
(Bekleyen / Önerilen / Aktif / Duraklatıldı), sağda düzenleme paneli; telefonda
panel pencerede açılır. Panelde ad, hesap, sıklık, kategori, başlangıç/bitiş
yerinde düzenlenir. "Tutar takvimi": `amountChanges: [{from:'YYYY-MM', amount,
note?}]` ile "X aydan itibaren tutar değişir" (migration
`0033_recurring_amount_changes.sql`, Claude tarafından uygulandı). `amount`
başlangıç tutarıdır; bir tarihteki tutar `amountAt(r, tarih)` ile okunur
(`src/lib/utils/recurring-amount.ts`) — onay, planlanan, tahmin, bildirim ve
ana sayfa bunu kullanır. Daha önce oluşmuş işlemler değişmez. Test:
`e2e/recurring-amount-schedule.spec.ts`.

**Kapsamlı değerlendirme (7–8 Ara 2026).** Dört alanda (kullanım, para
doğruluğu, hız, güvenlik) inceleme yapıldı; kullanıcı 1. ve 2. grubu seçti.
- 1. grup (#181): `statement_drafts` MFA (0034, CI her tabloda MFA arar);
  borç eklenirken girilen ödenmiş tutar en eski taksitleri kapatır
  (`paidVia: 'prior'`, sahte "Gecikti" yok); masaüstü ana sayfa bütçe
  bağımlılığı; dövizli işlem düzenlemesinde tutar değişmediyse TL damgası
  korunur; çıkışta push aboneliği bırakılır; ağ hatası eşitleme denemesinden
  düşmez.
- 2. grup: geri yükleme satırları geri yükleme anıyla damgalar (istemci
  `stampForRestore` + 0035 `_restore_tombstone`; üretimde `transactions` ve
  `statement_drafts`'ta "updatedAt" **timestamptz**, ötekilerde metin — yeni
  SQL türe göre yazmalı); üyenin geri yüklemesi paylaşılan alanın ödeme
  planı/hedef/kuralını silmez; Ayarlar'da "Borç Ödemelerini Doğrula" ve "Döviz
  Hesabındaki Yatırım Kayıtlarını Onar" (eskiden açılışta sessizdi) onarımları
  (kullanıcı 8 Ara 2026'da ikisini de taradı: onarılacak kayıt yok);
  hesap silme penceresi öteki hesaplardaki bakiye farkını gösterir; "Tüm Veriyi
  Sil" aileyle paylaşılan alanlara dokunmaz, taslak/geçmiş/belge arşivini de
  siler; sahibin geri yüklemesinde paylaşılan alan uyarısı.
- 3. grup A paketi (8 Ara 2026): gelecek işlemler listede yalnız önümüzdeki
  30 gün ("Tümünü göster" ile hepsi; `TransactionList`); yeni işlem formu son
  kullanılan hesapla açılır (`fintrack-last-account`); eski kenar çubuğu
  düzenleri (Kompakt, Rafine, Çift Panel) ve Ayarlar'daki seçici kaldırıldı,
  yalnız "Sade" (`SidebarPanel`) var; yatırım görünümleri kalıyor; 12 px altı
  yazı ve grafik ekseni kalmadı; masaüstü başlığı "Ana Sayfa"; etiketli gider
  yoksa Raporlar'da etiket kartları çizilmez; net varlık grafiğinde üst üste
  binen ay etiketi düşer.
- 3. grup B paketi (8 Ara 2026): telefonda tam sayfa işlem listeleri pencereyle
  kayar (`TransactionList` `pageScroll` → `useWindowVirtualizer`); telefonda
  satıra dokununca önce salt okunur özet (`TxSummary`, "⋯" sayfasının üstü),
  Düzenle oradan; kart detayında ödenmemiş son ekstre kartı (`CardDueCard`) ve
  "Bu ekstreyi öde" → `/payments?ode=card:<id>` ödeme penceresini açar;
  Ödeme Takibi günü girilmemiş kartta kesimden son ödeme günü ÖNERİR (kendiliğinden
  yazmaz — üretimde 3 kartın kesimi formun varsayılanı 1); Abonelikler ↔
  Tekrarlayan birleşmez, `linkRecurringToSubscriptions` ile iki yönlü bağlantı
  ve Abonelikler'in altında "Tekrarlayan giderlerin"; telefon Menü'sü alt
  menüdeki ve alt sayfaları tekrarlamaz; telefonda Ayarlar önce bölüm listesi,
  `#bölüm` ile tek bölüm (geri tuşu listeye döner).
- 4. grup (açılış hızı, 8 Ara 2026):
  - 4A (#189): önericinin ikonları tek tek yüklenir (`CategoryIcon` →
    `LAZY_ICONS`; şablonlu `import()` denendi, Turbopack 6000 ikonun yükleyici
    listesini ~210 KB gz her sayfaya koydu — kullanılmaz); işlem formu, iade,
    mutabakat, arama gövdesi (`PaletteBody`), bildirim paneli `next/dynamic`;
    ana sayfa `MobileHome` / `DesktopDashboard` diye ayrı. Açılış JS sayfa başı
    ~35–55 KB gz küçüldü.
  - 4B (#190): yerel-önce açılış — cihazda veri varsa store'lar önce Dexie'den
    (`withLocalOnlyPulls`, buluta gitmez, yetkili sayılmaz), sonra uzlaştıran
    çekiş arkada; `reconcilingPull` değişmeyen satırı yazmaz, kalanı `bulkPut`.
  - 4C: artımlı çekiş. Migration 0037 her eşitleme tablosuna sunucu damgalı
    `synced_at` (+ `zz_stamp_synced_at` tetiği, keep_newer_row'dan sonra koşar;
    reddedilen yazma damga almaz). İstemci tablo başına imleç tutar
    (`fintrack.pullCursor.v1`, localStorage) ve `synced_at > imleç − 5 dk` ister.
    Tam çekiş: imleç yok, yerel tablo boş, kapsam (kullanıcı/paylaşılan/salt
    okuma alanları) değişti, imleçler sıfırlandı (alan temizliği, kullanıcı
    değişimi) ya da son tam çekişten 24 saat geçti. "Bulutta olmayan yerel satırı
    yeniden kuyruğa alma" yalnız tam çekişte. Sütun yoksa oturum boyunca tam
    çekilir; push yükü `synced_at` taşımaz.

**Ortak fiyat kaydı (8 Ara 2026, migration 0036 canlı veritabanına uygulandı)**
— web ve iOS aynı dakikada aynı kur/altın fiyatını kullanır: o dakikada fiyatı
ilk çeken cihaz `price_snapshots`'a yazar (`put_price_snapshot`), öteki okur
(`get_price_snapshot`); dakikayı sunucu saati belirler. İki taraf da dakika
başında (+3 sn) yeniler (`everyMinute`, iOS `startPriceTicker`). Oturum yoksa
ya da kayıt okunamazsa canlı fiyata düşülür. Kapsam: kurlar ve altın; TEFAS
günlük resmî fiyat olduğu için zaten aynı, hisse/kripto ortak kayıtta değil.
Sebep: kullanıcı web ile telefonun net varlığı "kuruşu kuruşuna" tutsun istedi
(Kapalıçarşı fiyatı dakika dakika değiştiği için ~1.000 TL fark çıkıyordu).

**Ortak fiyat kaydı (8 Ara 2026, migration 0036 canlı veritabanına uygulandı)**
— web ve iOS aynı dakikada aynı kur/altın fiyatını kullanır: o dakikada fiyatı
ilk çeken cihaz `price_snapshots`'a yazar (`put_price_snapshot`), öteki okur
(`get_price_snapshot`); dakikayı sunucu saati belirler. İki taraf da dakika
başında (+3 sn) yeniler (`everyMinute`, iOS `startPriceTicker`). Oturum yoksa
ya da kayıt okunamazsa canlı fiyata düşülür. Kapsam: kurlar ve altın; TEFAS
günlük resmî fiyat olduğu için zaten aynı, hisse/kripto ortak kayıtta değil.
Sebep: kullanıcı web ile telefonun net varlığı "kuruşu kuruşuna" tutsun istedi
(Kapalıçarşı fiyatı dakika dakika değiştiği için ~1.000 TL fark çıkıyordu).

**iOS ana sayfa: üç görünüm (8 Ara 2026)** — Kullanıcı ana sayfayı "web gibi"
buldu, Revolut benzeri ferah ve hareketli istedi. Üç yön gösterildi
(`docs/design/ios-anasayfa-demolar.html`); üçünü de beğendi ve Ayarlar →
Görünüm → Ana sayfa'dan seçilebilmesini istedi. Ferah (varsayılan), Widget,
Katmanlı (`ios/FinTrack/Views/HomeStyles.swift`). Üçünde de üst kart şeridi
korunur, son işlemler Dikkat'in üstündedir, gelecek tarihliler kutuyla açılır.
Yalnız iOS; web ana sayfası değişmedi.

**Raporlar: "Harcaman neden değişti?" (9 Ara 2026)** — Kullanıcı ilk üç
tasarımı (şelale, tablo sütunu, yazılı özet) beğenmedi; ikinci turda F'yi
("Kategori hikâyeleri") seçti. Raporlar'da KPI kartlarının altında: en çok
değişen 3 kategori için birer kart — kaç kez harcadın (her nokta bir harcama,
kırmızı = bu dönem fazladan, kesikli = bu dönem olmayan) ve bir seferde
ortalama. Başlık farkın asıl sebebini söyler ("5 kez daha sık harcadın" ya da
"Bir seferde ortalama 45 ₺ daha fazla"). Hesap `src/lib/reports/category-stories.ts`
(kapsam kategori dağılımıyla aynı; iade kez sayılmaz, ortalamaya girmez),
kart `components/reports/sections/CategoryStoriesCard.tsx`. Karşılaştırma
dönemi Gelişmiş Analiz'deki "Önceki dönem / Geçen yıl" seçimini izler.
Telefonda ilk 2 kart görünür, üçüncüsü düğmeyle açılır. iOS'a geçmedi.

**Ekstre yükleme: asıl ad başlığın altında (9 Ara 2026)** — Kullanıcı
talebi: önizlemede düzenlenmiş başlığın ("Amazon") altında ekstredeki/dökümdeki
asıl ad küçük yazıyla görünür; başlıkla aynıysa (yalnız harf farkı) yazılmaz.
Yalnız bu ekranda; kayda yazılmaz (`sourceName`, `lib/statement-import/commit.ts`).

**Ekstre yükleme: toplu düzenleme (9 Ara 2026)** — Kullanıcı talebi:
önizlemede "Toplu düzenle" ile satırlar (ya da bölüm başlığındaki kutuyla bir
bölümün tümü) seçilir; alttaki çubuktan karar (Gider/Gelir olarak gir, Girme),
kategori ve alıcı tek seferde verilir. Her alan yalnız uyan satıra yazılır,
atlananların sayısı söylenir (`lib/statement-import/bulk.ts`,
`components/statement-import/BulkEditBar.tsx`). Esc ya da "Bitti" ile çıkılır.

**Canlı veritabanı izin denetimi (9 Ara 2026, yalnız okuma)** — 22 tablonun
hepsinde RLS açık ve zorunlu; tüm politikalar yalnız `authenticated` rolüne ve
sahibine/çalışma alanına bağlı; MFA kısıtı `error_logs` dışında hepsinde.
Geri alınan bir işlem içinde denendi: girişsiz (anon) hiçbir tabloda satır
göremiyor ve ekleyemiyor; başka bir kullanıcı (aal2) hiçbir tabloda satır
göremiyor. İki dosya kovası (receipts, statements) özel ve sahip-yalnız.
SECURITY DEFINER fonksiyonların hepsinde `search_path` sabit; anon'un
çalıştırabildiği tek fonksiyon `rls_auto_enable` (event trigger, doğrudan
çağrılamaz). Eski tablolarda anon'a kalmış tablo yetkileri RLS yüzünden
etkisiz; iOS aynı veritabanını kullandığı için dokunulmadı.

**Temizlik (9 Ara 2026)** — Hiçbir yerden çağrılmayan 6 dosya silindi
(`ui/chart`, `ui/progress`, `ui/scroll-area`, `ui/table`, `ui/textarea`,
eski `SearchTrigger`). Soğuk sunucuda birden çok sayfa derleyen iki e2e
testine 180 sn süre verildi (diğerleriyle aynı); Raporlar testinde
reload + goto tek gidişe indirildi.

**Kart farkını açıklama (9 Ara 2026, kullanıcı seçimi A "Şüpheliler
listesi")** — Kart borcu ekstreyle tutmazsa sarı uyarıdaki "Farkı açıkla"
nedenleri etkisi büyükten küçüğe listeler; her satırda tek tıkla düzeltme,
kesinler toplu düzeltilir, tek "Geri al". Hesap `lib/statement-import/diff-explain.ts`
(saf): fark "önceki dönemlerden" (bankanın devri = dönem borcu − satırlar ↔
sistemde önceki kesimdeki borç) ve "bu dönem" (satır ↔ kayıt eşleştirme)
diye ikiye bölünür. Nedenler: ters yönde/farklı tutarda kayıt, iki kez
girilmiş, kaymış taksit (bu ekstreye al / sonraki ekstreye taşı), eksik
satır (işlem formu ekstre satırıyla dolu açılır: `ModalPayload.prefill`),
ekstrede olmayan kayıt ("Aç"), önceki dönemde işareti karışık taksitli iade.
Kalan "Açıklanamayan" → Bakiye eşitle. Borca bağlı, çoklu paylı ve alanlar
arası kayıtlara otomatik dokunmaz ("Aç"). Görüneceği yerler: ekstre yükleme
"Ekstre işlendi" ekranı ve kredi kartı sayfası (kartın son yüklenen ekstresi,
`AccountCardDiff`). Yazım: `transactions.store.applyDiffFixes` (tutar
değişince `amountTry` yenilenir).

**Fark açıklaması: onaydan önce ve vadesiz hesapta (9 Ara 2026)** — Bileşen
`StatementDiffExplainer.tsx` oldu (eski adı CardDiffExplainer; eski
`BankDiffWarning` silindi). Hesap `explainBankDiff` (kart + vadesiz;
`explainCardDiff` aynı işlevin eski adı). Vadesizde fark bakiye yönünde
gösterilir ("Dökümde yok", "Dökümde bir kez"); yönü ters girilmiş kayıt gider
↔ gelir demek olduğundan otomatik çevrilmez, "Aç". Onay ekranında hesap
`simulateOps(transactions, preview.ops)` üzerinden yapılır; henüz yazılmamış
kayda ya da ekstre satırına dayanan nedenin düğmesi "Satırı aç" (o satırın
karar penceresi). Kategorisiz gider onaya yazılmadığı için onu da eksik
sayar (doğru). Hesap sayfası (`AccountStatementDiff`) vadesiz hesapta son
bakiyeli dökümü kullanır.

**Farkta "bu satır girilmeyecek" notu (10 Ara 2026)** — Onay ekranındaki fark
açıklamasında, kararı verilmiş ama eksik bilgisi olan (kategori/alıcı/açıklama
yok) satırın "Eksik satır" nedeni "Eksik bilgi · Kesin" başlığı ve "Bu satır
şu an girilmeyecek: kategori seçilmedi. Satırı açıp tamamlarsan fark kapanır."
notuyla gösterilir. Kaynak `preview.problems` ("Karar verilmedi" hariç),
`DiffPreview.blockedBy(rowKey)` ile verilir.

**Fark uyarıları kaldırıldı (11 Ara 2026, kullanıcı: "işime yaramıyor")** —
ana sayfa şeridi (`BankDiffAlert`), telefondaki "Dikkat → Fark" satırı ve hesap
sayfasındaki fark kartı (`AccountStatementDiff`, `useBankDiffs`) silindi. Fark
açıklaması (`StatementDiffExplainer`) yalnız ekstre yükleme ekranında kaldı;
"Bu değil, gizle" (`diff-dismiss.ts`) orada sürüyor. `e2e/statement-diff.spec.ts`
uyarının hesap sayfasında ve ana sayfada çıkmadığını denetler. Geri istenirse
10 Ara 2026 sürümüne (#223 civarı) bakılır.

**Kart ekstresi eşleştirme: iki atlanan satır (11 Ara 2026)** — Garanti
Platinum'da banka ile 2.974,04 ₺ fark çıktı: 10 Ara dönem içi dökümünde iki
satır sistemde "zaten var" sanılıp girilmemişti. (1) EMAAR AVM 125 ₺ (6 Ara),
10 gün önceki "Erenköy Ekmek 125 ₺" kaydına "olası mükerrer" diye bağlandı;
işyeri farklı olduğu halde yalnız tutar/tarihe bakılıyordu. Artık işyeri adı
öğrenilmiş ve farklı (`otherMerchant`: aynı anahtar, `sameCore` ya da aynı
`brandOf` değil) kayıt aday olmaz. (2) Amazon 3 × 949,68 (30 Kas), aynı
işyerinin 27 Kas'taki 3 × 774,44 grubuna "iadesi düşülmüş net tutar" diye
bağlandı. Artık grubun başka taksiti bu ekstrede toplamı farklı bir alımın
satırıyla eşleştiyse (`groupOfOtherPurchase`) grup aday olmaz. Gerçek veride
yalnız bu iki satır değişti; Kasım ekstresinde fark yok. Kullanıcının verisi
(eksik iki kayıt, 7 kuruşluk taksit farkları) ayrıca, onayıyla düzeltilecek.

**Diğer** — banka logoları (#119 – #123), İşlem Kaydı (#121), hesap detayı
içgörü sütunu ve widget'lar (#108 – #110).

### Yarım kalan / bekleyen

- **Hatırlatmalar (10 Ara'da istendi) 11 Ara 2026'da yapıldı:**
  1. "Secure password change": şifre ekranı Supabase'in istediği e-posta
     kodunu (nonce) soruyor (`AccountSettings.tsx`, `reauthenticate()`;
     `e2e/settings-password-reauth.spec.ts`). Ayar Management API ile açıldı
     (`security_update_password_require_reauthentication`). iOS şifre
     değiştiriyorsa aynı akışı ister (iOS listesine eklendi).
  2. iOS listesi kullanıcıya iOS sohbetine yapıştırması için verildi.
  3. ~200 "siz" metni "sen" diline çevrildi (92 dosya). Banka PDF metinleri
     ve ayrıştırıcı kalıpları bilerek değişmedi.
  4. TEFAS/Yahoo geçmiş serileri 10 dk süreç önbelleğinde (`ttl-memo.ts`).
- **Tera Portföy logosu (11 Ara 2026):** teraportfoy.com favicon'u düz "T";
  kullanıcının gönderdiği logo SVG olarak çizildi
  (`public/fund-logos/teraportfoy.svg`), `faviconUrl` `LOCAL_LOGOS` ile onu
  verir. "Çevrimiçi logolar" kapalıyken de görünür (dışarıya istek yok);
  fon adı gelmezse koddan bulunur (`FUND_CODE_DOMAINS`: TP2, THF). iOS'a
  kendiliğinden geçmez.

- **iOS uygulaması bu depoda, `ios/` klasöründe.** Dal gönderiminde "iOS"
  iş akışı derler, testleri koşar ve `ios/scripts/screens.txt`'teki ekran
  görüntülerini günlüğe yazar (SHOT-BEGIN/SHOT-END arası base64). `master`'a
  girince "iOS TestFlight" iş akışı TestFlight'a yükler; Mac makinesi
  bulunamazsa iptal olur, `rerun-failed-jobs` ile yeniden çalıştırılır.
- **iOS'a mobil tasarım (yön B): bitti.** Kullanıcı 8 Ara 2026'da iPhone
  uygulamasındaki tasarımın tamamlandığını bildirdi (Mac'teki oturumda
  yapıldı; bu oturumdan görülmedi). Devir notu `docs/ios-mobil-tasarim.md`
  tarihsel kayıt olarak duruyor.

- **Web'deki telefon bildirimleri (#159) kaldırıldı (8 Ara 2026).** Kullanıcı
  bildirimleri iPhone uygulamasından alıyor (orada "Hatırlatmalar" ayarı
  var); web'deki Web Push hiç kullanılmadı (abonelik 0). Kod, `/api/push`,
  Vercel zamanlayıcısı (`vercel.json`), `web-push` paketi ve Ayarlar →
  Bildirimler bölümü silindi; tablolar `0038_drop_web_push.sql` ile düştü;
  Vercel'deki VAPID / CRON_SECRET / SUPABASE_SERVICE_ROLE_KEY ayarları
  silindi. Bildirimle ilgili yeni istek iOS uygulamasında yapılır.
- **Belge arşivi (0032) — ÇALIŞIYOR (13 Ara 2026).** Migration 7 Ara 2026'da
  Claude tarafından Supabase Management API ile (ortamdaki "Supabase erişim
  anahtarı", api.supabase.com, proje `fintrack-os`) uygulandı ve doğrulandı:
  kova özel/20 MB, 4 Storage + 5 tablo politikası, RLS (başka kullanıcı adına
  ekleme reddediliyor; deneme geri alındı). Kullanıcı 13 Ara 2026'da yüklediği
  ekstrelerin "Belgeler"de göründüğünü bildirdi; gerçek kullanıcıyla uçtan uca
  akış artık doğrulanmış sayılır. Kurulumdan önce onaylanan ekstrelerin asılları
  arşivde yok; "Asıl belge" ile eklenir.
- **TÜFE verisi kendiliğinden güncellenir (8 Ara 2026):** gömülü taban
  `src/lib/inflation/tufe-data.ts` (Kasım 2026'ya kadar). Açılışta, açıklanmış
  olması gereken ay (ayın 3'ünden sonra bir önceki ay) eksikse
  `lib/inflation/refresh.ts` en çok 6 saatte bir `/api/tufe`'yi sorar; rota
  TCMB Tüketici Fiyatları sayfasını okur (`lib/inflation/tcmb.ts`). Yeni aylar
  ancak ortak aylar gömülü veriyle tutarsa ve boşluksuzsa eklenir,
  localStorage'da (`fintrack.tufeExtra.v1`) saklanır; grafikler bir sonraki
  açılışta yeni ayı kullanır. TCMB sayfası değişirse/erişilemezse sessizce
  gömülü veriyle devam eder ("TÜFE <ay>'a kadar"). iOS uygulaması bu
  mekanizmayı kullanmıyor.
- Taksitli iade onarımı: yok. Kullanıcı taksitli iade onarımını 5 Aralık'ta çalıştırdı ve
  "sorun kalmadı" dedi: kart limiti bankayla tutuyor. Tarama çıktısı ve son
  limit rakamı paylaşılmadı; 3,25 TL'lik kalan farkın da kapandığı bu
  beyana dayanıyor.

- **Güvenlik taraması (8 Ara 2026):** 14 başlıkta sıfırdan SAST (`sast/`,
  özet `sast/final-report.md`). 1 orta bulgu (paylaşılan alanda düzenleyicinin
  sahte `updatedAt` ile satırı dondurması) + 2 ek bulgu (/auth/callback açık
  yönlendirme, fiş yolu) aynı gün düzeltildi: `0039_sane_updated_at.sql`,
  `src/lib/safe-next.ts`, `isOwnReceiptPath`. Üretimde zehirli damga yoktu.

### Başlanmayan (öncelikleri belirsiz)

- Dosyanın başındaki "Kalan işler" listesine bak.

## 3. Sıradaki adım

Dosyanın başındaki **"BURADAN DEVAM ET"** bölümüne bak; kalan işler orada.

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
- **Web ve telefonda fiyatlar ortak kayıttan gelsin** (8 Ara 2026, "evet ortak
  fiyat kaydını yap"); veritabanına `price_snapshots` tablosu eklendi.
- **iOS rakam kutularında görsel/tipografik hiyerarşi** (9 Ara 2026, "Devam").
  Dört seviye: 1) ana değer (`.largeTitle`/`.title` kalın, `KeyFigure`),
  2) ikincil değer (`.headline`, `MetricCell` / `RollingMetricCell`),
  3) etiket (`.footnote`, soluk, değerin üstünde), 4) not (`.footnote`, soluk).
  Ortak bileşenler `ios/FinTrack/Views/Metrics.swift` (`KeyFigure`, `DeltaLine`,
  `MetricCell`, `LedgerRow`, `MetricChip`). Hücreler üstten hizalı; aynı bilgi
  iki kez yazılmaz; ana değer ile ikincil ızgara arasında `Divider`. Yeni rakam
  kartı yazarken sabit `.system(size:)` ya da `.caption` etiket kullanılmaz.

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
Realtime, Storage) · Recharts 3.8 · Vitest · Playwright. Ayrıntı: `README.md`.

**Komutlar:** `npm test` (2030 test, hepsi geçiyor) · `npm run lint` ·
`npm run typecheck` · `npx playwright test` (82 dosya, CI'da dört
makinede) · `npm run dev`.

**Yerelde çalıştırma (Supabase'siz):**
`AUTH_BYPASS=1 NEXT_PUBLIC_SUPABASE_URL=https://e2e-placeholder.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=e2e-placeholder-anon-key npx next dev -p 3457`.
`next build` yerelde Supabase env'i olmadan prerender'da düşer; CI'da sorun yok.
Dev sunucusu `next build` sonrası ölebilir, yeniden başlatılır.

### Önemli dosyalar

- Ekstre içe aktarma: `src/lib/statement-import/` (`statement.ts`,
  `garanti-period.ts`, `garanti-card.ts`, `odeabank-card.ts`, `classify.ts`;
  altın testler `golden.test.ts` + `__snapshots__/`).
- Onarımlar: `src/lib/utils/refund-installments.ts`,
  `src/components/settings/RefundSignRepair.tsx`, `InstallmentSplitRepair.tsx`.
- İşlem tablosu: `src/components/transactions/TransactionList.tsx`
  (`AltTxRow`, `COL_DEFS`, `visibleAltCols`), `views/TableView.tsx`,
  `src/lib/hooks/useColumnOrder.ts`, `useAccountListStyle.ts`.
- Kenar çubuğu: `src/components/layout/sidebar/SidebarPanel.tsx`, `nav.ts`,
  `useSidebarPrefs.ts`; `src/lib/sidebar-fav-height.ts`.
- Yükleme: `src/components/ui/ChartSkeleton.tsx`, `SmoothHeight.tsx`,
  `src/lib/hooks/useChartsReady.ts`, `src/lib/reload-stores.ts`.
- Aylık Özet: `src/app/(main)/reports/monthly/page.tsx`,
  `src/lib/utils/monthly-summary.ts`.

### Git ve dağıtım

- Geliştirme dalı oturuma göre değişir; ortamın verdiği dal kullanılır. Doğrudan `master`'a yazılmaz.
- PR'lar **squash** ile merge ediliyor. Merge sonrası dal
  `git fetch origin master && git merge --no-edit FETCH_HEAD && git push` ile
  eşitlenir. **Force push yapılmıyor.**
- Bir PR açıkken dala yeni commit itilmez (head sha değişir, merge düşer).
- GitHub'a yalnız `gh api` (REST) ile erişiliyor.
- Canlıya alma: PR → `check-runs` yeşil (iPhone'da `test` ve `build` şart) →
  `gh api -X PUT repos/mylifer/fintrack-os/pulls/N/merge -f merge_method=squash -f sha=<head>` →
  `deployments?sha=<merge>&environment=Production` durumu `success`.

## 6. Denenip vazgeçilenler

- **iOS: sekme kökünde büyük başlık** (`navigationTitle` varsayılanı). iOS 26'da
  iç sayfadan geri dönüşte gezinme çubuğu ile kaydırma alanı arasında sonsuz
  döngü; uygulama donup kapanıyordu. Başlıklar `.inline` kalır.
- **iOS: itilen sayfada `navigationDestination` kaydetmek** ya da NavigationStack
  yolunu her çizimde yeni `Binding(get:set:)` ile vermek. İkisi birlikte yığını
  döngüye sokuyor (Yatırımlar ~30 sn). Hedefler yalnız `appDestinations()`'ta,
  yol `TabPath` nesnesine `@Bindable` ile bağlanır.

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
- **Recharts 3.8 çubuk animasyonu** — `Bar` animasyonu unmount'ta setState
  çağırıp "Maximum update depth exceeded" üretiyordu (networth-tooltip e2e'si
  aralıklı kırılıyordu). Nakit akışı çubuklarında `isAnimationActive={false}`.
- **Favori yerini istemcide betikle ayırmak** — `next/script`
  `beforeInteractive` App Router'da ilk boyamadan sonra çalışıyor; işe yaramadı.
  Çözüm çerez + sunucu tarafı CSS değişkeni.
- **e2e'de fare daralmış menünün üstünde kalırsa** hover peek menüyü panelin
  üstüne açıp tıklamayı engeller; testte fare panele götürülür
  (`e2e/sidebar-panel.spec.ts`).

## 7. Çalışma şekli (kullanıcının tercihleri)

- **Kullanıcının kodlama eğitimi yok.** Sade Türkçe, kısa cümleler; kod yerine
  "ne oldu, neden oldu, ne değişti".
- **Kalıcı talimat (4 Ara 2026):** her iş bitince onay beklemeden doğrudan
  canlıya alınır. Doğrulama (test, lint, typecheck, gerçek uygulamada görsel
  kontrol) atlanmaz; CI kırmızıysa merge edilmez. İstisna: tasarım seçenekleri
  istenirse (HTML örnekleri) önce kullanıcının seçimi beklenir.
- **Gerçek uygulamada doğrulama bekler.** Playwright ile açıp ekran görüntüsü /
  kare kare ölçümle (konum, kayma) göstermek beklenen davranış.
- Animasyon ve geçişlerde "yağ gibi" pürüzsüzlük istiyor: kayma, zıplama, ara
  değerin görünmesi hata sayılır.
- Daha önce yaptığı düzeltmeler (tekrarlanmasın):
  - Tooltip tüm kartların üstünde olmalı ve kesilmemeli; pencere dışına taşmamalı.
  - Taksitli alımda **toplam tutar satır içinde** görünmeli.
  - Tooltip kalemleri hiyerarşik başlıklara ayrılmalı, "+9 işlem" diye
    kısaltılmamalı.
  - Açılır panel başlığı menü öğesi olmamalı; bölüm sayfası başlığın altında
    ilk satır olmalı.
  - Yükleme sırasında boş alan değil, gerçeğe benzeyen hareketli iskelet.
- Yapılmayacaklar: force push; `master`'a doğrudan commit; yalnızca testlere
  bakıp "çalışıyor" demek.

## 8. Riskler ve açık sorular

- **iOS 27 SDK (Apple ITMS-90725, Nisan 2027 şartı):** 24 Ara 2026'da iki iş
  akışı da GitHub'ın `xcode-27` makinesine geçti (`macos-27` etiketi yok). En
  yeni kararlı Xcode seçilir; "Release Candidate" ve beta atlanır.

**Kullanıcıya sorulacaklar**

- Şu an yok.

**Doğrulanmamış varsayımlar**

- Şu an yok. (Kart limitleri artık taramada kendiliğinden denetlenir;
  kullanıcıdan karşılaştırma istenmez.)

**Bilinen sınırlar**

- CI'da hata ayıklama sürümünde açılış perdesi (sekmelerin ön kurulumu) yüklü
  makinede 10 saniyeyi aşabiliyor. Gerçek telefonda böyle bir yavaşlık
  bildirilmedi; ekran görüntüleri artık perdenin kalkmasını beklediği için iş
  akışını bozmuyor.

- İade işareti onarımı yalnız işaretleri karışık grupları yakalar; aynı yönde
  ama tutarı sapan grupları "Taksit tutarları" kontrolü listeler.
- "Tek iade olarak gir" aynı işyerinden alım bulamazsa bağ önermez; o zaman
  kullanıcı "Diğer…" listesinden seçer.
- Kart kıyası, açılış borcundaki gelecek taksitleri yalnız ekstrede o taksitin
  satırı varsa ayırabilir (`opening-installments.ts`). Açılış borcu o taksitleri
  kapsamıyorsa ya da fark onlarla açıklanmıyorsa hiçbir şey düşülmez, uyarı kalır.
- Canlı adrese bulut ortamından ancak ağ izni verilirse erişilir; izin yoksa
  üretim deploy'u Vercel'in GitHub'a bildirdiği durumla doğrulanır.
