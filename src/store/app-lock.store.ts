'use client'

import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { hashPin, remainingWait, verifyPin, waitAfterFails } from '@/lib/app-lock'

/* ── Uygulama kilidi (PIN) ──────────────────────────────────────────────────
   PIN açıksa uygulama her açılışta ve arka planda `timeoutMin` dakikadan uzun
   kalınca kilitlenir (AppLockGate). PIN yalnız özet olarak saklanır
   (lib/app-lock). Anahtar DEVICE_KEYS'te DEĞİL: çıkışta silinir — paylaşılan
   bir cihazda sonraki kullanıcı öncekinin kilidiyle karşılaşmasın; "PIN'i
   unuttum" yolu da budur (çıkış yap → şifreyle gir). */

interface AppLockState {
  pinHash: string | null
  salt: string | null
  timeoutMin: number
  /** Art arda yanlış deneme sayısı ve yeniden denenebilecek an. Kalıcıdır:
   *  sayfayı yenilemek sayacı sıfırlamaz. */
  fails: number
  retryAt: number | null
  /** Çalışma zamanı — kalıcı değil. Açılışta PIN varsa kilitli başlar. */
  locked: boolean
  hiddenAt: number | null
  setPin: (pin: string) => Promise<void>
  clearPin: () => void
  /** Bekleme sürüyorsa PIN denenmeden false döner (bkz. pinWait). */
  unlock: (pin: string) => Promise<boolean>
  lock: () => void
  setTimeoutMin: (min: number) => void
  markHidden: () => void
  /** Sekmeye dönüldüğünde: arka planda süre dolduysa kilitler. */
  checkResume: () => void
}

export const useAppLockStore = create<AppLockState>()(
  persist(
    (set, get) => ({
      pinHash: null,
      salt: null,
      timeoutMin: 1,
      fails: 0,
      retryAt: null,
      locked: true,
      hiddenAt: null,

      setPin: async pin => {
        const { hash, salt } = await hashPin(pin)
        set({ pinHash: hash, salt, locked: false, fails: 0, retryAt: null })
      },
      clearPin: () => set({ pinHash: null, salt: null, locked: false, fails: 0, retryAt: null }),
      unlock: async pin => {
        const { pinHash, salt, retryAt } = get()
        if (!pinHash || !salt) { set({ locked: false }); return true }
        if (remainingWait(retryAt, Date.now()) > 0) return false
        const ok = await verifyPin(pin, pinHash, salt)
        if (ok) {
          set({ locked: false, hiddenAt: null, fails: 0, retryAt: null })
        } else {
          const fails = get().fails + 1
          const wait = waitAfterFails(fails)
          set({ fails, retryAt: wait ? Date.now() + wait : null })
        }
        return ok
      },
      lock: () => { if (get().pinHash) set({ locked: true }) },
      setTimeoutMin: min => set({ timeoutMin: Math.max(0, min) }),
      markHidden: () => set({ hiddenAt: Date.now() }),
      checkResume: () => {
        const { pinHash, hiddenAt, timeoutMin } = get()
        if (!pinHash || hiddenAt === null) return
        if (Date.now() - hiddenAt >= timeoutMin * 60_000) set({ locked: true })
        set({ hiddenAt: null })
      },
    }),
    {
      name: 'fintrack-app-lock',
      partialize: s => ({ pinHash: s.pinHash, salt: s.salt, timeoutMin: s.timeoutMin, fails: s.fails, retryAt: s.retryAt }),
    },
  ),
)

/** Yanlış denemeler yüzünden kalan bekleme (ms); 0 = denenebilir. */
export const pinWait = (): number => remainingWait(useAppLockStore.getState().retryAt, Date.now())
