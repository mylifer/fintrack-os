import type { Transaction } from '@/types'
import type { StatementDraft } from '@/store/statement-drafts.store'
import { toMajor, toMinor } from '@/lib/utils/money'
import { txIdFromSeed } from './classify'
import { accountLineSeeds } from './classify-account'

/* ── Vadesiz dökümde gider yazılmış iadeler (onarım taraması) ────────────────
   Eski sürümde vadesiz döküm yüklenirken, daha önce iade (eksi gider) olarak
   girilmiş bir karşı taraftan gelen para "artı gider" yazılıyordu (denetim,
   10 Ara 2026; classify-account.ts draft()). Bakiye artacağına azalıyordu.
   Kod düzeldi; geçmişte yazılmış kayıtlar burada bulunur.

   Kesin tespit: kayıt, onaylanmış bir vadesiz döküm taslağının girdiği
   kayıtlardandır (createdTxIds) ve kimliği dökümdeki bir GİRİŞ satırının
   tohumundan türer (accountLineSeeds + txIdFromSeed). Giriş satırından
   sınıflandırıcının artı gider yazdığı tek yol bu hataydı (gelir, eksi gider ya
   da transfer yazılır). Onarım tutarı eksiye çevirir (iade), başka alana dokunmaz.

   Kendiliğinden düzeltilmeyip "elle kontrol et" diye listelenenler: borca bağlı,
   kategorilere bölünmüş, alanlar arası transfer kaydı ve tutarı sonradan
   dökümdekinden farklı yapılmış kayıt (AGENTS.md). */

export type DraftForRepair = Pick<StatementDraft, 'id' | 'fileName' | 'statement' | 'accountId' | 'committedAt' | 'createdTxIds'>

export interface AccountRefundFix {
  tx: Transaction
  draftId: string
  fileName: string
  /** Dökümdeki giriş satırının metni */
  line: string
  /** Yeni tutar: eksi (iade) */
  to: number
}

export interface AccountRefundManual {
  tx: Transaction
  fileName: string
  reason: string
}

export interface AccountRefundScan {
  fixes: AccountRefundFix[]
  manual: AccountRefundManual[]
  /** Taranan onaylı vadesiz döküm sayısı */
  scanned: number
}

const fmt = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function findAccountRefundSignFixes(drafts: readonly DraftForRepair[], transactions: readonly Transaction[]): AccountRefundScan {
  const byId = new Map(transactions.filter(t => !t.deleted_at).map(t => [t.id, t]))
  const fixes: AccountRefundFix[] = []
  const manual: AccountRefundManual[] = []
  const seen = new Set<string>()
  let scanned = 0
  for (const d of drafts) {
    if (!d.committedAt || !d.statement?.account || !d.createdTxIds?.length) continue
    scanned++
    const own = new Set(d.createdTxIds)
    const seeds = accountLineSeeds(d.statement.lines, d.accountId)
    for (const l of d.statement.lines) {
      // Yalnız giriş satırları (dökümde − giriş, + çıkış)
      if (l.amount === null || toMinor(l.amount) >= 0 || !l.date) continue
      const id = txIdFromSeed(seeds.get(l.index)!)
      if (!own.has(id) || seen.has(id)) continue
      const t = byId.get(id)
      if (!t || t.type !== 'expense' || toMinor(t.amount) <= 0 || t.accountId !== d.accountId) continue
      seen.add(id)
      const lineSize = -toMinor(l.amount)
      const reason = t.debtId ? 'borca bağlı'
        : t.categorySplits?.length ? 'kategorilere bölünmüş'
        : t.workspaceTransferId ? 'alanlar arası transfer'
        : toMinor(t.amount) !== lineSize ? `tutarı sonradan değişmiş (dökümde ${fmt(toMajor(lineSize))} ₺)`
        : null
      if (reason) { manual.push({ tx: t, fileName: d.fileName, reason }); continue }
      fixes.push({ tx: t, draftId: d.id, fileName: d.fileName, line: l.description, to: toMajor(-toMinor(t.amount)) })
    }
  }
  fixes.sort((a, b) => b.tx.date.localeCompare(a.tx.date))
  return { fixes, manual, scanned }
}
