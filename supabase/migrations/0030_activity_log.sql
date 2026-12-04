-- ============================================================================
-- 0030 — İşlem Kaydı: activity_log
--
-- Uygulamada yapılan HER oluşturma / düzenleme / silme / geri yükleme bir
-- satır olarak tutulur (hesap, işlem, kategori, bütçe, borç, kişi, kural…).
-- Ayarlar → İşlem Kaydı paneli bu satırları gösterir ve bir eylemi (ya da
-- toplu bir eylemin tamamını, "batchId" ile) GERİ ALMAYI sağlar. Geri alma da
-- yeni bir satır olarak kaydedilir ("undoOf" = geri alınan grup).
-- YENİ tablo — mevcut tabloların satırlarına DOKUNULMAZ.
--
-- SATIRLARI KİM YAZAR: transaction_history (0029) ile aynı merkez — sync
-- engine'in yerel yazma primitive'leri, ana yazmayla AYNI IndexedDB
-- işleminde (engine.ts recordActivity, diff: src/lib/sync/activity.ts).
-- Değerler geri alınabilecek kadar TAM tutulur; çok büyük bir değer (ör. fiş
-- görseli) kırpılırsa satır "partial" işaretlenir ve geri alınmaz.
--
-- SAKLAMA: istemci yerelde 90 günü tutar; panel buluttan da son 90 günü okur.
-- APPEND-ONLY: istemci bu tabloya UPDATE/DELETE üretmez (yetki gene de
-- verilir — outbox upsert'ü ON CONFLICT DO UPDATE yapar).
--
-- REALTIME YAYINI YOK (bilinçli): kayıt yalnız panel açıldığında okunur;
-- her yazmada ikinci bir canlı olay üretmek bütün cihazlara gereksiz trafik
-- olurdu.
--
-- ⚠️ ÖN KOŞUL: 0013, 0016, 0021, 0028 (bkz. 0029).
-- ⚠️ Uygulanmazsa istemci kaydı YALNIZ YEREL tutar (PGRST205 → outbox deneme
--    sayacı artmadan bekler; engine.ts tablesMissingInCloud). Migration
--    sonrası ilk açılışta biriken satırlar buluta gider.
--
-- YEDEK: restore_user_backup (0009) bu tabloyu bilmez (0029 ile aynı gerekçe).
-- PAYLAŞIM: create_workspace_invite aşağıda 0029'un gövdesiyle yeniden
-- tanımlanır; tek fark temizlenen tablo listesine 'activity_log' eklenmesi.
-- HESAP SİLME: user_id → auth.users ON DELETE CASCADE.
-- CHECK kısıtı yok (0011/0015/0025/0029 gerekçesi). Idempotent.
-- ============================================================================

-- ── 1. Tablo ────────────────────────────────────────────────────────────────
create table if not exists public.activity_log (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  "at" text not null,                  -- ISO zaman damgası (eylemin anı)
  "entity" text not null,              -- tablo adı: 'accounts' | 'transactions' | …
  "entityId" text not null,            -- etkilenen kaydın id'si (FK YOK: kayıt silinse de kayıt kalır)
  "label" text,                        -- kaydın okunur adı (gösterim için)
  "action" text not null,              -- 'create' | 'update' | 'delete' | 'restore'
  "source" text,                       -- 'form' | 'import' | 'batch' | 'undo' | 'app' | …
  "changes" jsonb,                     -- { alan: [eski, yeni] } — TAM değerler
  "batchId" text,                      -- aynı eylemde yazılan satırların ortak kimliği
  "rowUpdatedAt" text,                 -- yazmadan sonra kaydın updatedAt'i (çakışma denetimi)
  "partial" boolean,                   -- bir değer kırpıldı → geri alınamaz
  "undoOf" text,                       -- geri alma satırıysa geri alınan batchId
  "device" text,                       -- kısa cihaz etiketi
  "createdAt" text,
  "updatedAt" text,
  "workspaceId" text,
  deleted_at timestamptz
);

grant select, insert, update, delete on public.activity_log to authenticated;
grant all on public.activity_log to service_role;

-- Okuma yolu: panel son 90 günü zamana göre okur; grup geri alması batchId'ye göre.
create index if not exists activity_log_user_at_idx
  on public.activity_log (user_id, "at");
create index if not exists activity_log_user_batch_idx
  on public.activity_log (user_id, "batchId");
create index if not exists activity_log_workspace_at_idx
  on public.activity_log ("workspaceId", "at");

-- ── 2. RLS: sahip-veya-alan-üyesi (0021) + MFA (0013) ───────────────────────
alter table public.activity_log enable row level security;
alter table public.activity_log force row level security;

do $$
declare
  pol text;
begin
  for pol in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'activity_log'
  loop
    execute format('drop policy if exists %I on public.activity_log;', pol);
  end loop;
end $$;

create policy activity_log_select on public.activity_log for select to authenticated
  using (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()));
