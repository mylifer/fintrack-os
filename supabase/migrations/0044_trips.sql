-- ============================================================================
-- 0044 — Seyahatler: trips
--
-- Kullanıcı seyahatin adını ve tarihlerini yazar; o günlerdeki harcamalar
-- KENDİLİĞİNDEN o seyahate sayılır. Bağ TÜRETİLİR (src/lib/trips/index.ts),
-- işlemlere hiçbir şey yazılmaz. Bu tablo yalnız adı, tarihleri ve elle yapılan
-- iki düzeltmeyi tutar:
--   "includedIds": tarih dışında kalsa da sayılacaklar (önceden alınan bilet)
--   "excludedIds": o günlerde olsa da sayılmayacaklar
-- Anahtar: taksitli alışverişte grup kimliği, değilse işlemin kimliği.
-- YENİ tablo — mevcut tabloların satırlarına DOKUNULMAZ.
--
-- Örnek alınan desen: transaction_rules (0025). Ondan sonra gelen kurallar da
-- burada kurulur: synced_at (0037), aa_sanitize_updated_at (0039), kalıcı silme
-- kilidi (0043). Taşıma koruması (0026) ve salt okuma kilidi (0028) olay
-- tetikleyicileriyle kendiliğinden gelir; aşağıda açıkça da çağrılır.
-- Davet temizliği (0028/0030) set_workspace_owner taşıyan her tabloyu kapsar.
--
-- ⚠️ ÖN KOŞUL: 0013, 0016, 0021, 0026, 0028, 0037, 0039, 0043.
-- ⚠️ DEPLOY SIRASI: Seyahatler ekranı yayına alınmadan ÖNCE çalıştırılmalı.
--    Uygulanmazsa istemci seyahatleri YALNIZ YEREL tutar (engine.ts
--    tablesMissingInCloud); migration sonrası ilk açılışta buluta gider.
--
-- YEDEK: savings_goals ile aynı yol (backup-sync.ts → replaceOutboxTables).
-- HESAP SİLME: user_id → auth.users ON DELETE CASCADE.
-- Bilinçli olarak CHECK kısıtı yok (0011/0015 gerekçesi). Idempotent.
-- ============================================================================

create table if not exists public.trips (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  "name" text not null,
  "startDate" text not null,           -- 'YYYY-MM-DD', dahil
  "endDate" text not null,             -- 'YYYY-MM-DD', dahil
  "includedIds" jsonb,
  "excludedIds" jsonb,
  "createdAt" text,
  "updatedAt" text,
  "workspaceId" text,
  deleted_at timestamptz,
  synced_at timestamptz not null default now()
);

grant select, insert, update, delete on public.trips to authenticated;
grant all on public.trips to service_role;
revoke all on public.trips from anon;

create index if not exists trips_user_live_idx on public.trips (user_id) where deleted_at is null;
create index if not exists trips_user_synced_at_idx on public.trips (user_id, synced_at);

-- ── RLS: sahip-veya-alan-üyesi (0021) + MFA (0013) ──────────────────────────
alter table public.trips enable row level security;
alter table public.trips force row level security;

drop policy if exists trips_select on public.trips;
drop policy if exists trips_insert on public.trips;
drop policy if exists trips_update on public.trips;
drop policy if exists trips_delete on public.trips;
drop policy if exists trips_mfa_required on public.trips;

create policy trips_select on public.trips for select to authenticated
  using (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()));
create policy trips_insert on public.trips for insert to authenticated
  with check (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()));
create policy trips_update on public.trips for update to authenticated
  using (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()))
  with check (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()));
create policy trips_delete on public.trips for delete to authenticated
  using (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()));
create policy trips_mfa_required on public.trips
  as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- ── Tetikleyiciler (ad sırasıyla koşar) ─────────────────────────────────────
drop trigger if exists aa_sanitize_updated_at on public.trips;
create trigger aa_sanitize_updated_at before insert or update on public.trips
  for each row execute function public.sanitize_updated_at();

drop trigger if exists keep_newer_row on public.trips;
create trigger keep_newer_row before update on public.trips
  for each row execute function public.keep_newer_row();

drop trigger if exists set_workspace_owner on public.trips;
create trigger set_workspace_owner before insert or update on public.trips
  for each row execute function public.set_workspace_owner();

drop trigger if exists zz_stamp_synced_at on public.trips;
create trigger zz_stamp_synced_at before insert or update on public.trips
  for each row execute function public.stamp_synced_at();

select public.ensure_workspace_move_guards();
select public.ensure_workspace_viewer_policies();

-- ── Realtime yayını (0016) ──────────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime yayını yok — canlı senkron atlandı';
    return;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trips'
  ) then
    alter publication supabase_realtime add table public.trips;
  end if;
end $$;

-- ============================================================================
-- DOĞRULAMA
--   select relrowsecurity, relforcerowsecurity from pg_class
--    where relnamespace = 'public'::regnamespace and relname = 'trips';      -- t, t
--   select policyname from pg_policies where tablename = 'trips';            -- 9
--   select tgname from pg_trigger where tgrelid = 'public.trips'::regclass
--    and not tgisinternal;                                                   -- 5
-- ============================================================================
