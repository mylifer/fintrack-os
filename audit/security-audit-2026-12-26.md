# FinTrack OS — Güvenlik Denetimi (26 Aralık 2026)

**Kapsam:** web uygulaması, sunucu uçları, veritabanı kuralları (0001–0042), iPhone
uygulaması, yayın iş akışları, bağımlılıklar, git geçmişi.
**Yöntem:** Salt okunur inceleme (`audit/security-audit-prompt.md`). Veritabanı kuralları
depodaki SQL'den **boş, yerel bir Postgres'te** kurulup saldırı denemeleriyle sınandı.
Canlı Supabase'e ve canlı siteye hiçbir istek atılmadı; kod ve veri değiştirilmedi.
**Önceki denetimler:** 29 Ağustos 2026 (`security-audit-2026-08-29.md`), 8 Aralık 2026 (`sast/`).

## 1. Yönetici özeti

- **Kritik, yüksek ya da orta bulgu yok.** Yabancı bir hesap başkasının hiçbir satırını
  okuyamadı, yazamadı, silemedi.
- Bir düşük bulgu (G1) var: yalnız paylaşılan alana davet edilmiş, düzenleme yetkili bir
  üyenin kötü niyetli olması ve alan sahibinin de bir onay vermesi gerekiyor.
- Ağustos'ta açık kalan F2, F4 ve F6 ile H1 kapanmış.
- Bilinen açığı olan paket yok (`npm audit`: 0).

## 2. Bulgu

### G1 — İşlem Kaydı'nda geri alma, kaydın hangi alana ait olduğunu denetlemiyor (düşük)

- **Yer:** `src/lib/activity-undo.ts` (`planUndo`), çağıran `src/components/settings/ActivityLogCard.tsx`.
- **Sorun:** Paylaşılan alanın işlem kaydını düzenleyen üyeler de yazabilir. Geri alma, kaydı
  yalnız kimliğiyle bulur; kaydın o alana ait olup olmadığına ve hangi alanların geri
  yazıldığına bakmaz.
- **Etki:** Gerçeğe uymayan bir geçmiş satırı geri alınırsa sahibin **kişisel** alanındaki bir
  kayıt değişebilir ya da paylaşılan alana taşınabilir.
- **Neden düşük:** üç şart birden gerekir: davetli bir düzenleyici, kişisel kaydın rastgele
  üretilmiş kimliğini bilmesi (normalde görünmez) ve sahibin geri almayı onaylaması.
- **Öneri:** kaydın şu anki alanı geçmiş satırının alanıyla aynı değilse geri almayı engelle;
  `workspaceId`, `user_id` ve `id` geri yazılmasın. iPhone'da geri alma olmadığı için etkilenmiyor.

## 3. Sertleştirme notları (tek başına kullanılabilir değil)

| No | Not | Öneri |
|---|---|---|
| S1 | Düzenleyen üye, paylaşılan alandaki kayıtları ve işlem geçmişini **kalıcı** silebilir (`0021`, `0029`, `0030` silme politikaları). Uygulama hep geri alınabilir siler; kural daha geniş. | Kalıcı silmeyi alan sahibine bırak |
| S2 | Web PIN ekranında yanlış deneme sınırı yok (`AppLockGate.tsx`). PIN bir görüntü kilididir, hesabı korumaz. | 5 yanlıştan sonra artan bekleme |
| S3 | `user_backups` satırında boyut sınırı yok (`0005`); belge ve fişlerde dosya başına sınır var, toplam yok. Kayıt formu herkese açık. | Yedeğe boyut sınırı; kullanılmıyorsa yeni kayıtları Supabase'den kapat |
| S4 | iPhone'da widget özeti ve bekleyen paylaşım dosyası, şifreli cihaz yedeğine girebilen türde saklanıyor (`WidgetSnapshot.swift`). Oturum anahtarı girmiyor. | `...ThisDeviceOnly` |
| S5 | iPhone'da çıkıştan sonra "gizlenen tekrarlayan öneriler" listesi telefonda kalıyor (`AppModel.swift`). | Çıkışta temizle |
| S6 | "Çevrimiçi logolar" web'de varsayılan kapalı, iPhone'da açık. iPhone yalnız bilinen marka alan adını Google'a sorar; işlem açıklaması gitmez. | Tercih konusu |
| S7 | İki adımlı girişi olan hesapta, yalnız şifreyle kullanıcının kendi hata kayıtları okunabilir (`0027`). Tutar içermez. | Okumaya iki adım şartı |
| S8 | TestFlight akışı `master` dışında eski bir geliştirme dalından da başlıyor (`ios-testflight.yml`). Yalnız depoya yazma yetkisi olan kullanabilir. | Eski dalı listeden çıkar |

