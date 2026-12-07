-- ============================================================================
-- 0033 — recurring_transactions."amountChanges" (tutar takvimi)
--
-- Tekrarlayan işlemde "şu aydan itibaren şu tutar" adımları (kullanıcı, Ara
-- 2026: "x aydan itibaren işlem ücreti değişecek"). jsonb dizi:
--   [{ "from": "2027-03", "amount": 32500, "note": "kira artışı" }, …]
-- "amount" sütunu başlangıç tutarı olarak kalır; bir dönemin tutarı
-- src/lib/utils/recurring-amount.ts → amountAt ile bulunur. Daha önce üretilmiş
-- işlemlere DOKUNULMAZ. Değişiklik girilmemiş şablonda sütun NULL kalır.
--
-- ⚠️ İstemci deploy edilmeden ÖNCE uygulanmalı: sütun yokken tutar takvimi
-- girilmiş şablon 4xx alıp outbox'ta dead-letter'a düşer (0014 ile aynı uyarı).
-- restore_user_backup sütun listesini 0009'dan beri şemadan türetir; yedek
-- tarafında ek değişiklik gerekmez. Idempotent.
-- ============================================================================

alter table public.recurring_transactions
  add column if not exists "amountChanges" jsonb;
