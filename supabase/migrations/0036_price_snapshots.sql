-- ============================================================================
-- 0036 — Ortak fiyat kaydı (web ve iOS kuruşu kuruşuna aynı değer)
--
-- Kurlar ve altın (Kapalıçarşı) dakika dakika değişiyor; her cihaz fiyatı
-- kendisi çekince aynı anda bakılan iki ekran farklı net varlık gösteriyordu.
-- Artık o dakikada fiyatı İLK çeken cihaz kaydı buraya yazar, aynı dakikada
-- bakan öteki cihaz aynı kaydı okur.
--
-- Dakikayı SUNUCU saati belirler (cihaz saatleri birkaç saniye kayabilir).
--   get_price_snapshot()        → bu dakikanın kaydı, yoksa null
--   put_price_snapshot(p_data)  → kayıt bu dakikadan eskiyse yazar; her
--                                 durumda saklanan (kazanan) kaydı döner.
--                                 Aynı dakikada iki cihaz yazarsa ilki kalır,
--                                 ikincisi ilkinin fiyatını alır.
--
-- data: web PriceData (usdTry, eurTry, gbpTry, goldGramTry, …, updatedAt ms).
-- Satır KİŞİSELdir (kullanıcı başına tek satır, çalışma alanı yok).
-- HESAP SİLME: user_id → auth.users ON DELETE CASCADE.
-- Mevcut tablolara dokunulmaz. Idempotent.
-- ============================================================================

create table if not exists public.price_snapshots (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  minute timestamptz not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

grant select, insert, update, delete on public.price_snapshots to authenticated;
grant all on public.price_snapshots to service_role;
revoke all on public.price_snapshots from anon;

alter table public.price_snapshots enable row level security;
alter table public.price_snapshots force row level security;

do $$
declare
  pol text;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'price_snapshots' loop
    execute format('drop policy if exists %I on public.price_snapshots;', pol);
  end loop;
  create policy price_snapshots_own on public.price_snapshots for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
  create policy price_snapshots_mfa_required on public.price_snapshots as restrictive for all to authenticated
    using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
end $$;

create or replace function public.get_price_snapshot()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select data from public.price_snapshots
   where user_id = auth.uid() and minute = date_trunc('minute', now())
$$;

create or replace function public.put_price_snapshot(p_data jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  m timestamptz := date_trunc('minute', now());
  out jsonb;
begin
  if auth.uid() is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  -- Bozuk kayıt öteki cihazı zehirlemesin: kur ve gram altın pozitif olmalı
  if jsonb_typeof(p_data) <> 'object'
     or jsonb_typeof(p_data -> 'usdTry') <> 'number' or (p_data ->> 'usdTry')::numeric <= 0
     or jsonb_typeof(p_data -> 'goldGramTry') <> 'number' or (p_data ->> 'goldGramTry')::numeric <= 0
     or length(p_data::text) > 8192 then
    raise exception 'geçersiz fiyat kaydı' using errcode = '22023';
  end if;
  insert into public.price_snapshots as s (user_id, minute, data)
  values (auth.uid(), m, p_data)
  on conflict (user_id) do update
    set minute = excluded.minute, data = excluded.data, updated_at = now()
    where s.minute < excluded.minute;
  select data into out from public.price_snapshots where user_id = auth.uid();
  return out;
end;
$$;

revoke all on function public.get_price_snapshot() from public, anon;
revoke all on function public.put_price_snapshot(jsonb) from public, anon;
grant execute on function public.get_price_snapshot() to authenticated;
grant execute on function public.put_price_snapshot(jsonb) to authenticated;
