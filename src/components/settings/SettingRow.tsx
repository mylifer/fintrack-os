'use client'

import { useState } from 'react'
import { Icon } from '@/components/layout/sidebar/icons'

/* Ayarlar içerik düzeni: "Alt başlıklı liste" (kullanıcı seçimi 2, 18 Ara 2026).
   Bölüm küçük ara başlıklara ayrılır (Giriş, Güvenlik…), her başlığın altında
   bir kart ve kartta satırlar. Satır: kutulu ikon, ad, tek satırlık kısa
   açıklama, sağda durum ve düğme. Uzun açıklama "Daha fazla" ile açılır; form,
   tarama sonucu gibi ek içerik satırın altına gelir. */

export function SettingGroup({ id, title, children, className = '' }: {
  id?: string
  title?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div id={id} className={`flex flex-col gap-2 ${className}`}>
      {title && <h3 className="px-1 text-xs font-medium text-muted-foreground">{title}</h3>}
      <div className="rounded-xl border bg-card text-card-foreground shadow-sm divide-y divide-border">
        {children}
      </div>
    </div>
  )
}

export type SettingTone = 'ok' | 'warn' | 'off'

const TONE_TEXT: Record<SettingTone, string> = {
  ok:   'text-green-600 dark:text-green-500',
  warn: 'text-amber-600 dark:text-amber-500',
  off:  'text-muted-foreground',
}

const TONE_BOX: Record<SettingTone, string> = {
  ok:   'bg-green-600/10 text-green-600 dark:text-green-500',
  warn: 'bg-amber-500/15 text-amber-600 dark:text-amber-500',
  off:  'bg-muted text-foreground',
}

export function SettingRow({
  id, testId, icon, title, short, long, value, tone, action, danger, children, iconTone,
}: {
  id?: string
  testId?: string
  /** IC içinden SVG yolu */
  icon: string
  title: React.ReactNode
  /** Tek satırlık kısa açıklama */
  short?: React.ReactNode
  /** "Daha fazla" ile açılan uzun açıklama (kısa açıklamanın yerine geçer) */
  long?: React.ReactNode
  /** Sağdaki durum yazısı (Açık, 3 kayıt…) */
  value?: React.ReactNode
  tone?: SettingTone
  /** İkon kutusunun rengi; verilmezse durumla aynı */
  iconTone?: SettingTone
  action?: React.ReactNode
  danger?: boolean
  /** Satırın altına gelen form / sonuç */
  children?: React.ReactNode
}) {
  const [more, setMore] = useState(false)
  const box = danger
    ? 'bg-destructive/10 text-destructive'
    : TONE_BOX[iconTone ?? (tone === 'warn' ? 'warn' : 'off')]

  return (
    <div id={id} data-testid={testId} className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={`grid size-[34px] flex-none place-items-center rounded-[10px] ${box}`}>
          <Icon d={icon} size={18} />
        </span>
        {/* Telefonda yazı en az yarı genişliği tutar; sığmayan düğmeler alt satıra iner */}
        <div className="min-w-[50%] flex-1 sm:min-w-0">
          <div className={`text-sm font-medium break-words ${danger ? 'text-destructive' : ''}`}>{title}</div>
          {(short || long) && (
            <div className="text-xs text-muted-foreground mt-0.5 max-w-[80ch]">
              {more && long ? long : short ?? long}
              {long && short && (
                <>
                  {' '}
                  <button
                    type="button"
                    onClick={() => setMore(m => !m)}
                    aria-expanded={more}
                    className="whitespace-nowrap underline underline-offset-2 hover:text-foreground"
                  >
                    {more ? 'Daha az' : 'Daha fazla'}
                  </button>
                </>
              )}
            </div>
          )}
          {/* Telefonda durum açıklamanın altında: düğme satırın sağında kalsın */}
          {value != null && action && (
            <div className={`sm:hidden mt-0.5 text-xs font-medium ${TONE_TEXT[tone ?? 'off']}`}>{value}</div>
          )}
        </div>
        {(value != null || action) && (
          <div className="ml-auto flex flex-none flex-wrap items-center justify-end gap-2">
            {value != null && (
              <span className={`text-xs font-medium whitespace-nowrap ${action ? 'hidden sm:inline' : ''} ${TONE_TEXT[tone ?? 'off']}`}>{value}</span>
            )}
            {action}
          </div>
        )}
      </div>
      {children && <div className="mt-3 sm:pl-[46px] min-w-0 flex flex-col gap-3 empty:hidden">{children}</div>}
    </div>
  )
}

/** Açık/kapalı anahtarı. Ekran okuyucu ve testler için gerçek bir
 *  checkbox (role="switch"), görünüşü anahtar. */
export function SettingSwitch({ checked, onChange, label, disabled }: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={e => onChange(e.target.checked)}
      className="relative h-5 w-9 flex-none cursor-pointer appearance-none rounded-full bg-muted-foreground/30 transition-colors checked:bg-primary disabled:cursor-not-allowed disabled:opacity-50 before:absolute before:left-0.5 before:top-0.5 before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    />
  )
}

/** Satır içi ek bilgi/sonuç kutusu (tarama sonucu, onay mesajı). */
export function SettingNote({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`text-xs text-muted-foreground bg-background rounded-lg px-3 py-2 ${className}`}>{children}</div>
  )
}

/** Onarım satırının sağındaki durum: Taranmadı / Sorun yok / N kayıt. */
export function scanStatus(
  scanned: boolean,
  found: number,
  done: number | null,
  manual = 0,
): { text: string; tone: SettingTone } {
  if (done !== null) return { text: 'Onarıldı', tone: 'ok' }
  if (!scanned) return { text: 'Taranmadı', tone: 'off' }
  if (found > 0) return { text: `${found} kayıt`, tone: 'warn' }
  if (manual > 0) return { text: `${manual} elle kontrol`, tone: 'warn' }
  return { text: 'Sorun yok', tone: 'ok' }
}
