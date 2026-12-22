'use client'

import { useMemo, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { SelectField } from '@/components/ui/Select'
import { simulatePurchase, type PurchaseSimInput } from '@/lib/utils/purchase-sim'
import { formatCurrency, parseCurrencyInput } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { addMoney } from '@/lib/utils/money'

const COUNTS = [1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 18, 24, 36]
const PAYABLE = ['credit_card', 'checking', 'cash', 'savings']

/** "Bunu alsam ne olur?" — hiçbir şey kaydetmeden bir alımın kart limitine,
 *  ay ay taksit yüküne ve tahmini bakiyeye etkisi (bkz. purchase-sim.ts). */
export function PurchaseSimModal({ onClose, ready, data }: {
  onClose: () => void
  ready: boolean
  data: Omit<PurchaseSimInput, 'amount' | 'installments' | 'account'>
}) {
  const payable = useMemo(
    () => data.accounts.filter(a => a.currency === 'TRY' && PAYABLE.includes(a.type))
      .sort((a, b) => PAYABLE.indexOf(a.type) - PAYABLE.indexOf(b.type) || a.name.localeCompare(b.name, 'tr')),
    [data.accounts],
  )
  const [amountStr, setAmountStr] = useState('')
  const [accountId, setAccountId] = useState('')
  const [count, setCount] = useState(1)
  const account = payable.find(a => a.id === accountId) ?? payable[0]
  const isCard = account?.type === 'credit_card'
  const installments = isCard ? count : 1
  const amount = parseCurrencyInput(amountStr)

  const sim = useMemo(
    () => (ready && account && amount > 0 ? simulatePurchase({ ...data, account, amount, installments }) : null),
    [ready, account, amount, installments, data],
  )

  return (
    <Modal open onClose={onClose} title="Bunu alsam ne olur?">
      <div className="flex flex-col gap-5">
        <p className="text-sm text-muted-foreground -mt-1">Yalnız deneme: hiçbir kayıt girilmez.</p>
        {!account ? (
          <p className="text-sm">Önce ₺ cinsinden bir kart ya da hesap ekle.</p>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <CurrencyInput label="Tutar" id="sim-amount" value={amountStr} onChange={setAmountStr} autoFocus />
              <SelectField
                label="Nereden ödeyeceksin?"
                value={account.id}
                onChange={e => setAccountId(e.target.value)}
                options={payable.map(a => ({ value: a.id, label: a.name }))}
              />
              {isCard && (
                <SelectField
                  label="Taksit"
                  value={String(count)}
                  onChange={e => setCount(Number(e.target.value))}
                  options={COUNTS.map(c => ({ value: String(c), label: c === 1 ? 'Tek çekim' : `${c} taksit` }))}
                />
              )}
            </div>

            {!sim ? (
              <p className="text-sm text-muted-foreground">{ready ? 'Tutarı yaz, etkisi burada görünsün.' : 'Kayıtların yükleniyor…'}</p>
            ) : (
              <div className="flex flex-col gap-4" data-testid="sim-result">
                <dl className="divide-y divide-border/50 rounded-xl border border-border">
                  {installments > 1 && (
                    <Fact label="Aylık taksit" value={formatCurrency(sim.amounts.at(-1)!)} note={`${formatDate(`${sim.lastDate.slice(0, 7)}-01`, 'MMMM yyyy')} ayında biter`} />
                  )}
                  {sim.limit && (
                    <Fact
                      label="Kalan kart limiti"
                      from={formatCurrency(sim.limit.before)}
                      value={formatCurrency(sim.limit.after)}
                      bad={sim.limit.after < 0}
                      note={sim.limit.after < 0 ? `Limit ${formatCurrency(Math.abs(sim.limit.after))} yetmiyor` : undefined}
                    />
                  )}
                  {sim.balance && (
                    <Fact
                      label="Hesap bakiyesi"
                      from={formatCurrency(sim.balance.before)}
                      value={formatCurrency(sim.balance.after)}
                      bad={sim.balance.after < 0}
                      note={sim.balance.after < 0 ? 'Bakiye yetmiyor' : undefined}
                    />
                  )}
                  <Fact
                    label={`${sim.horizonMonths} ay sonra tahmini toplam varlık`}
                    from={formatCurrency(sim.end.before)}
                    value={formatCurrency(sim.end.after)}
                    bad={sim.end.after < 0}
                  />
                </dl>

                {sim.shortfall.after && (
                  <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                    {sim.shortfall.before === sim.shortfall.after
                      ? <>Bu alım olmasa da {formatDate(sim.shortfall.after)} tarihinde toplam bakiyen eksiye düşebilir.</>
                      : <>Bunu alırsan {formatDate(sim.shortfall.after)} tarihinde toplam bakiyen eksiye düşebilir.</>}
                  </p>
                )}

                {installments > 1 && (
                  <div>
                    <div className="mb-1 text-xs font-medium text-muted-foreground">Ay ay taksit yükün</div>
                    <table className="w-full text-sm tabular-nums">
                      <thead className="text-xs text-muted-foreground">
                        <tr>
                          <th className="py-1 text-left font-medium">Ay</th>
                          <th className="py-1 text-right font-medium">Şimdi</th>
                          <th className="py-1 text-right font-medium">Bunu alırsan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sim.months.map(m => (
                          <tr key={m.month} className="border-t border-border/50" data-testid="sim-month">
                            <td className="py-1.5 capitalize whitespace-nowrap">{formatDate(`${m.month}-01`, 'MMM yyyy')}</td>
                            <td className="py-1.5 text-right text-muted-foreground whitespace-nowrap">{formatCurrency(m.current)}</td>
                            <td className="py-1.5 text-right font-semibold whitespace-nowrap">{formatCurrency(addMoney(m.current, m.added))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

function Fact({ label, from, value, note, bad }: { label: string; from?: string; value: string; note?: string; bad?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 px-4 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm tabular-nums sm:text-right">
        {from && <span className="text-muted-foreground">{from} → </span>}
        <span className={`font-semibold ${bad ? 'text-destructive' : ''}`}>{value}</span>
        {note && <span className={`block text-xs ${bad ? 'text-destructive' : 'text-muted-foreground'}`}>{note}</span>}
      </dd>
    </div>
  )
}
