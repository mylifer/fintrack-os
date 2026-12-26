'use client'

import { useSyncExternalStore } from 'react'

const never = () => () => {}

/** Tarayıcıda mı çiziliyor? İlk açılışta sunucudan gelen sayfa için false, hemen
 *  ardından true. İçeriği bugünün tarihine bağlı sayfalar bununla bekler: sayfa
 *  yayın sırasında (başka bir günde, başka saat diliminde) hazırlandığı için
 *  sunucunun "bugün"ü tarayıcınınkiyle uyuşmuyor. */
export function useMounted(): boolean {
  return useSyncExternalStore(never, () => true, () => false)
}
