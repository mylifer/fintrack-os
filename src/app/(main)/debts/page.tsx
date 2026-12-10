'use client'

import { useMemo, useState } from 'react'
import { AlertDialog } from 'radix-ui'
import { Header } from '@/components/layout/Header'
import { useDebtStore, useAccountStore, useTransactionStore, useCategoryStore, useUIStore, useInvestmentStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { SelectField as Select } from '@/components/ui/Select'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate, daysUntil, isOverdue, today } from '@/lib/utils/date'
import { useCountUp } from '@/lib/hooks/useCountUp'
import { AnimatedNumber } from '@/components/ui/AnimatedNumber'
import { parseCurrencyInput } from '@/lib/utils/currency'
import { toBaseTry, fromBaseTry, missingRateMessage } from '@/lib/utils/fx'
import { accountTryRate } from '@/lib/utils/valuation'
import type { Account, Debt, DebtType, DebtDirection, DebtWithRemaining, Transaction } from '@/types'
import { enrichDebt, DEBT_COLLECTION_ICON } from '@/lib/utils/calculations'
import { debtPrincipalDescription, findDebtPrincipalTx } from '@/lib/utils/debt-links'
import { debtDeletionPlan, deleteDebtWithTransactions, type DebtDeletionPlan } from '@/lib/debt-actions'
import { useShallow } from 'zustand/react/shallow'

const PencilIcon = () => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={13} height={13}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" />
  </svg>
)
const TrashIcon = () => (
  <svg fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" width={13} height={13}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
  </svg>
)

function TxDeleteDialog({ tx, onDelete }: { tx: Transaction; onDelete: () => void }) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>
        <button
          className="w-7 h-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
          title="Sil"
        >
          <TrashIcon />
        </button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <AlertDialog.Content className={[
          'fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2',
          'w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-background p-6 shadow-xl',
          'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
        ].join(' ')}>
          <AlertDialog.Title className="text-base font-semibold text-foreground mb-1">İşlemi sil</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground mb-5">
            <span className="font-medium text-foreground">&ldquo;{tx.description}&rdquo;</span> işlemi kalıcı olarak silinecek. Bu işlem geri alınamaz.
          </AlertDialog.Description>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <button className="px-4 py-2 text-sm font-medium rounded-lg border border-border text-foreground hover:bg-accent transition-colors">İptal</button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button onClick={onDelete} className="px-4 py-2 text-sm font-medium rounded-lg bg-destructive text-white hover:bg-destructive/90 transition-colors">Sil</button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

