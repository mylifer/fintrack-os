-- ============================================================================
-- 0032 — Hesap belge arşivi: account_documents + "statements" kovası
--
-- Yüklenen ekstre / hesap dökümü / dekont dosyalarının ASLI, bağlı olduğu
-- hesabın arşivinde saklanır. Amaç: ileride bankayla tutar uyuşmazlığı
-- çıktığında resmi belgeye geri dönebilmek.
--
-- • Dosya ÖZEL "statements" kovasına <user_id>/<belge_id>.<uzantı> yoluyla
--   yüklenir; açmak için kısa ömürlü imzalı bağlantı üretilir
--   (src/lib/account-documents.ts). Kalıcı, paylaşılabilir URL yok.
-- • Dosya DEĞİŞTİRİLEMEZ: kovada UPDATE politikası yok (yalnız ekle / oku /
--   sil). Yükleme anındaki SHA-256 özeti satırda durur; belge sonradan
--   indirilip özeti yeniden hesaplanarak bozulmadığı kanıtlanabilir.
-- • Aynı dosya (aynı özet) ikinci kez yüklenmez: (user_id, sha256) tekil.
-- • Satırda bankanın beyan ettiği rakamlar da durur ("summary": dönem borcu,
--   asgari ödeme, devir, dönem başı/sonu bakiyesi, satır toplamı…) —
--   uyuşmazlık incelemesi dosyayı yeniden okumadan bunlarla başlar.
-- • KİŞİSELDİR: paylaşılan çalışma alanında bile yalnız yükleyen görür
--   (politikalar yalnız user_id; statement_drafts 0024 ile aynı gerekçe).
-- • Silme: satıra deleted_at damgası + dosya kovadan silinir (istemci).
-- • HESAP SİLME: satırlar user_id → auth.users ON DELETE CASCADE; dosyaları
--   istemci siler (src/lib/account.ts → removeAllDocuments), çünkü
--   delete_my_account SQL'den Storage'ı silemez.
--
-- Uygulanmazsa: arşiv bölümü "sunucu tarafı hazır değil" der, ekstre
-- yükleme eskisi gibi çalışır (arşivleme hatası onayı bozmaz).
-- ⚠️ ÖN KOŞUL: 0013 (mfa_satisfied). Idempotent.
-- ============================================================================

-- ── 1. Tablo ────────────────────────────────────────────────────────────────
create table if not exists public.account_documents (
  id            text primary key check (length(id) <= 64),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  "workspaceId" text,
  "accountId"   text,                 -- FK yok: hesap silinse de belge kalır
  kind          text not null default 'other',  -- 'statement' | 'period' | 'account' | 'receipt' | 'other'
  "draftId"     text,                 -- Ekstre Yükle'deki ekstre (statement_drafts.id)
  path          text not null,        -- kovadaki yol
  name          text not null,        -- kullanıcının yüklediği dosya adı
  type          text,                 -- MIME
  size          bigint,
  sha256        text not null,
  bank          text,
  "statementDate" text,               -- ISO gün: kesim tarihi / dönem sonu
  "periodStart" text,
  "periodEnd"   text,
  note          text,
  summary       jsonb,                -- bankanın beyan ettiği rakamlar (bkz. üst not)
  "uploadedAt"  text not null,
  "updatedAt"   text not null,
  deleted_at    timestamptz,
  constraint account_documents_summary_size check (summary is null or pg_column_size(summary) <= 65536)
);

create index if not exists account_documents_user_account_idx
  on public.account_documents (user_id, "accountId", "statementDate");
create index if not exists account_documents_user_draft_idx
  on public.account_documents (user_id, "draftId");
-- Aynı dosya iki kez arşivlenmez (silinmişler hariç: silip yeniden yüklemek serbest)
create unique index if not exists account_documents_user_sha_uidx
  on public.account_documents (user_id, sha256) where deleted_at is null;

-- ── 2. RLS: yalnız sahip + MFA (0013) ───────────────────────────────────────
alter table public.account_documents enable row level security;
alter table public.account_documents force row level security;

drop policy if exists account_documents_select_own on public.account_documents;
create policy account_documents_select_own on public.account_documents
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists account_documents_insert_own on public.account_documents;
create policy account_documents_insert_own on public.account_documents
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists account_documents_update_own on public.account_documents;
create policy account_documents_update_own on public.account_documents
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists account_documents_delete_own on public.account_documents;
create policy account_documents_delete_own on public.account_documents
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists account_documents_mfa_required on public.account_documents;
create policy account_documents_mfa_required on public.account_documents
  as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- Data API erişimi açıkça verilir (bkz. 0020, 0024). Girişsiz (anon) erişim yok.
grant select, insert, update, delete on table public.account_documents to authenticated;
grant all on table public.account_documents to service_role;

-- ── 3. Kova: özel, 20 MB ────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('statements', 'statements', false, 20971520,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
              'text/csv', 'text/plain', 'application/vnd.ms-excel',
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update
  set public             = false,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists statements_select_own on storage.objects;
create policy statements_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'statements' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists statements_insert_own on storage.objects;
create policy statements_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'statements' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- UPDATE politikası BİLİNÇLİ olarak yok: arşivlenen belge üzerine yazılamaz.

drop policy if exists statements_delete_own on storage.objects;
create policy statements_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'statements' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists statements_mfa_required on storage.objects;
create policy statements_mfa_required on storage.objects
  as restrictive for all to authenticated
  using      (bucket_id <> 'statements' or (select public.mfa_satisfied()))
  with check (bucket_id <> 'statements' or (select public.mfa_satisfied()));

-- ============================================================================
-- DOĞRULAMA
--   select id, public, file_size_limit from storage.buckets where id = 'statements';
--   select policyname, permissive, cmd from pg_policies
--    where schemaname = 'storage' and tablename = 'objects' and policyname like 'statements%';
--   → 4 satır (3 PERMISSIVE + 1 RESTRICTIVE)
--   select policyname from pg_policies where tablename = 'account_documents';
--   → 5 satır
-- ============================================================================
