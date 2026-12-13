'use client'

import Link from 'next/link'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { formatCurrency, formatSigned, formatPercentNumber } from '@/lib/utils/currency'
import { shortDate } from '../shared'
import { ColTh, Highlight, netTone, PendingBadge, RowActions } from '@/components/ui/BoardBits'
import { useColumnSort } from '@/lib/hooks/useColumnSort'
import type { PersonViewProps } from './bits'

/**
 * Görünüm — Tablo
 * En yoğun alternatif: gerçek bir tablo, yapışkan başlık, tek satır = 40px.
 * Kolonlar sabit hizada (tabular-nums + sağa yaslı sayılar), başlıklar
 * tıklanınca sıralama değişir. Çok kişiyi yukarıdan aşağı KIYASLAMAK için.
 *
 * Para kolonları varyanta göre değişir; alıcıda tek yön (gider) vardır, aile
 * üyesinde iki yön de anlamlıdır:
 *   alıcı  → Toplam Gider · Ortalama · Pay
 *   üye    → Gelir · Gider · Net
 */
export function TableView({ rows, config, query, sort, onEdit, onArchive }: PersonViewProps) {
  const isMember = config.role === 'family_member'

  /* Başlıktan sıralama. Kolon seçilmedikçe satırlar kabuktan geldiği sırada
     kalır (araç çubuğundaki "Sırala:" seçicisi); kabuktan sıralama değişince
     kolon seçimi düşer. Satır aksiyonları kolonu sıralanmaz — sırası yok. */
  const { sorted, sort: colSort } = useColumnSort(rows, {
    name:   { value: r => r.person.name, text: true },
    count:  { value: r => r.flowCount },
    income: { value: r => r.income },
    spend:  { value: r => r.expense },
    net:    { value: r => (r.income > 0 || r.expense > 0 ? r.net : null) },
    avg:    { value: r => (r.expenseCount > 0 ? r.expense / r.expenseCount : null) },
    share:  { value: r => (r.share > 0 ? r.share : null) },
    // ISO tarih: metin karşılaştırması zaman sırasıyla aynı. İşlemi olmayan
    // kişi (null) yönden bağımsız sona iner.
    recent: { value: r => r.lastDate },
  }, { resetKey: sort, tiebreak: (a, b) => a.person.name.localeCompare(b.person.name, 'tr-TR') })

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      {/* Aile üyesi tablosu 7 kolona çıkıyor: dar ekranda kırpmak yerine kaydır. */}
      <div className="overflow-x-auto">
      <table className="w-full min-w-[640px]">
        <thead className="sticky top-0 z-10 bg-card">
          <tr className="group/head border-b border-border text-xs font-semibold text-muted-foreground">
            <ColTh id="name"  sort={colSort} className="text-left pl-4">{config.labels.nameColumn}</ColTh>
            <ColTh id="count" sort={colSort} align="right" className="text-right w-20">İşlem</ColTh>
            {isMember ? (
              <>
                <ColTh id="income" sort={colSort} align="right" className="text-right w-32">Gelir</ColTh>
                <ColTh id="spend"  sort={colSort} align="right" className="text-right w-32">Gider</ColTh>
                <ColTh id="net"    sort={colSort} align="right" className="text-right w-32">Net</ColTh>
              </>
            ) : (
              <>
                <ColTh id="spend" sort={colSort} align="right" className="text-right w-36">Toplam Gider</ColTh>
                <ColTh id="avg"   sort={colSort} align="right" className="text-right w-28">Ortalama</ColTh>
                <ColTh id="share" sort={colSort} align="right" className="text-right w-16">Pay</ColTh>
              </>
            )}
            <ColTh id="recent" sort={colSort} align="right" className="text-right w-24">Son İşlem</ColTh>
            <th className="w-20 py-2" />
          </tr>
        </thead>
        <tbody>
          {sorted.map(row => {
            const { person, flowCount, pendingCount, expenseCount, income, expense, net, share, lastDate } = row
            // Ortalama yalnız gider satırları üzerinden — gelir/transfer paydaya girmez
            const avg = expenseCount > 0 ? expense / expenseCount : 0
            return (
              <tr
                key={person.id}
                className="group border-b border-border/50 last:border-0 hover:bg-secondary/40 transition-colors"
              >
                <td className="pl-4 py-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PersonAvatar person={person} size="sm" />
                    <Link
                      href={`${config.basePath}/${person.id}`}
                      className="text-sm font-medium text-foreground truncate hover:text-primary transition-colors"
                    >
                      <Highlight text={person.name} query={query} />
                    </Link>
                    <PendingBadge count={pendingCount} />
                  </div>
                </td>
                <td className="text-right py-2 text-sm tabular-nums text-muted-foreground">
                  {flowCount || '—'}
                </td>

                {isMember ? (
                  <>
                    <td className="text-right py-2 text-sm tabular-nums text-green-600">
                      {income > 0 ? formatCurrency(income) : '—'}
                    </td>
                    <td className="text-right py-2 text-sm tabular-nums text-destructive">
                      {expense > 0 ? formatCurrency(expense) : '—'}
                    </td>
                    <td className={`text-right py-2 text-sm font-medium tabular-nums ${netTone(net)}`}>
                      {income > 0 || expense > 0 ? formatSigned(net) : '—'}
                    </td>
                  </>
                ) : (
                  <>
                    <td className="text-right py-2 text-sm font-medium tabular-nums text-foreground">
                      {expense > 0 ? formatCurrency(expense) : '—'}
                    </td>
                    <td className="text-right py-2 text-sm tabular-nums text-muted-foreground">
                      {avg > 0 ? formatCurrency(avg) : '—'}
                    </td>
                    <td className="text-right py-2 text-xs tabular-nums text-muted-foreground">
                      {share > 0 ? `%${formatPercentNumber(share * 100, share < 0.1 ? 1 : 0)}` : '—'}
                    </td>
                  </>
                )}

                <td className="text-right py-2 text-xs tabular-nums text-muted-foreground whitespace-nowrap">
                  {shortDate(lastDate)}
                </td>
                <td className="py-2 pr-2">
                  <RowActions
                    name={person.name}
                    onEdit={() => onEdit(person)}
                    onArchive={() => onArchive(person)}
                    className="justify-end opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      </div>
    </div>
  )
}

