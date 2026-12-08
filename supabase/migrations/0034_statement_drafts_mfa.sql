-- 0034: ekstre taslakları da iki adımlı girişe bağlı.
-- 0024 yalnız "kendi satırın" politikalarını koymuştu; öteki veri tablolarındaki
-- kısıtlayıcı MFA politikası unutulmuştu. TOTP açık bir hesapta yalnız şifreyle
-- (aal1) alınan oturum, okunmuş ekstreleri doğrudan REST'ten çekebiliyordu.
-- error_logs bilerek dışarıda: giriş ekranındaki (aal1) hatalar da yazılabilmeli,
-- tablo yalnız kendi hata kayıtlarını içerir.
begin;
alter table public.statement_drafts force row level security;
drop policy if exists statement_drafts_mfa_required on public.statement_drafts;
create policy statement_drafts_mfa_required on public.statement_drafts
  as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
commit;
