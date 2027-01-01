'use client'

import { useMemo, useState } from 'react'
import type { Transaction } from '@/types'
import { BRAND_DOMAINS, type Brand } from '@/lib/subscriptions/brands'
import { getBrandDomain } from '@/lib/people/brands'
import { faviconUrl } from '@/lib/favicon'
import { usePeopleStore } from '@/store'
import { usePrivacyStore } from '@/store/privacy.store'
import { recipientIconDomain } from '@/components/people/PersonAvatar'
import { LogoTile } from '@/components/ui/LogoTile'
import { BrandLogo } from './BrandLogo'

/* Abonelik ikonu: işlem listesindeki ikonla (TxIcon) aynı sırayı izler, yoksa
   aynı ödeme listede logolu, Abonelikler'de baş harfli görünüyordu:
   gömülü marka logosu → markanın / addaki bilinen markanın / alıcının sitesi
   (yalnız "İnternetten logo getir" açıkken) → baş harf. */

interface Props {
  brand: Brand | null
  name: string
  /** Alıcısı logo için kullanılacak ödemeler, en yenisi önce */
  txs?: readonly Transaction[]
  size: 20 | 24 | 28 | 40
}

const BOX = { 20: 'w-5 h-5', 24: 'w-6 h-6', 28: 'w-7 h-7', 40: 'w-10 h-10' } as const

export function SubscriptionLogo({ brand, name, txs, size }: Props) {
  const onlineLogos = usePrivacyStore(s => s.onlineLogos)
  const people = usePeopleStore(s => s.people)
  const [failed, setFailed] = useState<string | null>(null)

  const domain = useMemo(() => {
    if (brand) return brand.path ? null : BRAND_DOMAINS[brand.key] ?? null
    const known = getBrandDomain(name)
    if (known) return known
    const id = txs?.find(t => t.recipientId)?.recipientId
    const person = id ? people.find(p => p.id === id) : undefined
    return person ? recipientIconDomain(person) : null
  }, [brand, name, txs, people])

  const fallback = <BrandLogo brand={brand} name={name} size={size} />
  if (!onlineLogos || !domain || failed === domain) return fallback
  return <LogoTile src={faviconUrl(domain)} alt="" box={BOX[size]} fallback={fallback} onError={() => setFailed(domain)} />
}
