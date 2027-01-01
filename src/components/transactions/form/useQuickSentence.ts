import { useMemo, useState } from 'react'
import { foldText } from '@/lib/auto-category'
import { parseQuickEntry, type QuickEntry } from '@/lib/quick-entry'
import { distributeSplits } from '@/lib/utils/categorySplits'
import { parseCurrencyInput } from '@/lib/utils/currency'
import { today } from '@/lib/utils/date'
import { dedupeTags } from '@/lib/utils/tags'
import type { Account, Category, Person, Transaction } from '@/types'
import { buildSuggestions, type Suggestion, type Tab, type TxForm } from './form-model'
import { buildQuickFill, findQuickSuggestion, mergeQuickFill, quickHint, type QuickFill } from './quick-fill'
import type { TransactionFormState } from './useTransactionFormState'
import type { useAutoCategory } from './useAutoCategory'

/** "Tek cümleyle yaz": cümle yazıldıkça formu doldurur (kurallar quick-fill.ts ve lib/quick-entry.ts). */
export function useQuickSentence({
  enabled, tab, form, amountStr, amountSign, installments, transactions, accounts, categories, people, ruleFor, autoPick,
  setTab, setForm, setAmountStr, setAmountSign, setInstallments, setManualAmounts, setSplits, setAutoCategory, setErrors,
}: {
  /** Alan bu pencerede gösteriliyor mu (değilse geçmiş hiç taranmaz) */
  enabled: boolean
  tab: Tab
  form: TxForm
  transactions: Transaction[]
  accounts: Account[]
  categories: Category[]
  people: Person[]
} & Pick<ReturnType<typeof useAutoCategory>, 'ruleFor' | 'autoPick'>
  & Pick<TransactionFormState,
  | 'amountStr' | 'amountSign' | 'installments' | 'setTab' | 'setForm' | 'setAmountStr' | 'setAmountSign'
  | 'setInstallments' | 'setManualAmounts' | 'setSplits' | 'setAutoCategory' | 'setErrors'
>) {
  const [text, setText] = useState('')
  const [entry, setEntry] = useState<QuickEntry | null>(null)
  // Cümleden önceki form ve cümlenin bıraktığı son hâl
  const [track, setTrack] = useState<{ base: QuickFill; last: QuickFill } | null>(null)

  const history = useMemo(() => {
    const of = (t: Tab) => new Map((enabled ? buildSuggestions(transactions, t, accounts) : []).map(s => [foldText(s.description), s]))
    const byKey: Record<Tab, Map<string, Suggestion>> = { expense: of('expense'), income: of('income'), transfer: of('transfer') }
    const recipients = new Map(people.filter(p => p.role === 'recipient' && !p.isArchived).map(p => [foldText(p.name), p.id]))
    return { byKey, recipients, places: new Set([...byKey.expense.keys(), ...byKey.income.keys(), ...recipients.keys()]) }
  }, [enabled, transactions, accounts, people])

  const current: QuickFill = {
    tab, amountStr, sign: amountSign < 0 ? -1 : 1, date: form.date, accountId: form.accountId, toAccountId: form.toAccountId,
    description: form.description, categoryId: form.categoryId ?? '', familyMemberId: form.familyMemberId,
    recipientId: form.recipientId, tags: form.tags, installments: form.isInstallment ? installments : 1,
  }

  function change(next: string) {
    setText(next)
    const base = track?.base ?? current
    const last = track?.last ?? current
    if (!next.trim()) {
      write(mergeQuickFill(current, last, base))
      setEntry(null)
      setTrack(null)
      return
    }
    const e = parseQuickEntry(next, accounts, today(), history.places)
    const { tab: t, suggestion } = findQuickSuggestion(e, base.tab, history.byKey)
    const description = suggestion?.description ?? e.description
    const amountRaw = e.amount !== null ? String(e.amount).replace('.', ',') : base.amountStr
    const accountId = e.accountId ?? base.accountId
    const rule = t === 'transfer' ? undefined : ruleFor(description, amountRaw, t, accountId)
    const recipientId = suggestion?.recipientId ?? history.recipients.get(foldText(description)) ?? rule?.recipientId
    const own = categories.find(c => c.id === suggestion?.categoryId && c.scope === t && !c.isArchived)?.id
    const fill = buildQuickFill(e, base, t, {
      suggestion, recipientId,
      categoryId: own ?? autoPick(description, recipientId, amountRaw, t, accountId),
      tags: dedupeTags([...base.tags, ...(suggestion?.tags ?? []), ...(rule?.tags ?? [])]),
    }, quickHint(e, accounts.find(a => a.id === accountId)?.currency).clash)
    write(mergeQuickFill(current, last, fill))
    setEntry(e)
    setTrack({ base, last: fill })
  }

  function write(f: QuickFill) {
    if (f.tab !== tab) { setTab(f.tab); setSplits(null) }
    else setSplits(s => s ? distributeSplits(s, parseCurrencyInput(f.amountStr)) : s)
    setAmountStr(f.amountStr)
    setAmountSign(f.sign)
    setInstallments(f.installments)
    if (f.amountStr !== amountStr || f.installments !== installments) setManualAmounts(null)
    if (f.categoryId !== (form.categoryId ?? '')) setAutoCategory(f.categoryId || null)
    setForm(prev => ({
      ...prev, type: f.tab, date: f.date, accountId: f.accountId, toAccountId: f.toAccountId, description: f.description,
      categoryId: f.categoryId, familyMemberId: f.familyMemberId, recipientId: f.recipientId, tags: f.tags,
      isInstallment: f.installments > 1,
      ...(f.tab !== tab ? { isDebtPayment: false, debtId: undefined } : {}),
    }))
    setErrors({})
  }

  function reset() {
    // Cümleden gelen tür de yalnız o işlem içindir: "Maaş 50.000"den sonraki "Kahve 90" gelir olmasın
    if (track && tab === track.last.tab && tab !== track.base.tab) {
      const back = track.base.tab
      setTab(back)
      setForm(prev => ({ ...prev, type: back }))
    }
    setText('')
    setEntry(null)
    setTrack(null)
  }

  // Hesap elle değiştirilince uyarı da güncellenir
  const hint = entry ? quickHint(entry, accounts.find(a => a.id === form.accountId)?.currency) : null
  const chosen = !!entry?.ambiguous && !!track && form.accountId !== track.last.accountId
  return {
    text, change, reset,
    hint: chosen && !hint?.clash ? null : hint?.text ?? null,
    // Cümledeki "dün" yalnız o işlem içindir; sonraki form önceki tarihle açılır
    keepDate: entry?.date && track && form.date === track.last.date ? track.base.date : form.date,
  }
}
