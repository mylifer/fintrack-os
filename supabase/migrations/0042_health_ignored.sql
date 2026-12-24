-- ============================================================================
-- 0042 — Veri sağlığında "Sorun değil" / "Taksit değil" kararları cihazlar arası
--
-- Karar önceden yalnız o tarayıcıda (localStorage) duruyordu: bilgisayarda
-- gizlenen bulgu telefonda yine çıkıyordu. Satır başına bir karar:
--   id        — `check:key` (scan.ts findingId) ya da `taksit-degil:key`
--   ignored   — true: gizli · false: "Yeniden göster" denmiş
--   updatedAt — kararın anı; yenisi kazanır (istemci birleştirir)
--
-- KİŞİSELDİR: paylaşılan alanda bile yalnız kararı veren görür. Kayıtlara
-- dokunmaz. Kod yayına çıkmadan ÖNCE uygulanmalı (uygulanmazsa kararlar eskisi
-- gibi yalnız cihazda kalır; hata vermez). Idempotent.
-- ============================================================================

create table if not exists public.health_ignored (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id          text not null check (length(id) between 1 and 400),
  ignored     boolean not null default true,
  "updatedAt" timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.health_ignored enable row level security;
alter table public.health_ignored force row level security;

drop policy if exists health_ignored_own on public.health_ignored;
create policy health_ignored_own on public.health_ignored
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- İki adımlı girişi açık hesapta yalnız şifreyle alınan oturum okuyamaz (bkz. 0034)
drop policy if exists health_ignored_mfa_required on public.health_ignored;
create policy health_ignored_mfa_required on public.health_ignored
  as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- Data API erişimi açıkça verilir (bkz. 0020). Girişsiz (anon) erişim yok.
revoke all on table public.health_ignored from anon;
grant select, insert, update, delete on table public.health_ignored to authenticated;
grant all on table public.health_ignored to service_role;
