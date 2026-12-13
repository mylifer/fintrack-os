-- ============================================================================
-- 0040 — Son bilinen fon / hisse fiyatları (cihazdan bağımsız)
--
-- TEFAS 12 Ara 2026'da planlı bakıma girdi (Takasbank bakım sayfası dönüyor).
-- Son fiyat yalnız cihazda (localStorage) saklandığı için o cihazda kayıt
-- yoksa fon 0 / "fiyat bekleniyor" görünüyor, net varlık ve istatistikler
-- boşalıyordu. Artık başarıyla alınan her fiyat buraya da yazılır; kaynak
-- kapalıyken hangi cihazdan açılırsa açılsın son gerçek fiyat buradan gelir.
--
-- code: TEFAS fon kodu ('ZBJ') ya da piyasa varlık anahtarı ('BIST:THYAO').
-- data: { code, name, price, prevPrice?, date } — web TefasFundPrice.
-- Satır KİŞİSELdir (kullanıcı başına kod başına tek satır, çalışma alanı yok).
-- Yeni tarih eskiyi ezer; eski tarihli yazım yok sayılır.
-- HESAP SİLME: user_id → auth.users ON DELETE CASCADE.
-- Mevcut tablolara dokunulmaz. Idempotent.
-- ============================================================================

create table if not exists public.fund_prices (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9:._-]{1,40}$'),
  data jsonb not null check (
    jsonb_typeof(data) = 'object'
    and jsonb_typeof(data -> 'price') = 'number' and (data ->> 'price')::numeric > 0
    and jsonb_typeof(data -> 'date') = 'string' and (data ->> 'date') ~ '^\d{4}-\d{2}-\d{2}$'
    and length(data::text) <= 2048
  ),
  updated_at timestamptz not null default now(),
  primary key (user_id, code)
);

grant select, insert, update, delete on public.fund_prices to authenticated;
grant all on public.fund_prices to service_role;
revoke all on public.fund_prices from anon;

alter table public.fund_prices enable row level security;
alter table public.fund_prices force row level security;

do $$
declare
  pol text;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'fund_prices' loop
    execute format('drop policy if exists %I on public.fund_prices;', pol);
  end loop;
  create policy fund_prices_own on public.fund_prices for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
  create policy fund_prices_mfa_required on public.fund_prices as restrictive for all to authenticated
    using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
end $$;

-- Toplu yazım: yalnız daha yeni (ya da aynı gün) tarihli fiyat eskiyi ezer.
create or replace function public.put_fund_prices(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'object' or length(p_rows::text) > 131072 then
    raise exception 'geçersiz fiyat listesi' using errcode = '22023';
  end if;
  insert into public.fund_prices as f (user_id, code, data)
  select auth.uid(), e.key, e.value
    from jsonb_each(p_rows) e
   where e.key ~ '^[A-Z0-9:._-]{1,40}$'
     and jsonb_typeof(e.value) = 'object'
     and jsonb_typeof(e.value -> 'price') = 'number' and (e.value ->> 'price')::numeric > 0
     and jsonb_typeof(e.value -> 'date') = 'string' and (e.value ->> 'date') ~ '^\d{4}-\d{2}-\d{2}$'
     and length(e.value::text) <= 2048
  on conflict (user_id, code) do update
    set data = excluded.data, updated_at = now()
    -- ISO tarih metni sıralanabilir (YYYY-MM-DD)
    where (f.data ->> 'date') <= (excluded.data ->> 'date');
end;
$$;

revoke all on function public.put_fund_prices(jsonb) from public, anon;
grant execute on function public.put_fund_prices(jsonb) to authenticated;
