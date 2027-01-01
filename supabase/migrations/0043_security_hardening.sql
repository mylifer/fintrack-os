-- ============================================================================
-- 0043 — Güvenlik denetiminin (26 Ara 2026) veritabanı önerileri: S1, S3, S7
--
-- S1 · KALICI silme yalnız alan sahibinin
--   Uygulama (web ve iPhone) kayıtları hep geri alınabilir siler (`deleted_at`).
--   0021 ise paylaşılan alandaki düzenleyen üyeye gerçek DELETE izni de
--   veriyordu: ele geçirilmiş ya da kötü niyetli bir üyelik kayıtları ve işlem
--   geçmişini geri dönüşsüz yok edebilirdi. Paylaşılan her tabloya dördüncü bir
--   RESTRICTIVE politika eklenir. Üyenin normal silmesi (UPDATE) değişmez.
--   0028'in kurucu fonksiyonuna eklendiği için yeni paylaşılan tablolarda ve
--   0021 / 0025 yeniden çalıştırıldığında da kendiliğinden gelir.
--   Sahibin kendisi için hiçbir şey değişmez.
--
-- S3 · Bulut yedeğinde sınır
--   Tek yedek en çok 25 MB, kullanıcı başına en çok 60 yedek. Uygulama tür
--   başına 14 + 10 + 5 yedek tutar. Mevcut bir yedek 12,5 MB'ı aşıyorsa
--   migration HİÇBİR ŞEY yapmadan durur: sınır gerçek kullanımı kesmesin.
--
-- S7 · Hata kayıtlarını okumak da iki adımlı giriş ister
--   Yazmak serbest kalır (giriş ekranındaki hatalar aal1'de yazılır).
--
-- Veriye dokunmaz. Idempotent. Ön koşul: 0005, 0013, 0027, 0028.
-- ============================================================================

begin;

-- ── S1 ──────────────────────────────────────────────────────────────────────
create or replace function public.ensure_workspace_viewer_policies()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  t text;
  n integer := 0;
  cond constant text :=
    'coalesce("workspaceId" not in (select public.my_readonly_workspace_ids()), true)';
begin
  for t in
    select distinct c.relname
      from pg_trigger g
      join pg_class c on c.oid = g.tgrelid
      join pg_namespace s on s.oid = c.relnamespace
     where s.nspname = 'public' and g.tgname = 'set_workspace_owner' and not g.tgisinternal
  loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                    and policyname = t || '_viewer_no_insert') then
      execute format('create policy %I on public.%I as restrictive for insert to authenticated '
                     'with check (%s);', t || '_viewer_no_insert', t, cond);
      n := n + 1;
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                    and policyname = t || '_viewer_no_update') then
      execute format('create policy %I on public.%I as restrictive for update to authenticated '
                     'using (%s) with check (%s);', t || '_viewer_no_update', t, cond, cond);
      n := n + 1;
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                    and policyname = t || '_viewer_no_delete') then
      execute format('create policy %I on public.%I as restrictive for delete to authenticated '
                     'using (%s);', t || '_viewer_no_delete', t, cond);
      n := n + 1;
    end if;
    -- 0043: kalıcı silme yalnız satırın ya da alanın sahibinde. İkinci koşul,
    -- paylaşım başlarken alana önceden yerleştirilmiş yabancı satırların
    -- temizliği için gerekir (create_workspace_invite sahibin yetkisiyle siler).
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                    and policyname = t || '_member_no_delete') then
      execute format('create policy %I on public.%I as restrictive for delete to authenticated '
                     'using (user_id = (select auth.uid()) '
                     'or public.workspace_owner("workspaceId") = (select auth.uid()));',
                     t || '_member_no_delete', t);
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

revoke all on function public.ensure_workspace_viewer_policies() from public, anon, authenticated;

select public.ensure_workspace_viewer_policies();

-- ── S3 ──────────────────────────────────────────────────────────────────────
do $$ begin
  if exists (select 1 from public.user_backups where octet_length(payload::text) > 13107200) then
    raise exception '0043: 12,5 MB''tan büyük bir yedek var; 25 MB sınırı gerçek kullanıma yakın, önce sınırı gözden geçirin';
  end if;
end $$;

alter table public.user_backups drop constraint if exists user_backups_payload_size;
alter table public.user_backups add constraint user_backups_payload_size
  check (octet_length(payload::text) <= 26214400);

create or replace function public.limit_user_backups()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.user_backups where user_id = new.user_id) >= 60 then
    raise exception 'yedek sayısı sınırı aşıldı' using errcode = '54000';
  end if;
  return new;
end;
$$;

revoke all on function public.limit_user_backups() from public, anon, authenticated;

drop trigger if exists limit_user_backups on public.user_backups;
create trigger limit_user_backups before insert on public.user_backups
  for each row execute function public.limit_user_backups();

-- ── S7 ──────────────────────────────────────────────────────────────────────
drop policy if exists error_logs_mfa_select on public.error_logs;
create policy error_logs_mfa_select on public.error_logs
  as restrictive for select to authenticated
  using ((select public.mfa_satisfied()));

commit;
