import type { TripSkipReason, TripSummary } from '@/lib/trips'
import { formatDate } from '@/lib/utils/date'

export const SKIP_LABEL: Record<TripSkipReason, string> = {
  debt: 'Borç ödemesi',
  subscription: 'Abonelik',
  regular: 'Düzenli ödeme',
  manual: 'Sen çıkardın',
}

/** "3 – 9 Ağu 2026" · "28 Tem – 4 Ağu 2026" · "30 Ara 2026 – 2 Oca 2027" */
export function tripDates(from: string, to: string): string {
  if (from === to) return formatDate(from)
  const start = from.slice(0, 7) === to.slice(0, 7) ? 'd' : from.slice(0, 4) === to.slice(0, 4) ? 'd MMM' : 'd MMM yyyy'
  return `${formatDate(from, start)} – ${formatDate(to)}`
}

/** "7 gün" · süren seyahatte "3. gün / 7 gün" */
export const tripLength = (s: Pick<TripSummary, 'status' | 'days' | 'elapsed'>) =>
  s.status === 'active' ? `${s.elapsed}. gün / ${s.days} gün` : `${s.days} gün`