## 4. Ağustos'ta açık kalanların bugünkü durumu

| No | Konu | Durum |
|---|---|---|
| F2 | İşlem açıklamalarının logo servislerine gitmesi | **Kapandı.** Yalnız ayar açıksa ve alıcı adları için; ayar varsayılan kapalı |
| F4 | Fiyat geçmişinde sınırsız istek | **Kapandı.** Tarih tabanı, kısa süreli hafıza ve istek sınırı var |
| F6 | Yedekteki ikon adresiyle dışarı istek | **Kapandı.** Web'de tarayıcı kuralı engelliyor; iPhone yalnız alan adını kullanıyor |
| H1 | Tarayıcı güvenlik kuralı yalnız rapor modundaydı | **Kapandı.** Zorunlu, ihlaller kaydediliyor |
| H5 | Yedekte boyut sınırı | Açık → S3 |
| H9 | Onarımda eski kullanıcının kategori adı | Pratikte kapalı: kullanıcı değişince yerel veri siliniyor |
| H10 | "Tüm veriyi sil" kategori ve kurallara dokunmuyor | Bilinçli karar, kodda yazılı |

## 5. Temiz çıkan alanlar

| Alan | Nasıl bakıldı |
|---|---|
| Hesaplar arası ayrım | 24 tablonun hepsinde yabancı hesapla okuma ve silme: 0 satır. Başkası adına yazma, satırı ele geçirme, kendini sahip yazma, davet üretme, kullanılmış davet: hepsi reddedildi |
| Salt okuma üyesi | 10 tabloda ekleme reddedildi; güncelleme ve silme 0 satır; rol yükseltme reddedildi |
| Düzenleyen üye | Sahibin kişisel alanını, yedeklerini, belgelerini, taslaklarını görmüyor; satırı kendi alanına taşıyamıyor; üye ekleyip çıkaramıyor |
| Çıkarılan üye | 0 satır; eski davet çalışmıyor |
| İki adımlı giriş | Yalnız şifreyle: finans verisi, dosyalar ve yedekler 0; yazma, davet ve hesap silme reddedildi |
| Girişsiz erişim | Hiçbir tabloya izin yok |
| Dosyalar (fiş, ekstre) | Yalnız sahibinin klasörü; kısa süreli adresle açılıyor |
| Yetkili fonksiyonlar | Hepsinde arama yolu sabit; iç fonksiyonlar kullanıcıya kapalı |
| Sunucu uçları | Dış adresler sabit, girdiler doğrulanıyor, istek sınırı ve sınırlı hafıza var |
| Giriş ve e-posta bağlantıları | Yönlendirme yalnız kendi sitemize; şifre sıfırlama sayfası yalnız e-postadan gelen bağlantıyla açılıyor |
| Sayfaya kod yerleştirme | Kullanıcı metni HTML olarak basılmıyor; tarayıcı kuralı zorunlu |
| Excel/PDF okuma | Şişirilmiş dosya sınırı var; belge sunucuya gitmeden cihazda okunuyor |
| iPhone | Oturum anahtarı cihaza bağlı; önbellek şifreli ve yedek dışı; çıkışta önbellek, widget, site oturumu ve bekleyen dosya siliniyor; site sayfası yalnız kendi adresimize açık |
| Sızmış anahtar | Dosyalarda ve 1.703 commit'lik geçmişte yok; kişisel veri dosyası da hiç eklenmemiş |
| İş akışları | Gizli anahtarlar yalnız TestFlight akışında; PR'lardan çalışan akışlarda yok (S8 notuyla) |

## 6. Bakılamayanlar

- **Canlı veritabanı kurallarının gerçek hali.** Depodaki kurallar sınandı; canlıda elle yapılmış
  bir değişiklik varsa bu denetim görmez. Salt okunur bir katalog sorgusuyla doğrulanabilir.
- **Supabase giriş ayarları:** yeni kayıt açık mı, e-posta doğrulaması ve sunucudaki şifre kuralı.
- **Canlı sitenin yanıt başlıkları** (bu ortamdan siteye erişim yok).

## 7. Önerilen sıra

1. G1 ve S2 (yalnız web kodu, küçük).
2. S1, S3, S7 (tek veritabanı değişikliği).
3. S4, S5, S8 (iPhone, sıradaki sürümle).
4. Canlı kuralların salt okunur doğrulanması.

Bu denetimde düzeltme yapılmadı; uygulanması ayrı onaya bağlı.
