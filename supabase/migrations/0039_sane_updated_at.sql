-- 0039: "updatedAt" damgası sunucuda akla uygun tutulur (güvenlik taraması
-- 8 Ara 2026, iş mantığı bulgusu — orta).
--
-- Sorun: keep_newer_row (0016) gelen satırın "updatedAt"ı mevcut satırınkinden
-- eskiyse güncellemeyi sessizce yok sayar. "updatedAt" istemcinin yazdığı
-- serbest metin olduğundan paylaşılan alandaki bir DÜZENLEYİCİ satıra
-- 'zzzz' ya da çok ileri bir tarih yazıp onu kalıcı olarak dondurabiliyordu:
-- sahibin düzenlemeleri, silmeleri ve yedekten geri yüklemesi sessizce
-- yok sayılıyordu (düzenleyici çıkarılsa bile).
--
-- Düzeltme:
--   1. aa_sanitize_updated_at — BEFORE INSERT OR UPDATE, keep_newer_row'dan
--      ÖNCE çalışır (tetikler ad sırasıyla). Biçimi bozuk (metin sütunlarda
--      ISO-8601 UTC "…T…Z" değil), sonsuz ya da sunucu saatinden 10 dakikadan
--      ileri damga sunucu saatiyle değiştirilir. Saati hafif ileri cihazlar
--      için 10 dakikalık pay bırakıldı; boş (null) damgaya dokunulmaz.
--   2. keep_newer_row, MEVCUT satırın damgası akla aykırıysa (bu kural
--      gelmeden önce yazılmış zehirli satır) karşılaştırmayı atlar ve
--      güncellemeyi kabul eder.
-- Üretimde 8 Ara 2026'da tarandı: biçimi bozuk ya da ileri tarihli damga
-- yoktu, veri onarımı gerekmedi.
--
-- Yeni bir eşitleme tablosuna keep_newer_row eklenirse aa_sanitize_updated_at
-- da eklenmeli (aşağıdaki döngü yeniden çalıştırılabilir).

create or replace function public._stamp_ok(v text, strict_iso boolean)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  ts timestamptz;
begin
  if v is null then
    return true;
  end if;
  if strict_iso and v !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$' then
    return false;
  end if;
  begin
    ts := v::timestamptz;
  exception when others then
    return false;
  end;
  return isfinite(ts) and ts <= now() + interval '10 minutes';
end;
$$;

revoke all on function public._stamp_ok(text, boolean) from public, anon;
grant execute on function public._stamp_ok(text, boolean) to authenticated, service_role;

create or replace function public.sanitize_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new."updatedAt" is not null
     and not public._stamp_ok(new."updatedAt"::text, pg_typeof(new."updatedAt") = 'text'::regtype) then
    new."updatedAt" := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  end if;
  return new;
end;
$$;

create or replace function public.keep_newer_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  same_tx boolean;
begin
  -- Yedekten geri yükleme: satır BU işlemde (restore_user_backup adım 1)
  -- tombstone'landıysa yedekteki sürüm eski damgalı olsa da yazılır. "Bu
  -- işlemde" = satırın görünen sürümünü yazan işlem (xmin) şu anki işlem.
  -- Zaman eşitliği (deleted_at = now()) yetmez: saat çözünürlüğü kaba olan
  -- ortamlarda art arda iki ayrı işlem aynı now()'u alabiliyor (PGlite'ta
  -- ölçüldü). Ayrı bir PostgREST isteği bu koşulu üretemez.
  if old.deleted_at is not null then
    execute format('select xmin = pg_current_xact_id()::xid from %I.%I where id = $1',
                   tg_table_schema, tg_table_name)
      into same_tx using old.id;
    if same_tx then
      return new;
    end if;
  end if;

  -- ISO-8601 UTC metinleri ("2026-09-26T10:00:00.000Z") sözlük sırasıyla
  -- zaman sırasındadır. Mevcut damga akla aykırıysa (0039 öncesi zehirli
  -- satır: 'zzzz', 'infinity', çok ileri tarih) korunacak "daha yeni" sürüm
  -- yoktur — güncelleme kabul edilir.
  if new."updatedAt" is not null
     and old."updatedAt" is not null
     and new."updatedAt" < old."updatedAt"
     and public._stamp_ok(old."updatedAt"::text, pg_typeof(old."updatedAt") = 'text'::regtype) then
    return old;   -- gelen sürüm eski: mevcut (daha yeni) satır korunur
  end if;

  return new;
end;
$$;

-- keep_newer_row olan her tabloya, ondan önce çalışan temizleyici
do $$
declare
  t text;
begin
  for t in
    select distinct c.relname
      from pg_trigger tr
      join pg_class c on c.oid = tr.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and tr.tgname = 'keep_newer_row' and not tr.tgisinternal
  loop
    execute format('drop trigger if exists aa_sanitize_updated_at on public.%I;', t);
    execute format(
      'create trigger aa_sanitize_updated_at before insert or update on public.%I '
      'for each row execute function public.sanitize_updated_at();', t);
  end loop;
end;
$$;
