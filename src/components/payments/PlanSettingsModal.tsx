'use client'

import { MonthPicker } from '@/components/ui/MonthPicker'
import { useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/Input'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { SelectField as Select } from '@/components/ui/Select'
import { formatCurrency, formatNumberForInput, parseCurrencyInput } from '@/lib/utils/currency'
import { roundMoney } from '@/lib/utils/money'
import { freezeCardHistory, savePlanSettings } from '@/lib/payments/actions'
import { MAX_GAP, MIN_GAP, nominalDueDay, resolveCardDays } from '@/lib/payments/bank-rules'
import { useAccountStore } from '@/store'
import type { PaymentTarget } from '@/lib/payments/schedule'
import type { Account } from '@/types'
import { TargetMark, Toggle, kindLabel, monthTitle } from './board/bits'

/* ── Kart / borç takip ayarları ──────────────────────────────────────────────
   Hedefin varsayılanları: ödeme günü, ödeme hesabı, aylık tutar, takip
   başlangıcı. Kartta ayrıca ekstre günleri (eski Kart Takvimi): kesim günü,
   kesimden son ödemeye fark, tatil kuralı ve asgari ödeme yüzdesi — bunlar
   hesap kaydında durur (statementDay, dueGapDays, holidayRule, minPayPct).
   Fark girilmişse son ödeme günü her ay kesim + farktan hesaplanır; son ödeme
   günü elle yazılırsa fark silinir (sabit gün). Kartta ödeme günü ZORUNLU — girilene kadar kart takvime ve
   toplamlara katılmaz (varsayım yapılmaz). Ay bazındaki özel değerler ve
   ödenmiş aylar korunur; bu aydan önceki aylar eski değerleriyle sabitlenir
   (bkz. actions.freezeBefore). */

interface Props {
  target: PaymentTarget | null
  accounts: Account[]
  onClose: () => void
}

export function PlanSettingsModal({ target, accounts, onClose }: Props) {
  return (
    <Modal open={!!target} onClose={onClose} title={target ? `${target.name} · takip ayarları` : undefined} size="md">
      {target && <PlanForm key={target.key} target={target} accounts={accounts} onClose={onClose} />}
    </Modal>
  )
}

function PlanForm({ target, accounts, onClose }: { target: PaymentTarget; accounts: Account[]; onClose: () => void }) {
  const plan = target.plan
  const cur = target.currency
  const isCard = target.kind === 'card'
  const payable = accounts.filter(a => !a.isArchived && a.id !== target.id)

  const account = target.account
  const resolved = account ? resolveCardDays(account, plan) : null
  const [dayStr, setDayStr] = useState(target.dayOfMonth !== null ? String(target.dayOfMonth) : '')
  // Kurulmamış kartta kesim 1, hesap formunun varsayılanıdır (girilmemiş sayılır);
  // fark banka kuralıyla hazır gelir — kesim girilince son ödeme kendiliğinden çıkar.
  const unsetStmt = target.needsSetup && account?.statementDay === 1
  const [stmtStr, setStmtStr] = useState(account?.statementDay && !unsetStmt ? String(account.statementDay) : '')
  const [gapStr, setGapStr] = useState(resolved?.days.gapDays != null ? String(resolved.days.gapDays) : '')
  const [holiday, setHoliday] = useState<'due' | 'both'>(resolved?.days.holidayRule === 'both' ? 'both' : 'due')
  // %3 eski formun her karta yazdığı değerdi — girilmemiş sayılır
  const [pctStr, setPctStr] = useState(account?.minPayPct && account.minPayPct !== 3 ? String(account.minPayPct).replace('.', ',') : '')
  const [fromAccountId, setFromAccountId] = useState(target.defaultFromAccountId ?? '')
  const [amountStr, setAmountStr] = useState(plan?.amount != null ? formatNumberForInput(plan.amount) : '')
  const [startMonth, setStartMonth] = useState(target.startMonth)
  const [isActive, setIsActive] = useState(target.isActive)
  const [notes, setNotes] = useState(plan?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const amountHint = isCard
    ? 'Boş bırakırsan her ay ekstre gelince tutarı sen girersin. Kartta her ay aynı tutar ödeniyorsa (ör. sabit taksit) buraya yaz.'
    : target.debt?.monthlyPayment
      ? `Boş bırakırsan borcun aylık taksiti kullanılır (${formatCurrency(target.debt.monthlyPayment)}).`
      : 'Borçta aylık taksit tanımlı değil; tutar girmezsen aylar "tutar girilmedi" görünür.'

  // Kart: kesim + fark girilmişse son ödeme günü kendiliğinden
  const stmt = parseDay(stmtStr, 1, 31)
  const gap = parseDay(gapStr, MIN_GAP, MAX_GAP)
  const autoDue = isCard && stmt !== null && gap !== null
  const shownDay = autoDue ? String(nominalDueDay(stmt, gap)) : dayStr
  const draftCheck = isCard && account && stmt !== null && !autoDue && parseDay(dayStr, 1, 31) !== null
    ? resolveCardDays({ ...account, statementDay: stmt, dueGapDays: null }, { dayOfMonth: Number(dayStr) }) : null
  const inconsistent = draftCheck?.inconsistent ?? null
  const rule = resolved?.rule ?? null

  async function save() {
    const raw = amountStr.trim()
    const amount = raw ? parseCurrencyInput(raw) : null
    const day = Number(shownDay)
    if (isCard) {
      if (stmtStr.trim() && stmt === null) { setError('Kesim günü 1 ile 31 arasında olmalı.'); return }
      if (gapStr.trim() && gap === null) { setError(`Fark ${MIN_GAP} ile ${MAX_GAP} gün arasında olmalı.`); return }
      if (pctStr.trim() && parsePct(pctStr) === null) { setError('Asgari ödeme yüzdesi 0 ile 100 arasında olmalı.'); return }
    }
    if (!shownDay.trim() || !Number.isInteger(day) || day < 1 || day > 31) {
      setError(isCard ? 'Kartın son ödeme gününü 1 ile 31 arasında girin.' : 'Ödeme günü 1 ile 31 arasında olmalı.')
      return
    }
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) { setError('Geçerli bir tutar girin.'); return }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth)) { setError('Takip başlangıcını YYYY-AA biçiminde girin.'); return }
    setBusy(true)
    setError('')
    try {
      // Kesim günü / fark / tatil kuralı değişiyorsa kapanmış ekstrelerin
      // tarihleri önce ayın kaydına yazılır (geçmiş yeni günle kurulmasın).
      if (isCard && account) {
        await freezeCardHistory(account, {
          name: account.name,
          statementDay: stmt ?? account.statementDay,
          dueGapDays: autoDue ? gap : null,
          holidayRule: holiday,
        }, day)
      }
      await savePlanSettings(target, {
        amount: amount === null ? null : roundMoney(amount),
        fromAccountId: fromAccountId || null,
        dayOfMonth: day,
        startMonth,
        isActive,
        notes: notes.trim() || null,
      })
      // Kart günleri plandan SONRA yazılır: savePlanSettings geçmiş ayları eski
      // değerlerle sabitler (önce hesabın eski günleriyle çalışmalı).
      if (isCard && account) {
        await useAccountStore.getState().update(account.id, {
          statementDay: stmt ?? undefined,
          dueGapDays: autoDue ? gap : null,
          holidayRule: holiday,
          minPayPct: pctStr.trim() ? parsePct(pctStr) ?? undefined : undefined,
        })
      }
      onClose()
    } catch (err) {
      console.error('[payments:plan]', err)
      setError('Kaydedilemedi. Tekrar deneyin.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 rounded-xl bg-secondary/50 px-3 py-2.5">
        <TargetMark target={target} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium truncate">{target.name}</div>
          <div className="text-xs text-muted-foreground">
            {kindLabel(target)} · {isCard ? 'uygulamadaki bakiye' : 'kalan'} {formatCurrency(target.outstanding, cur)}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-muted-foreground">Takipte</span>
          <Toggle checked={isActive} onChange={() => setIsActive(v => !v)} label="Takipte" />
        </div>
      </div>

      {target.needsSetup && (
        <p className="text-[12px] rounded-lg border border-dashed border-amber-500/50 px-3 py-2">
          <span className="font-semibold text-amber-600">Ödeme günü girilmedi.</span>{' '}
          <span className="text-muted-foreground">
            Ekstrendeki son ödeme gününü gir. Gün girilene kadar bu kart listeye, gecikme uyarılarına ve toplamlara katılmaz.
          </span>
        </p>
      )}

      {!isActive && (
        <p className="text-[12px] text-amber-600">
          Takipten çıkarılınca bu {isCard ? 'kart' : 'borç'} hiçbir görünümde çıkmaz. Girdiğin aylık kayıtlar silinmez.
        </p>
      )}

      {isCard && (
        <div className="flex flex-col gap-3 rounded-xl border border-border px-3 py-3">
          <div className="text-xs font-medium text-muted-foreground">Ekstre günleri</div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Input
              label="Kesim günü"
              inputMode="numeric"
              value={stmtStr}
              onChange={e => { setStmtStr(digits(e.target.value)); if (error) setError('') }}
              placeholder="Örn. 24"
              autoFocus={target.needsSetup}
            />
            <Input
              label="Fark (gün)"
              inputMode="numeric"
              value={gapStr}
              onChange={e => { setGapStr(digits(e.target.value)); if (error) setError('') }}
              placeholder="Sabit gün"
              hint={`Bankalarda ${rule?.gapDays ?? 10}.`}
            />
            <Input
              label="Son ödeme günü"
              inputMode="numeric"
              value={shownDay}
              // Elle yazılan gün sabit gün demektir: fark silinir
              onChange={e => { setDayStr(digits(e.target.value)); setGapStr(''); if (error) setError('') }}
              placeholder="Örn. 4"
              hint={autoDue ? 'Kesim + farktan.' : 'Kısa ayda ay sonu.'}
            />
            <Input
              label="Asgari ödeme %"
              inputMode="decimal"
              value={pctStr}
              onChange={e => { setPctStr(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 5)); if (error) setError('') }}
              placeholder="Örn. 40"
            />
          </div>
          <div className="grid gap-3 lg:grid-cols-2 lg:items-end">
          <Select
            label="Hafta sonu / tatil"
            value={holiday}
            onChange={e => setHoliday(e.target.value as 'due' | 'both')}
            options={[
              { value: 'due', label: 'Son ödeme ilk iş gününe kayar' },
              { value: 'both', label: 'Kesim de kayar (fark sabit)' },
            ]}
          />
          {rule && <p className="text-xs text-muted-foreground lg:pb-1">{rule.label} kuralı: {rule.note}</p>}
          </div>
          {inconsistent && stmt !== null && (
            <div className="text-xs text-amber-700 dark:text-amber-400" role="status">
              Son ödeme kesimden {inconsistent.gap} gün sonra görünüyor. Yasal en az {MIN_GAP} gün, bankanda {rule?.gapDays ?? 10}.
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <button type="button" onClick={() => setGapStr(String(rule?.gapDays ?? 10))}
                  className="px-2 h-7 rounded-md border border-amber-500/40 hover:bg-amber-500/10">Son ödeme {inconsistent.suggestDue} olsun</button>
                <button type="button" onClick={() => setStmtStr(String(inconsistent.suggestClosing))}
                  className="px-2 h-7 rounded-md border border-amber-500/40 hover:bg-amber-500/10">Kesim {inconsistent.suggestClosing} olsun</button>
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Banka bir ay tarihi kaydırdıysa o ayın ödemesine tıklayıp kesim ya da son ödeme tarihini yalnız o ay için değiştirebilirsin.
          </p>
        </div>
      )}

      <div className={`grid gap-3 sm:grid-cols-2 ${isCard ? '' : 'lg:grid-cols-3'}`}>
        {!isCard && <Input
          label="Ödeme günü"
          type="number"
          inputMode="numeric"
          min={1}
          max={31}
          value={dayStr}
          onChange={e => { setDayStr(e.target.value); if (error) setError('') }}
          placeholder="Örn. 15"
          hint="Kısa aylarda ayın son günü kullanılır."
          autoFocus={target.needsSetup}
        />}
        {/* '' seçeneği şart: Radix değer eşleşmeyince placeholder yerine boş çizer. */}
        <Select
          label="Varsayılan ödeme hesabı"
          value={fromAccountId}
          onChange={e => setFromAccountId(e.target.value)}
          options={[
            { value: '', label: 'Hesap seçilmedi' },
            ...payable.map(a => ({ value: a.id, label: `${a.name} (${a.currency})` })),
          ]}
        />
        <MonthPicker
          label="Takip başlangıcı"
          value={startMonth}
          onChange={setStartMonth}
          hint={`${/^\d{4}-\d{2}$/.test(startMonth) ? monthTitle(startMonth) : 'Bu ay'}dan önceki ödenmemiş aylar gecikmiş sayılmaz.`}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <CurrencyInput label="Aylık sabit tutar (isteğe bağlı)" value={amountStr} currency={cur} onChange={setAmountStr} placeholder="Boş = her ay girilir" />
          <p className="text-xs text-muted-foreground">{amountHint}</p>
        </div>
        <Input label="Not" value={notes} onChange={e => setNotes(e.target.value)} placeholder="İsteğe bağlı" />
      </div>

      <p className="text-xs text-muted-foreground rounded-lg bg-secondary/40 px-3 py-2">
        Varsayılanlar bu aydan itibaren geçerli olur. Önceki aylar şimdiki değerleriyle korunur; ödenmiş aylar ve
        tek tek düzenlediğin aylar değişmez.
      </p>

      {error && <p className="text-[12px] text-destructive">{error}</p>}

      <div className="flex gap-2">
        <Button onClick={save} loading={busy} fullWidth>Kaydet</Button>
        <Button variant="secondary" onClick={onClose} fullWidth>Vazgeç</Button>
      </div>
    </div>
  )
}

const digits = (v: string) => v.replace(/[^0-9]/g, '').slice(0, 2)

/** Boş ya da aralık dışı → null */
function parseDay(v: string, min: number, max: number): number | null {
  if (!v.trim()) return null
  const n = Number(v)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

function parsePct(v: string): number | null {
  const n = Number(v.trim().replace(',', '.'))
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null
}
