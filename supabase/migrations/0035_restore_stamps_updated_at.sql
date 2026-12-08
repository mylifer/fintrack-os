-- 0035: geri yükleme öteki cihazlara da geçer.
-- restore_user_backup (0009) adım 1'de satırları tombstone'larken "updatedAt"
-- damgasını yenilemiyordu; yedekteki satırlar da yedeğin ESKİ damgasıyla
-- yazılıyordu. Geri yüklemeden önce o kaydı düzenlemiş öteki cihaz kendi
-- sürümünü "daha yeni" sayıp buluttakini yok sayıyor, sonraki düzenlemesinde
-- eski değeri buluta geri yazıyordu (iki cihaz farklı bakiye). Artık
-- tombstone'lar geri yükleme anıyla damgalanır; istemci de yedekteki satırları
-- geri yükleme anıyla damgalayıp gönderir (src/lib/backup-sync.ts).
-- Gövde 0009 ile aynıdır; yalnız adım 1 tombstone'ları _restore_tombstone ile
-- "updatedAt" damgasıyla yazar (sütun türüne göre: metin ISO ya da timestamptz).
begin;
-- Yardımcı: tek tabloyu tombstone'lar; "updatedAt" türüne göre damgalanır.
create or replace function public._restore_tombstone(tbl text, uid uuid, ts timestamptz, ts_iso text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  ut text;
begin
  -- Yalnız kendi satırların ve yalnız geri yüklemenin tabloları (RLS de korur)
  if uid is null or uid <> auth.uid() then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if tbl not in ('workspaces', 'categories', 'accounts', 'people', 'debts', 'recurring_transactions',
                 'budgets', 'transactions', 'investment_transactions') then
    raise exception 'geçersiz tablo: %', tbl using errcode = '22023';
  end if;
  select data_type into ut from information_schema.columns
   where table_schema = 'public' and table_name = tbl and column_name = 'updatedAt';
  if ut is null then
    execute format('update public.%I set deleted_at = $1 where user_id = $2', tbl) using ts, uid;
  elsif ut = 'text' then
    execute format('update public.%I set deleted_at = $1, "updatedAt" = $2 where user_id = $3', tbl) using ts, ts_iso, uid;
  else
    execute format('update public.%I set deleted_at = $1, "updatedAt" = $1 where user_id = $2', tbl) using ts, uid;
  end if;
end;
$$;
revoke all on function public._restore_tombstone(text, uuid, timestamptz, text) from public, anon;
grant execute on function public._restore_tombstone(text, uuid, timestamptz, text) to authenticated;

create or replace function public.restore_user_backup(payload jsonb, target_user_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ts  timestamptz := now();
  -- İstemcinin "updatedAt" biçimi (ISO, UTC, milisaniye). Tombstone'lar bu
  -- damgayı alır: öteki cihaz yerelde daha yeni sandığı satırı diriltmesin.
  ts_iso text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  -- {tablo adı, yedek dosyasındaki anahtar}. Sıra ÖNEMLİ: ebeveyn → çocuk.
  -- workspaces en başta — diğer 8 tablonun bölümleme eksenidir.
  spec text[][] := array[
    ['workspaces',              'workspaces'],
    ['categories',              'categories'],
    ['accounts',                'accounts'],
    ['people',                  'people'],
    ['debts',                   'debts'],
    ['recurring_transactions',  'recurringTransactions'],
    ['budgets',                 'budgets'],
    ['transactions',            'transactions'],
    ['investment_transactions', 'investmentTransactions']
  ];

  tbl      text;
  key      text;
  col_list text;   -- "a", "b", "c"
  sel_list text;   -- r."a", r."b", r."c"
  upd_list text;   -- "a" = excluded."a", ...
  i        int;

  -- Yedek dosyası GERÇEKTEN çalışma alanı taşıyor mu? (bkz. aşağıdaki uzun not)
  -- CASE kullanılıyor: SQL'de AND kısa devre yapmayı GARANTİ etmez, oysa CASE
  -- dalları sırayla değerlendirilir — anahtar yokken jsonb_array_length'in
  -- patlamasını bu engeller. Eksik anahtarda `payload -> 'workspaces'` NULL,
  -- jsonb_typeof(NULL) NULL, `NULL = 'array'` NULL → ELSE dalı → false.
  has_workspaces boolean := case
    when jsonb_typeof(payload -> 'workspaces') = 'array'
    then jsonb_array_length(payload -> 'workspaces') > 0
    else false
  end;
begin
  -- Bir kullanıcı yalnızca KENDİ hesabına geri yükleyebilir.
  if uid is null or target_user_id is null or target_user_id <> uid then
    raise exception 'unauthorized: target_user_id must match the authenticated user';
  end if;

  -- ── 1. Mevcut tüm satırları tombstone'la (hard delete YOK) ────────────────
  -- Çocuk → ebeveyn sırası (FK zincirleri devrede olmasa da tutarlı kalsın).
  -- "updatedAt" sütununun türü tablodan tabloya değişebiliyor (üretimde
  -- transactions'ta timestamptz, öteki tablolarda ISO metin) — türüne göre yaz.
  foreach tbl in array array['investment_transactions', 'transactions', 'budgets', 'recurring_transactions', 'debts', 'people', 'accounts', 'categories']::text[] loop
    perform public._restore_tombstone(tbl, target_user_id, ts, ts_iso);
  end loop;

  -- `workspaces` KOŞULLU tombstone'lanır — yedek dosyasında çalışma alanı yoksa
  -- tabloya HİÇ dokunulmaz.
  --
  -- NEDEN: adım 2 yalnızca yedekte BULUNAN satırları diriltir. Koşulsuz
  -- tombstone'da, yedekte `workspaces` anahtarı yoksa
  -- jsonb_populate_recordset(null::workspaces, NULL) sıfır satır döner ve
  -- kullanıcının TÜM çalışma alanları tombstone olarak kalır. Diğer 8 tablonun
  -- geri yüklenen satırları ise hâlâ eski (artık ölü) workspaceId'yi taşır:
  -- istemci açılışta hiç canlı alan bulamayıp YENİ bir varsayılan alan üretir
  -- (src/store/workspace.store.ts:46), rowInWorkspace her satırı eler
  -- (src/lib/workspace-context.ts:50) ve kullanıcı hesaplarını, işlemlerini,
  -- bütçelerini, borçlarını, yatırımlarını TAMAMEN kaybolmuş görür.
  -- RPC hata vermez, rollback tetiklenmez; sorun bir sonraki sayfa yüklemesinde
  -- ortaya çıkar. (Güvenlik denetimi 2026-08-29, bulgu F1.)
  --
  -- Bugünkü istemci (src/lib/backup-sync.ts → BackupData) `workspaces`
  -- anahtarını HENÜZ ÜRETMİYOR, yani bu koşul olmadan HER geri yükleme bu yola
  -- düşerdi. İstemci ileride bu anahtarı üretmeye başlarsa koşul kendiliğinden
  -- açılır ve çalışma alanları da normal şekilde geri yüklenir; eski (anahtarsız)
  -- yedek dosyaları ise güvenli yoldan geçmeye devam eder.
  if has_workspaces then
    perform public._restore_tombstone('workspaces', target_user_id, ts, ts_iso);
  end if;

  -- ── 2. Yedekteki satırları upsert et (ebeveyn → çocuk), her birini dirilt ──
  for i in 1 .. array_length(spec, 1) loop
    tbl := spec[i][1];
    key := spec[i][2];

    -- Koşullu tombstone'un eşi: yedekte çalışma alanı yoksa bu tabloyu atla.
    -- (Atlanmasa da sıfır satır işlerdi; açık `continue` niyeti görünür kılar.)
    if tbl = 'workspaces' and not has_workspaces then
      continue;
    end if;

    -- Insert edilecek sütunlar: user_id ve deleted_at hariç HEPSİ
    -- (ikisi aşağıda açıkça yazılıyor).
    select
      string_agg(quote_ident(column_name), ', ' order by ordinal_position),
      string_agg('r.' || quote_ident(column_name), ', ' order by ordinal_position)
    into col_list, sel_list
    from information_schema.columns
    where table_schema = 'public'
      and table_name   = tbl
      and column_name not in ('user_id', 'deleted_at');

    -- Çakışmada güncellenecekler: id de hariç (çakışma anahtarı).
    select string_agg(
             format('%I = excluded.%I', column_name, column_name),
             ', ' order by ordinal_position)
    into upd_list
    from information_schema.columns
    where table_schema = 'public'
      and table_name   = tbl
      and column_name not in ('id', 'user_id', 'deleted_at');

    -- Tablo yoksa/sütunu yoksa sessizce atla (savunma amaçlı).
    if col_list is null then
      continue;
    end if;

    -- `deleted_at` yükten KORUNUR, null'a zorlanmaz.
    --
    -- Eskiden her satır `deleted_at = null` ile yazılıyordu ("yedekte varsa
    -- canlıdır" varsayımı). Ama yedek dosyaları tombstone'lu satırları da
    -- içeriyordu (Dexie silinmiş satırın mezar taşını tutar), dolayısıyla
    -- geri yükleme kullanıcının SİLDİĞİ kayıtları diriltiyor ve bakiyeleri
    -- şişiriyordu — 785 satırlık gerçek bir yedekte 57 tombstone ölçüldü
    -- (2026-08-29 güvenlik denetimi).
    --
    -- İstemci artık tombstone'ları dışa aktarmıyor (src/lib/auto-backup.ts →
    -- readSnapshot), ama ELDEKİ eski yedek dosyaları ve `user_backups`
    -- tablosundaki mevcut snapshot'lar hâlâ tombstone taşıyor; bu satır onları
    -- da güvenli hâle getirir. Yeni yedeklerde `r.deleted_at` zaten null olduğu
    -- için davranış birebir eskisiyle aynıdır.
    --
    -- Silmenin yayılması BOZULMAZ: adım 1 kullanıcının tüm satırlarını
    -- tombstone'lar; yükte olmayan satır tombstone kalır, yükteki canlı satır
    -- null ile canlanır, yükteki tombstone'lu satır ölü kalır. Üçü de doğru.
    execute format(
      'insert into public.%I (%s, user_id, deleted_at)
       select %s, $1, r.deleted_at
       from jsonb_populate_recordset(null::public.%I, $2 -> %L) as r
       on conflict (id) do update set %s, user_id = excluded.user_id, deleted_at = excluded.deleted_at',
      tbl, col_list, sel_list, tbl, key, coalesce(upd_list, 'id = excluded.id')
    ) using target_user_id, payload;
  end loop;
end;
$$;
grant execute on function public.restore_user_backup(jsonb, uuid) to authenticated;
commit;