// Borç silme onayı — işlem silmeyle aynı desen. Eskiden çöp kutusu tek tıkla
// siliyordu (yalnız 6 sn'lik geri al); borç Net Varlık'tan düştüğü için
// kazara silme sayfadaki toplamları sessizce değiştiriyordu.
function DebtDeleteDialog({ debt, onDelete }: {
  debt: Debt
  onDelete: () => void
}) {
  // Sayı, silmenin kullandığı debtDeletionPlan'dan gelir (başka alandaki
  // transfer karşı bacakları dahil) — pencere ile silinen küme ayrışamaz.
  // Hesaplanana kadar "Sil" kapalı: kullanıcı uyarıyı görmeden onaylamasın.
  const [plan, setPlan] = useState<DebtDeletionPlan | null>(null)
  const linkedCount = plan?.transactions.length ?? 0
  return (
    <AlertDialog.Root onOpenChange={open => {
      setPlan(null)
      if (open) void debtDeletionPlan(debt).then(setPlan)
    }}>
      <AlertDialog.Trigger asChild>
        <button
          className="w-6 h-6 flex items-center justify-center rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
          title="Sil"
        >
          <TrashIcon />
        </button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <AlertDialog.Content className={[
          'fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2',
          'w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-background p-6 shadow-xl',
          'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
        ].join(' ')}>
          <AlertDialog.Title className="text-base font-semibold text-foreground mb-1">Borcu sil</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground mb-5">
            <span className="font-medium text-foreground">&ldquo;{debt.name}&rdquo;</span> silinecek. Sildikten sonra birkaç
            saniye içinde geri alabilirsin.
          </AlertDialog.Description>
          {linkedCount > 0 && (
            <div role="alert" className="mb-5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-foreground">
              Bu borca bağlı <span className="font-semibold">{linkedCount} işlem</span> de silinecek (anapara ve ödemeler).
              {plan!.otherWorkspaceCount > 0 && <> Bunlardan {plan!.otherWorkspaceCount} tanesi başka çalışma alanında.</>}
              {' '}Hesap bakiyeleri buna göre değişecek. Emin misiniz?
            </div>
          )}
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <button className="px-4 py-2 text-sm font-medium rounded-lg border border-border text-foreground hover:bg-accent transition-colors">İptal</button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button onClick={onDelete} disabled={!plan} className="px-4 py-2 text-sm font-medium rounded-lg bg-destructive text-white hover:bg-destructive/90 disabled:opacity-50 transition-colors">Sil</button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

const TYPE_OPTIONS = [
  { value: 'personal',          label: 'Kişisel Borç/Alacak' },
  { value: 'bank_loan',         label: 'Banka Kredisi' },
  { value: 'credit_card_debt',  label: 'Kredi Kartı Borcu' },
  { value: 'installment',       label: 'Taksitli Satın Alma' },
]

type PlanRow = {
  no: number
  date: string
  amount: number
  status: 'paid' | 'partial' | 'overdue' | 'pending'
}

function addMonthsClamped(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const total = m - 1 + months
  const ny = y + Math.floor(total / 12)
  const nm = ((total % 12) + 12) % 12
  const lastDay = new Date(ny, nm + 1, 0).getDate()
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`
}

// Aylık taksit tutarından ödeme takvimi türetir; ödenen tutar taksitlere
// kümülatif dağıtılır (kısmi ödeme bir sonraki taksitte "Kısmi" görünür).
function buildPaymentPlan(debt: DebtWithRemaining): PlanRow[] {
  const monthly = debt.monthlyPayment
  if (!monthly || monthly <= 0) return []
  const count = debt.totalInstallments && debt.totalInstallments > 0
    ? debt.totalInstallments
    : Math.ceil(debt.totalAmount / monthly)
  if (count <= 0 || count > 600) return []

  const rows: PlanRow[] = []
  let cumulative = 0
  for (let i = 0; i < count; i++) {
    const remainder = Math.round((debt.totalAmount - monthly * (count - 1)) * 100) / 100
    const amount = i === count - 1 && remainder > 0 ? remainder : monthly
    const prevCumulative = cumulative
    cumulative += amount
    // Takvim daima başlangıçtan (= ilk taksit) ileri doğru kurulur. Vade,
    // planın çapası DEĞİLDİR: karttaki "Gecikmiş"/"Ng" hatırlatmasında
    // kullanılan ayrı bir alandır ve girilmesi planı kaydırmaz.
    const date = addMonthsClamped(debt.startDate, i)

    let status: PlanRow['status']
    if (debt.paidAmount + 0.005 >= cumulative) status = 'paid'
    else if (debt.paidAmount > prevCumulative + 0.005) status = 'partial'
    else status = isOverdue(date) ? 'overdue' : 'pending'

    rows.push({ no: i + 1, date, amount, status })
  }
  return rows
}

const PLAN_STATUS: Record<PlanRow['status'], { label: string; variant: 'ok' | 'warning' | 'danger' | 'outline' }> = {
  paid:    { label: 'Ödendi',   variant: 'ok' },
  partial: { label: 'Kısmi',    variant: 'warning' },
  overdue: { label: 'Gecikmiş', variant: 'danger' },
  pending: { label: 'Bekliyor', variant: 'outline' },
}

// Bir sonraki ödenmemiş taksitin tutarı — ödeme formunun varsayılan tutarı.
// Plan yoksa (aylık taksit girilmemiş) kalan tutar varsayılan olur.
function nextInstallmentAmount(debt: DebtWithRemaining): number {
  const next = buildPaymentPlan(debt).find(r => r.status !== 'paid')
  return next ? next.amount : Math.max(debt.remainingAmount, 0)
}

/* Anaparanın işlem tarihi = BORÇ ALIM TARİHİ, paranın gerçekten el değiştirdiği
   gün. Eskiden "Başlangıç (ilk taksit)" tarihinden türetiliyordu; kredide ilk
   taksit genelde para girişinden ~1 ay sonra olduğundan ileri tarihli bir satır
   doğuyor, o da onay kapısında bekleyip bakiyeye hiç girmiyordu — bu yüzden
   tarih bugüne çekiliyordu ve gerçek giriş günü kaybediliyordu. Artık tarih
   kullanıcıdan ayrı bir alan olarak alınır: geçmiş de girilebilir (geriye dönük
   kayıt), ileri de (para henüz gelmedi → satır onay kapısında bekler, doğrusu). */
function principalDate(borrowDate: string): string {
  return borrowDate ? borrowDate.slice(0, 10) : today()
}

function emptyPayForm() {
  return { amountStr: '', accountId: '', date: today() }
}

function emptyForm() {
  return {
    name: '', type: 'personal' as DebtType, direction: 'owe' as DebtDirection,
    totalStr: '', paidStr: '0', interestStr: '',
    startDate: today(),   // yerel gün (toISOString UTC'dir: gece 00–03 arası dünü verirdi)
    // Paranın hesaba girdiği/hesaptan çıktığı gün — anapara işleminin tarihi.
    borrowDate: today(),
    dueDate: '', monthlyStr: '', totalInst: '', counterparty: '',
    accountId: '', notes: '',
    // Anaparanın gireceği/çıkacağı hesap — OPSİYONEL, yalnızca yeni kayıtta.
    // Boşsa hiçbir hesap bakiyesi oynamaz (sadece borç kaydı oluşur).
    depositAccountId: '',
  }
}

export default function DebtsPage() {
  const add          = useDebtStore(s => s.add)
  const update       = useDebtStore(s => s.update)
  const accounts     = useAccountStore(useShallow(s => s.accounts.filter(a => !a.isArchived)))
  // Subscribe to the raw array and enrich in a memo — getActive() builds new
  // objects per call, so selecting it (even with useShallow) re-renders forever.
  const rawDebts     = useDebtStore(s => s.debts)
  const debts        = useMemo(
    () => rawDebts.filter(d => !d.isSettled).map(enrichDebt),
    [rawDebts],
  )
  // Kapatılan borçlar silinmez — aşağıda katlanabilir bir bölümde kalır.
  const settledDebts = useMemo(
    () => rawDebts
      .filter(d => d.isSettled)
      .map(enrichDebt)
      .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.createdAt.localeCompare(a.createdAt)),
    [rawDebts],
  )
  const transactions = useTransactionStore(useShallow(s => s.transactions))
  const categories   = useCategoryStore(s => s.categories)
  const openModal    = useUIStore(s => s.openModal)
  const removeTx     = useTransactionStore(s => s.remove)
  const addTx         = useTransactionStore(s => s.add)
  const updateTx      = useTransactionStore(s => s.update)
  const recordPayment = useDebtStore(s => s.recordPayment)
  // Kurlar (canlı / son bilinen) gelince ödeme penceresindeki kur uyarısı kalksın
  const prices        = useInvestmentStore(s => s.prices)

  const [showForm, setShowForm]         = useState(false)
  const [editingDebt, setEditingDebt]   = useState<Debt | undefined>()
  const [loading, setLoading]           = useState(false)
  const [form, setForm]                 = useState(emptyForm())
  // Detay modalı id tutar, borcu güncel store'dan türetir: ödeme/işlem silme
  // sonrası kalan/ödenen/ilerleme ve plan durumları bayat bir kopyadan okunmasın.
  const [selectedDebtId, setSelectedDebtId] = useState<string | undefined>()
  const selectedDebt = useMemo(() => {
    if (!selectedDebtId) return undefined
    const d = rawDebts.find(x => x.id === selectedDebtId)
    return d ? enrichDebt(d) : undefined
  }, [rawDebts, selectedDebtId])
  const [payingDebt, setPayingDebt]     = useState<DebtWithRemaining | undefined>()
  const [payForm, setPayForm]           = useState(emptyPayForm())
  const [payLoading, setPayLoading]     = useState(false)
  const [showSettled, setShowSettled]   = useState(false)

  const owe        = debts.filter(d => d.direction === 'owe')
  const owed       = debts.filter(d => d.direction === 'owed')
  const totalOwe   = owe.reduce((s, d)  => s + d.remainingAmount, 0)
  const totalOwed  = owed.reduce((s, d) => s + d.remainingAmount, 0)

  const animTotalOwe  = useCountUp(totalOwe)
  const animTotalOwed = useCountUp(totalOwed)

  function fmt(n: number) {
    return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(n)
  }

  function startAdd() {
    setEditingDebt(undefined)
    setForm(emptyForm())
    setShowForm(true)
  }

  function startEdit(debt: Debt) {
    setEditingDebt(debt)
    // Alan eklenmeden önceki borçlarda borrowDate yoktur; o kayıtlarda tek
    // gerçek anapara satırının KENDİ tarihidir — form onu gösterir ki geriye
    // dönük düzenleme mevcut tarihin üzerine çalışsın.
    const principalTx = findDebtPrincipalTx(debt, transactions)
    setForm({
      name:         debt.name,
      type:         debt.type,
      direction:    debt.direction,
      totalStr:     fmt(debt.totalAmount),
      paidStr:      fmt(debt.paidAmount),
      interestStr:  debt.interestRate ? String(debt.interestRate).replace('.', ',') : '',
      startDate:    debt.startDate,
      borrowDate:   debt.borrowDate ?? principalTx?.date.slice(0, 10) ?? '',
      dueDate:      debt.dueDate ?? '',
      monthlyStr:   debt.monthlyPayment ? fmt(debt.monthlyPayment) : '',
      totalInst:    debt.totalInstallments ? String(debt.totalInstallments) : '',
      counterparty: debt.counterparty ?? '',
      accountId:    debt.accountId ?? '',
      notes:        debt.notes ?? '',
      depositAccountId: '',
    })
    setShowForm(true)
  }

  function closeForm() {
    setShowForm(false)
    setEditingDebt(undefined)
    setForm(emptyForm())
  }

  async function handleSave() {
    if (!form.name || !parseCurrencyInput(form.totalStr)) return
    setLoading(true)
    try {
    const totalAmount = parseCurrencyInput(form.totalStr)
    const paidAmount  = parseCurrencyInput(form.paidStr)
    const patch = {
      name:              form.name,
      type:              form.type,
      direction:         form.direction,
      totalAmount,
      paidAmount,
      // Borç yalnızca tamamı ödendiğinde kapanır (manuel kapatma yok)
      isSettled:         paidAmount >= totalAmount,
      interestRate:      parseCurrencyInput(form.interestStr) || undefined,
      startDate:         form.startDate,
      borrowDate:        form.borrowDate || undefined,
      dueDate:           form.dueDate || undefined,
      monthlyPayment:    parseCurrencyInput(form.monthlyStr) || undefined,
      totalInstallments: form.totalInst ? Number(form.totalInst) : undefined,
      counterparty:      form.counterparty || undefined,
      accountId:         form.accountId || undefined,
      notes:             form.notes || undefined,
    }

    if (editingDebt) {
      await update(editingDebt.id, patch)
      // Geriye dönük düzenleme: alım tarihi değiştiyse anaparanın hesaba
      // giriş/çıkış tarihi de birlikte taşınır (eski borcu ARAYARAK — satır
      // eski ad/yön ile yazılmıştı).
      await syncPrincipalDate(editingDebt, form.borrowDate)
    } else {
      const depositAccount = accounts.find(a => a.id === form.depositAccountId)
      const d: Debt = {
        ...patch,
        // Anapara hesabı seçildiyse borcun hesabı da o olur → "Ödeme Yap"
        // varsayılan olarak aynı hesabı seçer.
        accountId:        depositAccount?.id ?? patch.accountId,
        id:               crypto.randomUUID(),
        paidInstallments: 0,
        createdAt:        new Date().toISOString(),
      }
      await add(d)
      if (depositAccount && totalAmount > 0) await addPrincipalTx(d, depositAccount)
    }
    closeForm()
    } catch (err) {
      console.error('[debt:save]', err)
    } finally {
      setLoading(false)
    }
  }

  /* Borç anaparasının hesaba GİRİŞİ (borç aldım) / hesaptan ÇIKIŞI (borç
     verdim) — opsiyonel, yalnızca borç ilk kez eklenirken yazılır.

     income/expense satırıdır: bakiyeyi gerçekten oynatır. Ama gerçek gelir/gider
     DEĞİLDİR — akış toplamlarından (gelir/gider/net) isDebtPrincipalTx ile
     dışlanır; yatırım anaparasıyla (… Alımı/… Satışı) aynı konvansiyon: işaret
     `icon` + açıklama son eki, kullanıcı satırları icon taşımaz. Bu yüzden
     açıklama son eki ("… borç girişi" / "… verilen borç") KORUNMALI.

     Neden transfer değil: transferin iki bacağı da gerçek bir hesap ister
     (accountId Supabase'de uuid) — anaparanın karşı tarafı bir hesap değil,
     borcun kendisidir.

     debtId TAŞIMAZ: debtId'li her satır silme/düzenleme akışlarında bir ÖDEME
     sayılır (revertPayment → paidAmount + taksit düşer). Anapara bir ödeme
     olmadığı için bağlanmaz; aksi halde girişi silmek borcu ödenmiş gösterirdi.
     Bağ için AYRI bir alan (`debtPrincipalId`) kullanılır: borç alım tarihi
     geriye dönük düzenlenince satır bu bağdan bulunur. */
  async function addPrincipalTx(debt: Debt, account: Account) {
    const inbound = debt.direction === 'owe' // borç aldım → para hesaba girer
    // Borç tutarları TRY bazlıdır — yabancı para hesaba kendi biriminde yazılır (M4).
    const amount = fromBaseTry(debt.totalAmount, account.currency)
    const now = new Date().toISOString()
    await addTx({
      id:            crypto.randomUUID(),
      type:          inbound ? 'income' : 'expense',
      amount,
      currency:      account.currency,
      accountId:     account.id,
      icon:          inbound ? '🏦' : '🤝',
      description:   debtPrincipalDescription(debt),
      isInstallment: false,
      debtPrincipalId: debt.id,
      date:          principalDate(debt.borrowDate ?? ''),
      createdAt:     now,
      updatedAt:     now,
    })
  }

  /* Borç alım tarihinin geriye (ya da ileriye) dönük düzenlenmesi: anaparanın
     hesap giriş/çıkış tarihi borçla birlikte taşınır — "borcun tutarının hesaba
     giriş tarihi" ile "borç alım tarihi" tek bir gerçektir.

     `debt` GÜNCELLENMEDEN önceki hâlidir: eski satır eski ad/yön ile yazıldığı
     için açıklama fallback'i ancak onunla eşleşir. Satır bulunamazsa (anapara
     hiç yazılmamış ya da birden fazla aday var) hiçbir şey yapılmaz. */
  async function syncPrincipalDate(debt: Debt, borrowDate: string) {
    const date = borrowDate.slice(0, 10)
    if (!date) return
    const tx = findDebtPrincipalTx(debt, transactions)
    if (!tx || tx.date.slice(0, 10) === date) return

    const patch: Partial<Transaction> = { date }
    // Eski satırda ID bağı yok → bulduğumuz anda damgala; bir dahaki düzenleme
    // (borç adı değişmiş olsa bile) açıklama eşleşmesine muhtaç kalmasın.
    if (!tx.debtPrincipalId) patch.debtPrincipalId = debt.id
    // İleri tarihli doğan satır onay kapısında 'pending' bekler; tarih bugüne
    // ya da geçmişe çekilince beklemesi için sebep kalmaz — aksi halde para
    // bakiyeye HİÇ girmezdi (repair.ts'teki re-date kuralıyla aynı).
    if (tx.approvalStatus === 'pending' && date <= today()) {
      patch.approvalStatus = 'approved'
      patch.approvedAt     = new Date().toISOString()
    }
    await updateTx(tx.id, patch)
  }

  function openPay(debt: DebtWithRemaining) {
    setPayingDebt(debt)
    setPayForm({
      amountStr: fmt(nextInstallmentAmount(debt)),
      accountId: debt.accountId && accounts.some(a => a.id === debt.accountId)
        ? debt.accountId
        : (accounts[0]?.id ?? ''),
      date: today(),
    })
  }

  function closePay() {
    setPayingDebt(undefined)
    setPayForm(emptyPayForm())
  }

  // Borçlar TL bazlıdır: döviz hesabından ödemede tutar kurla çevrilir. Kur
  // yokken (ne canlı ne son bilinen) çeviri ham tutara düşerdi ve 500 $'lık
  // ödeme borçtan kalıcı olarak 500 ₺ düşerdi — kayıt kapatılır, uyarı gösterilir.
  const payAccount     = accounts.find(a => a.id === payForm.accountId)
  const payRateMissing = !!payAccount && accountTryRate(payAccount.currency, prices) === null

  // Tahsilat kalan alacağı aşamaz (alacak TL bazlı; yabancı para hesapta çevrilir).
  const collectionOverflow = (() => {
    if (!payingDebt || payingDebt.direction !== 'owed') return false
    const account = accounts.find(a => a.id === payForm.accountId)
    const amount  = parseCurrencyInput(payForm.amountStr)
    if (!account || !amount) return false
    return toBaseTry(amount, account.currency) > payingDebt.remainingAmount + 0.005
  })()

  async function handlePay() {
    if (!payingDebt) return
    const amount  = parseCurrencyInput(payForm.amountStr)
    const account = accounts.find(a => a.id === payForm.accountId)
    if (!amount || amount <= 0 || !account) return
    if (payRateMissing) return
    // Alacak: ödeme bana gelir → gelir tipli, debtId'li TAHSİLAT satırı
    // (isDebtCollectionTx). Para hesaba girer ama gelir sayılmaz; işlem
    // eklemedeki "Gelir | Alacak" moduyla birebir aynı satır.
    const collect = payingDebt.direction === 'owed'
    if (collect && collectionOverflow) return
    setPayLoading(true)
    try {
      const now = new Date().toISOString()
      await addTx({
        id:            crypto.randomUUID(),
        type:          collect ? 'income' : 'transfer',
        amount,
        currency:      account.currency,
        accountId:     account.id,
        description:   collect ? `${payingDebt.name} tahsilatı` : `${payingDebt.name} ödemesi`,
        ...(collect ? { icon: DEBT_COLLECTION_ICON } : {}),
        isInstallment: false,
        debtId:        payingDebt.id,
        date:          payForm.date,
        createdAt:     now,
        updatedAt:     now,
      })
      // Borçlar TRY bazlıdır — yabancı para hesaptan ödeme yapılırsa dönüştür (M4).
      await recordPayment(payingDebt.id, toBaseTry(amount, account.currency))
      closePay()
    } catch (err) {
      console.error('[debt:pay]', err)
    } finally {
      setPayLoading(false)
    }
  }

  // Render yardımcısı — bileşen DEĞİL: render içinde tanımlı bileşen her render'da
  // yeni tip sayılıp kartı yeniden oluşturuyor, sayı animasyonları sıfırlanıyordu.
  function renderDebtCard(debt: DebtWithRemaining, settled = false) {
    const overdue = !settled && debt.dueDate && isOverdue(debt.dueDate)
    const days    = debt.dueDate ? daysUntil(debt.dueDate) : null

    return (
      <div key={debt.id} className={[
        'rounded-xl border border-border bg-card p-5 flex flex-col gap-3',
        settled ? 'opacity-70 hover:opacity-100 transition-opacity' : '',
      ].join(' ')}>
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-semibold text-sm">{debt.name}</div>
            {(debt.counterparty || debt.interestRate) && (
              <div className="text-xs text-muted-foreground mt-0.5">
                {[
                  debt.counterparty,
                  debt.interestRate ? `Yıllık %${debt.interestRate.toLocaleString('tr-TR')} faiz` : null,
                ].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>
          <div className="row-actions flex items-center gap-1.5 flex-shrink-0">
            {settled ? (
              <Badge variant="ok">Kapandı</Badge>
            ) : overdue ? (
              <Badge variant="danger">Gecikmiş</Badge>
            ) : days !== null && days <= 7 ? (
              <Badge variant="warning">{days}g</Badge>
            ) : null}
            <Badge variant={debt.direction === 'owe' ? 'danger' : 'ok'}>
              {debt.direction === 'owe' ? 'Borçluyum' : 'Alacaklıyım'}
            </Badge>
            <button
              onClick={() => startEdit(debt)}
              className="w-6 h-6 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title="Düzenle"
            >
              <PencilIcon />
            </button>
            <DebtDeleteDialog
              debt={debt}
              onDelete={() => { void deleteDebtWithTransactions(debt) }}
            />
          </div>
        </div>

        {/* Amount */}
        <div className="flex items-baseline gap-2">
          <span className="text-xl font-medium tabular-nums">
            <AnimatedNumber value={settled ? debt.paidAmount : debt.remainingAmount} format={formatCurrency} />
          </span>
          <span className="text-xs text-muted-foreground">
            {settled ? 'tamamı ödendi' : <>/ <AnimatedNumber value={debt.totalAmount} format={formatCurrency} /> toplam</>}
          </span>
        </div>

        {/* Progress bar */}
        <div className="h-[2px] bg-muted">
          <div className="h-full bg-green-600 transition-all" style={{ width: `${debt.progressPercent}%` }} />
        </div>

        {/* Footer info */}
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>
            <AnimatedNumber value={debt.paidAmount} format={formatCurrency} /> ödendi (%{Math.round(debt.progressPercent)})
          </span>
          {debt.dueDate && <span>{formatDate(debt.dueDate, 'd MMM yyyy')}</span>}
          {debt.monthlyPayment && (
            <span>Taksit: <AnimatedNumber value={debt.monthlyPayment} format={formatCurrency} /></span>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 pt-1">
          <Button size="sm" variant="secondary" className="flex-1 shrink" onClick={() => setSelectedDebtId(debt.id)}>
            Detay
          </Button>
          {!settled && (
            <Button size="sm" className="flex-1 shrink" onClick={() => openPay(debt)}>
              {debt.direction === 'owe' ? 'Ödeme Yap' : 'Tahsilat Al'}
            </Button>
          )}
        </div>
      </div>
    )
  }

  // Detail modal content
  const paymentPlan = useMemo(
    () => (selectedDebt ? buildPaymentPlan(selectedDebt) : []),
    [selectedDebt],
  )
  const debtTxs = selectedDebt
    ? transactions
        .filter(t => t.debtId === selectedDebt.id)
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    : []

  /* Alım tarihi alanının altındaki açıklama. Düzenlemede kritik: tarihi
     değiştirmenin anapara satırını da taşıyacağını (ya da taşınacak bir satır
     bulunmadığını) kullanıcı kaydetmeden önce görmeli. */
  const borrowDateHint = (() => {
    if (!editingDebt) return 'Paranın hesaba girdiği/hesaptan çıktığı gün.'
    const tx = findDebtPrincipalTx(editingDebt, transactions)
    if (!tx) return 'Bu borcun bağlı bir anapara işlemi yok — tarih yalnızca kayıtta güncellenir.'
    // Boş tarih hiçbir şeyi taşımaz (formatDate de geçersiz girdiyle patlar).
    if (!form.borrowDate) return `Anapara işlemi ("${tx.description}") ${formatDate(tx.date, 'd MMM yyyy')} tarihinde — boş bırakılırsa taşınmaz.`
    const changed = form.borrowDate.slice(0, 10) !== tx.date.slice(0, 10)
    return changed
      ? `Kaydedince "${tx.description}" işleminin tarihi de ${formatDate(form.borrowDate, 'd MMM yyyy')} olur.`
      : `Anapara işlemi ("${tx.description}") bu tarihle kayıtlı.`
  })()

  // Anapara seçiminin ne yapacağını açık açık yaz — bakiyeye dokunan tek yer.
  const depositHint = (() => {
    const account = accounts.find(a => a.id === form.depositAccountId)
    if (!account) return 'Seçilmezse yalnızca borç kaydı oluşur, hiçbir hesap bakiyesi değişmez.'
    const total = parseCurrencyInput(form.totalStr)
    if (!total) return 'Toplam tutarı girin — hesaba işlenecek tutar buradan alınır.'
    const amount = formatCurrency(fromBaseTry(total, account.currency), account.currency)
    const yon = form.direction === 'owe'
      ? `${amount} ${account.name} hesabına giriş`
      : `${amount} ${account.name} hesabından çıkış`
    const iso   = principalDate(form.borrowDate)
    const tarih = formatDate(iso, 'd MMM yyyy')
    // İleri tarihli satır onay kapısında bekler — bakiyeye o gün gelince girer.
    const kapi = iso > today()
      ? ' Tarih ileride olduğu için bildirim merkezinde onay bekler.'
      : ''
    return `${yon} olarak ${tarih} (borç alım tarihi) ile yazılır. Gelir/gider toplamlarına girmez — yalnızca hesap bakiyesini değiştirir.${kapi}`
  })()

  return (
    <>
      <Header title="Borç Takibi" action={{ label: 'Ekle', onClick: startAdd }} />

      {/* Summary bar */}
      <div className="flex border-b border-border bg-card">
        <div className="flex-1 px-6 py-4 border-r border-border">
          <div className="text-xs font-medium text-muted-foreground mb-1">Toplam Borç</div>
          <div className="text-3xl font-normal tabular-nums text-destructive">{formatCurrency(animTotalOwe)}</div>
        </div>
        <div className="flex-1 px-6 py-4">
          <div className="text-xs font-medium text-muted-foreground mb-1">Toplam Alacak</div>
          <div className="text-3xl font-normal tabular-nums text-green-600">{formatCurrency(animTotalOwed)}</div>
        </div>
      </div>

      {/* Debt grid */}
      <div className="p-6">
        {debts.length === 0 ? (
          <EmptyState
            icon="◇"
            title="Aktif borç veya alacak yok"
            description="Kredi, taksit veya kişisel borçlarınızı takip edin."
            action={<Button size="sm" onClick={startAdd}>Ekle</Button>}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {debts.map(d => renderDebtCard(d))}
          </div>
        )}

        {/* Kapatılan borçlar — tamamı ödendiği için aktif listede görünmez */}
        {settledDebts.length > 0 && (
          <div className="mt-8">
            <button
              onClick={() => setShowSettled(v => !v)}
              className="flex items-center gap-2 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
            >
              <span className={`text-xs transition-transform ${showSettled ? 'rotate-90' : ''}`}>▶</span>
              Kapatılanlar ({settledDebts.length})
            </button>
            {showSettled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
                {settledDebts.map(d => renderDebtCard(d, true))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Detail modal */}
      <Modal
        open={!!selectedDebt}
        onClose={() => setSelectedDebtId(undefined)}
        title={selectedDebt?.name ?? ''}
        size="lg"
      >
        {selectedDebt && (
          <div className="flex flex-col gap-5">
            {/* Debt summary */}
            <div>
              <div className="flex items-baseline justify-between gap-2 mb-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-medium tabular-nums">
                    {formatCurrency(selectedDebt.remainingAmount)}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    / {formatCurrency(selectedDebt.totalAmount)} toplam
                  </span>
                  {selectedDebt.isSettled && <Badge variant="ok">Kapandı</Badge>}
                </div>
                {!selectedDebt.isSettled && (
                  <Button size="sm" onClick={() => openPay(selectedDebt)}>
                    {selectedDebt.direction === 'owe' ? 'Ödeme Yap' : 'Tahsilat Al'}
                  </Button>
                )}
              </div>
              <div className="h-[2px] bg-muted mb-1.5">
                <div className="h-full bg-green-600" style={{ width: `${selectedDebt.progressPercent}%` }} />
              </div>
              <div className="text-xs text-muted-foreground">
                {formatCurrency(selectedDebt.paidAmount)} ödendi (%{Math.round(selectedDebt.progressPercent)})
              </div>
            </div>

            {/* Payment plan */}
            {paymentPlan.length > 0 && (
              <div>
                <div className="flex items-baseline justify-between mb-2">
                  <div className="text-xs font-medium text-muted-foreground">Ödeme Planı</div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {paymentPlan.filter(r => r.status === 'paid').length}/{paymentPlan.length} taksit ödendi
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card overflow-hidden">
                  <div className="max-h-64 overflow-y-auto">
                    {paymentPlan.map((row, i) => {
                      const status = PLAN_STATUS[row.status]
                      const isNext = row.status !== 'paid' && paymentPlan.slice(0, i).every(r => r.status === 'paid')
                      return (
                        <div
                          key={row.no}
                          className={[
                            'flex items-center gap-3 px-4 py-2.5 text-sm',
                            i > 0 ? 'border-t border-border' : '',
                            row.status === 'paid' ? 'opacity-60' : '',
                            isNext ? 'bg-accent/50' : '',
                          ].join(' ')}
                        >
                          <span className="w-8 flex-shrink-0 text-xs text-muted-foreground tabular-nums">
                            {row.no}.
                          </span>
                          <span className="flex-1 min-w-0 tabular-nums">
                            {formatDate(row.date, 'd MMM yyyy')}
                          </span>
                          <span className="flex-shrink-0 font-medium tabular-nums">
                            {formatCurrency(row.amount)}
                          </span>
                          <span className="w-20 flex-shrink-0 flex justify-end">
                            <Badge variant={status.variant}>{status.label}</Badge>
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Transactions */}
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-2">İşlemler</div>
              {debtTxs.length === 0 ? (
                <div className="text-sm text-muted-foreground py-6 text-center">Bu borca ait işlem yok.</div>
              ) : (
                <div className="rounded-xl border border-border bg-card overflow-hidden">
                  {debtTxs.map((tx, i) => {
                    const cat         = categories.find(c => c.id === tx.categoryId)
                    const account     = accounts.find(a => a.id === tx.accountId)
                    const isIncome    = tx.type === 'income'
                    const isXfer      = tx.type === 'transfer'
                    const iconBg      = cat?.color ? `${cat.color}20` : 'var(--muted)'
                    const displayIcon = cat?.icon ?? tx.icon ?? (isXfer ? '↔' : '·')
                    const iconIsText  = !cat?.icon && !!tx.icon

                    return (
                      <div
                        key={tx.id}
                        className={[
                          'flex items-center gap-3 px-4 py-3.5 hover:bg-accent transition-colors',
                          i > 0 ? 'border-t border-border' : '',
                        ].join(' ')}
                      >
                        {/* Icon */}
                        <div
                          className={[
                            'w-7 h-7 flex-shrink-0 flex items-center justify-center rounded',
                            iconIsText ? 'text-xs font-medium text-foreground/50' : 'text-sm',
                          ].join(' ')}
                          style={{ background: iconBg }}
                        >
                          {displayIcon}
                        </div>

                        {/* Description + sub */}
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium truncate">{tx.description}</div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            {formatDate(tx.date, 'd MMM yyyy')}
                            {account && <span className="ml-1.5">· {account.name}</span>}
                          </div>
                        </div>

                        {/* Amount */}
                        <span
                          className={[
                            'flex-shrink-0 text-sm font-medium tabular-nums',
                            isIncome ? 'text-green-600' : isXfer ? 'text-foreground/50' : 'text-foreground',
                          ].join(' ')}
                        >
                          {isIncome ? '+' : isXfer ? '' : '−'}
                          {formatCurrency(tx.amount, tx.currency)}
                        </span>

                        {/* Actions */}
                        <div className="flex items-center gap-0.5 flex-shrink-0">
                          <button
                            onClick={() => openModal('edit-transaction', { id: tx.id })}
                            className="w-7 h-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                            title="Düzenle"
                          >
                            <PencilIcon />
                          </button>
                          <TxDeleteDialog tx={tx} onDelete={() => removeTx(tx.id)} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Add / Edit debt form modal */}
      {/* Dışına tıklamak/Esc kapatmaz: form yarım kalmışken kazayla kaybolmasın
          (kapanış yalnızca X ya da İptal ile). */}
      <Modal open={showForm} onClose={closeForm} title={editingDebt ? 'Borcu Düzenle' : 'Borç / Alacak Ekle'} size="md">
        <div className="flex flex-col gap-3">
          <Input label="Açıklama" value={form.name} onChange={e => setForm(f => ({...f, name: e.target.value}))} placeholder="Araba Kredisi" />

          <div className="grid grid-cols-2 gap-3">
            <Select label="Tür" value={form.type} onChange={e => setForm(f => ({...f, type: e.target.value as DebtType}))} options={TYPE_OPTIONS} />
            <Select label="Yön" value={form.direction}
              onChange={e => setForm(f => ({...f, direction: e.target.value as DebtDirection}))}
              options={[{value:'owe',label:'Ben Borçluyum'},{value:'owed',label:'Bana Borçlu'}]}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <CurrencyInput label="Toplam Tutar" value={form.totalStr} onChange={v => setForm(f => ({...f, totalStr: v}))} />
            <CurrencyInput label="Ödenen" value={form.paidStr} onChange={v => setForm(f => ({...f, paidStr: v}))} />
          </div>

          {/* Borç alım tarihi — paranın el değiştirdiği gün. Anapara işleminin
              tarihi budur ve düzenlenince o işlem de birlikte taşınır. */}
          <Input
            label="Borç Alım Tarihi"
            type="date"
            value={form.borrowDate}
            onChange={e => setForm(f => ({...f, borrowDate: e.target.value}))}
            hint={borrowDateHint}
          />

          <div className="grid grid-cols-2 gap-3">
            <Input label="Başlangıç (ilk taksit)" type="date" value={form.startDate} onChange={e => setForm(f => ({...f, startDate: e.target.value}))} />
            <Input label="Son Ödeme / Vade" type="date" value={form.dueDate} onChange={e => setForm(f => ({...f, dueDate: e.target.value}))} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <CurrencyInput label="Aylık Taksit" value={form.monthlyStr} onChange={v => setForm(f => ({...f, monthlyStr: v}))} />
            <Input label="Taksit Sayısı" type="number" min={1} value={form.totalInst} onChange={e => setForm(f => ({...f, totalInst: e.target.value}))} placeholder="36" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input label="Alacaklı / Kişi" value={form.counterparty} onChange={e => setForm(f => ({...f, counterparty: e.target.value}))} placeholder="Garanti BBVA" />
            {/* Bilgi amaçlı: ödeme planı kullanıcının girdiği aylık taksitten
                yürür, faizden yeniden hesaplanmaz. */}
            <Input
              label="Yıllık Faiz (%)"
              inputMode="decimal"
              value={form.interestStr}
              onChange={e => setForm(f => ({...f, interestStr: e.target.value.replace(/[^\d.,]/g, '')}))}
              placeholder="3,5"
            />
          </div>

          {/* Anapara — opsiyonel: seçilirse tutar hesaba girer/hesaptan çıkar.
              Düzenlemede gizli: aynı borç için ikinci kez yazılmasın. */}
          {!editingDebt && (
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/30 p-3">
              <Select
                label={form.direction === 'owe' ? 'Para bu hesaba yatırıldı (opsiyonel)' : 'Para bu hesaptan verildi (opsiyonel)'}
                value={form.depositAccountId}
                onChange={e => setForm(f => ({...f, depositAccountId: e.target.value}))}
                options={[
                  { value: '', label: 'Hesaba işlenmesin' },
                  ...accounts.map(a => ({ value: a.id, label: `${a.name} (${a.currency})` })),
                ]}
                placeholder="Hesaba işlenmesin"
              />
              <p className="text-xs text-muted-foreground leading-relaxed">
                {depositHint}
              </p>
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            <Button onClick={handleSave} loading={loading} fullWidth>{editingDebt ? 'Güncelle' : 'Kaydet'}</Button>
            <Button variant="secondary" onClick={closeForm} fullWidth>İptal</Button>
          </div>
        </div>
      </Modal>

      {/* Ödeme yap modal */}
      <Modal open={!!payingDebt} onClose={closePay} title={payingDebt?.direction === 'owed' ? 'Tahsilat Al' : 'Ödeme Yap'} size="sm">
        {payingDebt && (
          <div className="flex flex-col gap-3">
            <div className="text-sm text-muted-foreground">
              {payingDebt.name}
              {payingDebt.direction === 'owed' && (
                <> · kalan {formatCurrency(payingDebt.remainingAmount)}</>
              )}
            </div>

            <CurrencyInput
              label={payingDebt.direction === 'owed' ? 'Tahsil Edilen Tutar' : 'Ödeme Tutarı'}
              value={payForm.amountStr}
              currency={accounts.find(a => a.id === payForm.accountId)?.currency}
              onChange={v => setPayForm(f => ({ ...f, amountStr: v }))}
              error={collectionOverflow ? `Tutar kalan alacaktan fazla (kalan ${formatCurrency(payingDebt.remainingAmount)})` : undefined}
            />
            {payingDebt.direction === 'owed' && (
              <p className="-mt-1 text-xs text-muted-foreground">Para hesaba girer; gelir olarak sayılmaz.</p>
            )}

            <Select
              label="Hesap"
              value={payForm.accountId}
              onChange={e => setPayForm(f => ({ ...f, accountId: e.target.value }))}
              options={accounts.map(a => ({ value: a.id, label: `${a.name} (${a.currency})` }))}
              placeholder="Hesap seçin"
            />
            {payRateMissing && payAccount && (
              <p role="alert" className="-mt-1 text-xs text-destructive">{missingRateMessage(payAccount.currency)}</p>
            )}

            <Input
              label="Tarih"
              type="date"
              value={payForm.date}
              onChange={e => setPayForm(f => ({ ...f, date: e.target.value }))}
            />

            <div className="flex flex-col gap-2 pt-1">
              <Button
                onClick={handlePay}
                loading={payLoading}
                disabled={!parseCurrencyInput(payForm.amountStr) || !payForm.accountId || collectionOverflow || payRateMissing}
                fullWidth
              >
                {payingDebt.direction === 'owed' ? 'Tahsilatı Kaydet' : 'Ödemeyi Kaydet'}
              </Button>
              <Button variant="secondary" onClick={closePay} fullWidth>İptal</Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}
