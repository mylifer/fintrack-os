-- ============================================================================
-- 0031 — Telefon bildirimleri (Web Push)
--
-- İki YENİ tablo; mevcut tabloların satırlarına DOKUNULMAZ.
--
-- push_subscriptions: bildirim almayı açan her cihazın tarayıcı aboneliği
--   (endpoint + şifreleme anahtarları). Ayarlar → Bildirimler'de "Bu cihazda
--   aç" ile yazılır, "Kapat" ile silinir. Sunucu, gönderimde 404/410 dönen
--   (tarayıcının iptal ettiği) aboneliği siler.
--
-- push_reminders: gönderilecek hatırlatmalar. İSTEMCİ hesaplar (kart son
--   ödeme günü, tekrarlayan ödemeler, onay bekleyen işlemler, vade sonları —
--   uygulamanın kendi hesap kuralları; src/lib/push/reminders.ts) ve her
--   açılışta önümüzdeki ~5 haftayı yeniden yazar: gönderilmemiş eski satırlar
--   silinir, yenileri eklenir. Sunucu (Vercel zamanlayıcısı, her sabah) yalnız
--   bu tabloyu okur; finans verisine dokunmaz.
--
-- Paylaşım: yok. Satırlar KİŞİSELdir (çalışma alanı sütunu yok) — eşin
--   telefonu kendi hatırlatmalarını kendi cihazından yazar.
-- HESAP SİLME: user_id → auth.users ON DELETE CASCADE.
-- Idempotent.
-- ============================================================================

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device text,                         -- kısa cihaz etiketi (Ayarlar'da listelenir)
  created_at timestamptz not null default now()
);

create table if not exists public.push_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,                   -- kaynak + gün (ör. 'payment:<id>:due'); aynı gün tekrar gönderilmez
  fire_date date not null,             -- İstanbul takvim günü
  title text not null,
  body text not null,
  url text,                            -- bildirime dokununca açılacak sayfa
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, key, fire_date)
);

create index if not exists push_reminders_due_idx
  on public.push_reminders (fire_date) where sent_at is null;

grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_reminders to authenticated;
grant all on public.push_subscriptions to service_role;
grant all on public.push_reminders to service_role;
revoke all on public.push_subscriptions from anon;
revoke all on public.push_reminders from anon;

alter table public.push_subscriptions enable row level security;
alter table public.push_subscriptions force row level security;
alter table public.push_reminders enable row level security;
alter table public.push_reminders force row level security;

do $$
declare
  t text;
  pol text;
begin
  foreach t in array array['push_subscriptions', 'push_reminders'] loop
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on public.%I;', pol, t);
    end loop;
    execute format($f$
      create policy %1$s_own on public.%1$I for all to authenticated
        using (user_id = (select auth.uid()))
        with check (user_id = (select auth.uid()))
    $f$, t);
    execute format($f$
      create policy %1$s_mfa_required on public.%1$I as restrictive for all to authenticated
        using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()))
    $f$, t);
  end loop;
end $$;