create policy activity_log_insert on public.activity_log for insert to authenticated
  with check (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()));
create policy activity_log_update on public.activity_log for update to authenticated
  using (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()))
  with check (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()));
create policy activity_log_delete on public.activity_log for delete to authenticated
  using (user_id = (select auth.uid()) or "workspaceId" in (select public.my_workspace_ids()));
create policy activity_log_mfa_required on public.activity_log
  as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- ── 3. Tetikleyiciler (0021 sahip, 0016 eski yazma yeniyi ezemez) ────────────
drop trigger if exists set_workspace_owner on public.activity_log;
create trigger set_workspace_owner before insert or update on public.activity_log
  for each row execute function public.set_workspace_owner();

drop trigger if exists keep_newer_row on public.activity_log;
create trigger keep_newer_row before update on public.activity_log
  for each row execute function public.keep_newer_row();

-- ── 4. create_workspace_invite: yabancı satır temizliği bu tabloyu da kapsar ─
create or replace function public.create_workspace_invite(p_workspace text, p_role text)
returns text
language plpgsql security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  ws_default boolean;
  token text;
  t text;
begin
  if uid is null or not public.mfa_satisfied() then
    raise exception 'yetki yok' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('editor', 'viewer') then
    raise exception 'geçersiz rol' using errcode = '22023';
  end if;
  select "isDefault" into ws_default from public.workspaces
   where id = p_workspace and user_id = uid and deleted_at is null;
  if not found then
    raise exception 'alan bulunamadı' using errcode = '42501';
  end if;
  if coalesce(ws_default, false) then
    raise exception 'varsayılan alan paylaşılamaz' using errcode = '22023';
  end if;

  -- İlk paylaşım: sahip satırı + başka hesabın alana önceden yerleştirdiği
  -- satırların temizliği (0021 gerekçesi). Kapsam: paylaşılan HER tablo.
  if public.workspace_owner(p_workspace) is null then
    insert into public.workspace_members (workspace_id, user_id, role, email)
    values (p_workspace, uid, 'owner', auth.jwt() ->> 'email');
    for t in
      select distinct c.relname
        from pg_catalog.pg_trigger g
        join pg_catalog.pg_class c on c.oid = g.tgrelid
        join pg_catalog.pg_namespace s on s.oid = c.relnamespace
       where s.nspname = 'public' and g.tgname = 'set_workspace_owner' and not g.tgisinternal
      union
      select 'transaction_history'
      union
      select 'activity_log'
    loop
      execute format('delete from public.%I where "workspaceId" = $1 and user_id <> $2', t)
        using p_workspace, uid;
    end loop;
  end if;

  token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.workspace_invites (workspace_id, token_hash, created_by, role)
  values (p_workspace, encode(sha256(convert_to(token, 'UTF8')), 'hex'), uid, p_role);
  return token;
end;
$$;

-- Eski istemciler (tek argüman) editör daveti üretmeye devam eder (0028)
create or replace function public.create_workspace_invite(p_workspace text)
returns text
language sql security invoker
set search_path = ''
as $$
  select public.create_workspace_invite(p_workspace, 'editor')
$$;

revoke all on function public.create_workspace_invite(text, text) from public, anon;
revoke all on function public.create_workspace_invite(text) from public, anon;
grant execute on function public.create_workspace_invite(text, text) to authenticated;
grant execute on function public.create_workspace_invite(text) to authenticated;

-- ============================================================================
-- DOĞRULAMA (çalıştırdıktan sonra)
-- ============================================================================
-- 1. RLS açık ve zorlanmış (true, true):
--      select relrowsecurity, relforcerowsecurity from pg_class
--       where relnamespace = 'public'::regnamespace and relname = 'activity_log';
-- 2. Politikalar (select/insert/update/delete + RESTRICTIVE MFA + 0028 salt okuma):
--      select policyname, permissive, cmd from pg_policies
--       where schemaname = 'public' and tablename = 'activity_log' order by 1;
-- 3. İki tetikleyici:
--      select trigger_name from information_schema.triggers
--       where event_object_table = 'activity_log' group by 1;
-- ============================================================================
