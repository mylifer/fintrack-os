import type { Debt } from '@/types'
import { toMajor, toMinor } from './money'
import { today } from './date'

// Borçlar sayfasındaki ödeme planı tablosu. Saf modül (store/DB yok): sayfadan
// ayrıldı ki birim testiyle denetlenebilsin. Tüm toplama/karşılaştırma kuruş
// (tam sayı) üzerinden yapılır — eskiden ondalık sayılar doğrudan toplanıp
// 0,005 toleransla karşılaştırılıyordu (ödeme denetimi #10).

export type PlanRow = {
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

/** Aylık taksit tutarından ödeme takvimi türetir; ödenen tutar taksitlere
 *  kümülatif dağıtılır (kısmi ödeme bir sonraki taksitte "Kısmi" görünür).
 *  `asOf` verilmezse bugün; ondan önceki ödenmemiş taksit gecikmiştir. */
export function buildPaymentPlan(
  debt: Pick<Debt, 'monthlyPayment' | 'totalInstallments' | 'totalAmount' | 'paidAmount' | 'startDate'>,
  asOf: string = today(),
): PlanRow[] {
  const monthly = debt.monthlyPayment
  if (!monthly || monthly <= 0) return []
  const monthlyMinor = toMinor(monthly)
  const totalMinor = toMinor(debt.totalAmount)
  const paidMinor = toMinor(debt.paidAmount)
  if (monthlyMinor <= 0) return []
  const count = debt.totalInstallments && debt.totalInstallments > 0
    ? debt.totalInstallments
    : Math.ceil(totalMinor / monthlyMinor)
  if (count <= 0 || count > 600) return []

  const remainderMinor = totalMinor - monthlyMinor * (count - 1)
  const rows: PlanRow[] = []
  let cumulative = 0
  for (let i = 0; i < count; i++) {
    const amountMinor = i === count - 1 && remainderMinor > 0 ? remainderMinor : monthlyMinor
    const prevCumulative = cumulative
    cumulative += amountMinor
    // Takvim daima başlangıçtan (= ilk taksit) ileri doğru kurulur. Vade,
    // planın çapası DEĞİLDİR: karttaki "Gecikmiş"/"Ng" hatırlatmasında
    // kullanılan ayrı bir alandır ve girilmesi planı kaydırmaz.
    const date = addMonthsClamped(debt.startDate, i)

    let status: PlanRow['status']
    if (paidMinor >= cumulative) status = 'paid'
    else if (paidMinor > prevCumulative) status = 'partial'
    else status = date < asOf ? 'overdue' : 'pending'

    rows.push({ no: i + 1, date, amount: toMajor(amountMinor), status })
  }
  return rows
}
