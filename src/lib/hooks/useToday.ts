'use client'

import { useSyncExternalStore } from 'react'
import { today } from '@/lib/utils/date'

/* Bugünün tarihi (yyyy-MM-dd), gün değişince yeniden çizdirir. Uygulama
   (özellikle PWA) günlerce açık kalabildiğinden "Bu Ay" gibi dönemler ve süren
   dönem kıyasları bu değere bağlanır: gece yarısı / ay dönümünde sayfa eski
   dönemde takılı kalmasın. DataProvider'daki gün kontrolüyle aynı yöntem:
   dakikalık kontrol + sekme öne gelince kontrol. Değer bir dizge olduğundan
   gün değişmedikçe yeniden çizim olmaz. */
export function subscribeDayChange(onChange: () => void): () => void {
  const id = setInterval(onChange, 60_000)
  document.addEventListener('visibilitychange', onChange)
  window.addEventListener('focus', onChange)
  return () => {
    clearInterval(id)
    document.removeEventListener('visibilitychange', onChange)
    window.removeEventListener('focus', onChange)
  }
}

export function useToday(): string {
  return useSyncExternalStore(subscribeDayChange, today, today)
}
