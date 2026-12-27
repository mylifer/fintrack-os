-- ============================================================================
-- 0045 — Eski varsayılandan kalan tablo izinlerini kaldırır (denetim notu S9)
--
-- Supabase eskiden public şemasındaki her yeni tabloya anon ve authenticated
-- rollerine TÜM izinleri kendiliğinden veriyordu. Uygulama girişsiz (anon)
-- hiçbir tabloya erişmez; girişli rol de yalnız select/insert/update/delete
-- kullanır. Erişim kuralları (RLS) bugün bu izinleri zaten boşa çıkarıyor, ama
-- TRUNCATE gibi izinler RLS'e bakmaz ve bir kuralda hata olursa ikinci engel
-- kalmaz.
--
--   · anon: public şemasındaki tablolarda hiçbir izin kalmaz
--   · authenticated: truncate / references / trigger (ve maintain) gider;
--     okuma-yazma izinleri DEĞİŞMEZ
--   · Bundan sonra açılacak tablolara da kendiliğinden verilmez
--   · restore_user_backup girişsiz çağrılamaz
--
-- Veriye ve politikalara dokunmaz. Idempotent. Ön koşul: 0035.
-- ============================================================================

begin;
set local lock_timeout = '5s';

do $$
declare
  t record;
  -- MAINTAIN Postgres 17 ile geldi; CI 16 kullanıyor
  extra constant text := 'truncate, references, trigger'
    || case when current_setting('server_version_num')::int >= 170000 then ', maintain' else '' end;
begin
  for t in
    select c.oid::regclass as ad from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
  loop
    execute format('revoke all on %s from public, anon', t.ad);
    execute format('revoke %s on %s from authenticated', extra, t.ad);
  end loop;

  execute 'alter default privileges in schema public revoke all on tables from anon';
  execute format('alter default privileges in schema public revoke %s on tables from authenticated', extra);
end $$;

revoke all on function public.restore_user_backup(jsonb, uuid) from public, anon;
grant execute on function public.restore_user_backup(jsonb, uuid) to authenticated;

commit;

-- ============================================================================
-- DOĞRULAMA (ikisi de 0 satır)
--   select c.relname, a.privilege_type
--     from pg_class c, aclexplode(c.relacl) a
--    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
--      and a.grantee = 'anon'::regrole;
--   … aynısı a.grantee = 'authenticated'::regrole
--      and a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE');
-- ============================================================================
