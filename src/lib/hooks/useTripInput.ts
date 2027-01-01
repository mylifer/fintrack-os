'use client'

import { useMemo } from 'react'
import { useRecurringStore, useTransactionStore, useWorkspaceStore, selectAllWorkspaces } from '@/store'
import { collapseInstallments } from '@/lib/utils/installments'
import { today } from '@/lib/utils/date'
import { getDefaultWorkspaceId, rowInWorkspace } from '@/lib/workspace-context'
import type { TripInput } from '@/lib/trips'
import type { Trip } from '@/types'

/** Seyahat hesabının girdisi. "Tüm alanlar" görünümünde bir seyahat yalnız kendi
 *  alanının harcamalarını sayar. */
export function useTripInput(): (trip: Pick<Trip, 'workspaceId'>) => TripInput {
  const transactions = useTransactionStore(s => s.transactions)
  const recurring    = useRecurringStore(s => s.recurring)
  const all          = useWorkspaceStore(selectAllWorkspaces)
  const asOf = today()
  return useMemo(() => {
    const report = collapseInstallments(transactions)
    return trip => ({
      recurring, asOf,
      transactions: all ? report.filter(t => rowInWorkspace(t, trip.workspaceId ?? getDefaultWorkspaceId())) : report,
    })
  }, [transactions, recurring, all, asOf])
}
