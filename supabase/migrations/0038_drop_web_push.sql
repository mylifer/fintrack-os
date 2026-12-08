-- 0038: Web'deki telefon bildirimleri kaldırıldı (8 Ara 2026, kullanıcı kararı).
-- Kullanıcı bildirimleri iPhone uygulamasından alıyor; web'deki Web Push
-- (0031) hiç kullanılmadı: iki tablo da boştu (abonelik 0, hatırlatma 0).
-- Uygulama kodu, /api/push uçları ve Vercel zamanlayıcısı aynı işte silindi.

drop table if exists public.push_reminders;
drop table if exists public.push_subscriptions;
