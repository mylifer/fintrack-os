-- ============================================================================
-- 0037 — Artımlı çekiş: sunucu damgalı "synced_at"
--
-- Uygulama her açılışta tabloların TAMAMINI buluttan indiriyordu. Artık yalnız
-- son çekişten beri değişen satırları ister: `synced_at > imleç`.
--
-- Neden istemcinin "updatedAt"i değil: o damgayı cihaz saati yazar; saati
-- geride kalan bir cihazın yazdığı satır imlecin gerisinde kalıp hiç
-- çekilmezdi. synced_at'i SUNUCU yazar (her insert ve gerçek update'te).
--
-- keep_newer_row (0016) eski bir yazmayı OLD döndürerek reddeder; bu tetik
-- ondan SONRA koşar (ad sırası: k < z) ve satır gerçekte değişmediyse damgayı
-- da değiştirmez — reddedilen yazma istemcilere "değişti" diye yansımaz.
--
-- Mevcut satırlara dokunulmaz: sütun varsayılanla eklenir (yeniden yazım yok).
-- İstemci sütun yoksa (bu migration uygulanmadıysa) eskisi gibi tam çeker.
-- Idempotent.
-- ============================================================================

create or replace function public.stamp_synced_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Değişmeyen satır (ör. keep_newer_row'un reddettiği eski yazma) damga almaz
    new.synced_at := old.synced_at;
    if new is not distinct from old then
      return new;
    end if;
  end if;
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'accounts', 'transactions', 'categories', 'budgets', 'debts',
    'investment_transactions', 'people', 'recurring_transactions', 'workspaces',
    'payment_plans', 'payment_occurrences', 'savings_goals', 'transaction_rules'
  ] loop
    execute format(
      'alter table public.%I add column if not exists synced_at timestamptz not null default now();', t);
    execute format(
      'create index if not exists %I on public.%I (user_id, synced_at);', t || '_user_synced_at_idx', t);
    execute format('drop trigger if exists zz_stamp_synced_at on public.%I;', t);
    execute format(
      'create trigger zz_stamp_synced_at before insert or update on public.%I '
      'for each row execute function public.stamp_synced_at();', t);
  end loop;
end $$;

-- ============================================================================
-- DOĞRULAMA (çalıştırdıktan sonra)
-- ============================================================================
--   select event_object_table from information_schema.triggers
--    where trigger_name = 'zz_stamp_synced_at' group by 1 order by 1;   -- 13 tablo
--   select count(*) from information_schema.columns
--    where table_schema = 'public' and column_name = 'synced_at';         -- 13
