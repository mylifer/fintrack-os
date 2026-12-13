'use client'

import { useState } from 'react'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { assetMeta, fmtQty } from './shared'
import { ColTh } from '@/components/ui/BoardBits'
import { useColumnSort } from '@/lib/hooks/useColumnSort'
import { AssetLogo } from './AssetLogo'
import type { Account, InvestmentTransaction, TefasFundPrice } from '@/types'

/* ── İşlem geçmişi ───────────────────────────────────────────────────────────
 * Eski serbest akışlı satır yerine KOLONLU tablo: tarih, varlık, tür, miktar,
 * birim fiyat, tutar ve bağlı hesap her satırda aynı x konumunda. Dikey
 * karşılaştırma (aynı varlığın alım fiyatları) ancak böyle yapılabiliyor.
 * ------------------------------------------------------------------------- */

export function TransactionTable({
  transactions, fundPrices, accounts, onEdit, onDelete, showAsset = true,
}: {
  transactions: InvestmentTransaction[]
  fundPrices:   Record<string, TefasFundPrice>
  accounts:     Account[]
  onEdit:       (tx: InvestmentTransaction) => void
  onDelete:     (id: string) => void
  showAsset?:   boolean
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null)

  /* Başlıktan sıralama. Varsayılan sıra kabuktan geldiği gibi (en yeni önce);
     "Not" ve satır aksiyonları sıralanmaz — biri serbest metin, öbürü düğme. */
  const accountName = (tx: InvestmentTransaction) => {
    const id = tx.type === 'buy' ? tx.sourceAccountId : tx.targetAccountId
    return id ? (accounts.find(a => a.id === id)?.name ?? null) : null
  }
  const { sorted, sort } = useColumnSort(transactions, {
    date:    { value: tx => tx.date },
    asset:   { value: tx => assetMeta(tx.asset, fundPrices).label, text: true },
    type:    { value: tx => (tx.type === 'buy' ? 'Alış' : 'Satış'), text: true },
    qty:     { value: tx => tx.quantity },
    price:   { value: tx => tx.pricePerUnit },
    total:   { value: tx => tx.quantity * tx.pricePerUnit },
    account: { value: accountName, text: true },
  }, { tiebreak: (a, b) => b.date.localeCompare(a.date) })

  if (!transactions.length) {
    return (
      <div className="px-5 py-10 text-center text-sm text-muted-foreground">Henüz işlem yok.</div>
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="group/head border-b border-border/60 text-xs text-muted-foreground">
            <ColTh id="date"  sort={sort} className="pl-4 pr-3 text-left whitespace-nowrap">Tarih</ColTh>
            {showAsset && <ColTh id="asset" sort={sort} className="px-3 text-left whitespace-nowrap">Varlık</ColTh>}
            <ColTh id="type"    sort={sort} className="px-3 text-left whitespace-nowrap">Tür</ColTh>
            <ColTh id="qty"     sort={sort} align="right" className="px-3 text-right whitespace-nowrap">Miktar</ColTh>
            <ColTh id="price"   sort={sort} align="right" className="px-3 text-right whitespace-nowrap">Birim Fiyat</ColTh>
            <ColTh id="total"   sort={sort} align="right" className="px-3 text-right whitespace-nowrap">Tutar</ColTh>
            <ColTh id="account" sort={sort} className="px-3 text-left whitespace-nowrap">Hesap</ColTh>
            {/* Not serbest metin: alfabetik sırası kullanıcıya bir şey söylemez. */}
            <th className="px-3 py-2 text-left  font-semibold whitespace-nowrap">Not</th>
            <th className="pl-3 pr-4 py-2 w-[74px]" />
          </tr>
        </thead>
        <tbody>
          {sorted.map(tx => {
            const meta  = assetMeta(tx.asset, fundPrices)
            const isBuy = tx.type === 'buy'
            const total = tx.quantity * tx.pricePerUnit
            const acc   = isBuy
              ? (tx.sourceAccountId ? accounts.find(a => a.id === tx.sourceAccountId) : null)
              : (tx.targetAccountId ? accounts.find(a => a.id === tx.targetAccountId) : null)
            const confirming = confirmId === tx.id

            return (
              <tr key={tx.id} className="group border-b border-border/40 h-10 hover:bg-accent transition-colors">
                <td className="pl-4 pr-3 tabular-nums text-muted-foreground whitespace-nowrap">{formatDate(tx.date)}</td>

                {showAsset && (
                  <td className="px-3 whitespace-nowrap">
                    <span className="inline-flex items-center gap-2">
                      <AssetLogo asset={tx.asset} name={meta.subLabel} size={20} />
                      <span className="font-medium text-foreground" title={meta.subLabel}>{meta.label}</span>
                    </span>
                  </td>
                )}

                <td className="px-3 whitespace-nowrap">
                  <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${
                    isBuy ? 'bg-green-600/10 text-green-600' : 'bg-destructive/10 text-destructive'
                  }`}>
                    {isBuy ? 'AL' : 'SAT'}
                  </span>
                </td>

                <td className="px-3 text-right tabular-nums text-foreground whitespace-nowrap">{fmtQty(tx.quantity, meta.unit)}</td>
                <td className="px-3 text-right tabular-nums text-muted-foreground whitespace-nowrap">{formatCurrency(tx.pricePerUnit)}</td>
                <td className={`px-3 text-right tabular-nums font-medium whitespace-nowrap ${isBuy ? 'text-destructive' : 'text-green-600'}`}>
                  {(isBuy ? '−' : '+') + formatCurrency(total)}
                </td>

                <td className="px-3 whitespace-nowrap max-w-[150px] truncate">
                  {acc ? (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="size-1.5 rounded-full flex-shrink-0" style={{ background: acc.color ?? 'var(--muted-foreground)' }} />
                      {acc.name}
                    </span>
                  ) : <span className="text-muted-foreground/60">—</span>}
                </td>

                <td className="px-3 text-muted-foreground max-w-[180px] truncate" title={tx.note}>
                  {tx.note || <span className="text-muted-foreground/60">—</span>}
                </td>

                <td className="pl-3 pr-4">
                  <div className="flex items-center justify-end gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    {confirming ? (
                      <>
                        <button
                          onClick={() => { onDelete(tx.id); setConfirmId(null) }}
                          className="px-2 h-6 rounded-lg bg-destructive text-white text-xs font-semibold"
                        >Sil</button>
                        <button
                          onClick={() => setConfirmId(null)}
                          aria-label="Vazgeç"
                          className="size-6 rounded-lg border border-border text-muted-foreground text-xs"
                        >✕</button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => onEdit(tx)}
                          title="Düzenle"
                          aria-label={`${meta.label} işlemini düzenle`}
                          className="size-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                        >
                          <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                          </svg>
                        </button>
                        <button
                          onClick={() => setConfirmId(tx.id)}
                          title="Sil"
                          aria-label={`${meta.label} işlemini sil`}
                          className="size-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-secondary transition-colors"
                        >
                          <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
                            <path d="M3 6h18" />
                            <path d="M8 6V4h8v2" />
                            <path d="M6 6v14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6" />
                          </svg>
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
