'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { collectReminders, currentSubscription, disablePush, enablePush, pushSupport, sendTestPush, type PushSupport } from '@/lib/push/client'
import { formatDate } from '@/lib/utils/date'

/** Ayarlar → Bildirimler: bu cihazda telefon bildirimini aç/kapat, deneme gönder
 *  ve önümüzdeki hatırlatmaları göster. */
export function PushSettings() {
  const [support, setSupport] = useState<PushSupport | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  useEffect(() => {
    // Tarayıcı yeteneği yalnız istemcide okunur (sunucu çiziminde null kalır)
    let alive = true
    void (async () => {
      const s = pushSupport()
      const sub = s === 'ok' ? await currentSubscription().catch(() => null) : null
      if (!alive) return
      setSupport(s)
      setEnabled(!!sub)
    })()
    return () => { alive = false }
  }, [])

  async function run(action: () => Promise<void>, ok: string, next?: boolean) {
    setBusy(true); setMessage(null)
    try {
      await action()
      if (next !== undefined) setEnabled(next)
      setMessage({ tone: 'ok', text: ok })
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Bir şey ters gitti.' })
    } finally {
      setBusy(false)
    }
  }

  const upcoming = enabled ? collectReminders().slice(0, 5) : []

  return (
    <Card data-testid="push-settings">
      <CardContent>
        <div className="text-xs font-medium text-muted-foreground mb-4">Bildirimler</div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-semibold">Telefon bildirimleri</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              Kart son ödeme günü (2 gün önce ve o gün), tekrarlayan ödemeler, onay bekleyen işlemler ve vade
              sonları için her sabah 09.00’da bildirim gelir. Uygulama kapalıyken de çalışır.
            </div>
          </div>
          {support === 'ok' && (
            enabled ? (
              <Button size="sm" variant="secondary" disabled={busy} className="flex-shrink-0 rounded-xl px-4 h-9"
                onClick={() => run(disablePush, 'Bu cihazda bildirimler kapatıldı.', false)}>
                Kapat
              </Button>
            ) : (
              <Button size="sm" disabled={busy} className="flex-shrink-0 rounded-xl px-4 h-9"
                onClick={() => run(enablePush, 'Bildirimler açıldı.', true)}>
                Bu cihazda aç
              </Button>
            )
          )}
        </div>

        {support && support !== 'ok' && (
          <div className="mt-3 text-xs text-muted-foreground bg-background rounded-lg px-3 py-2" data-testid="push-unavailable">
            {support === 'ios-needs-install'
              ? 'iPhone’da bildirim için önce uygulamayı ana ekrana ekle: Safari’de Paylaş → Ana Ekrana Ekle. Sonra oradan açıp bu ayarı aç.'
              : support === 'not-configured'
                ? 'Bildirim sunucusu henüz ayarlanmadı. Kurulum tamamlanınca bu düğme açılacak.'
                : 'Bu tarayıcı bildirimleri desteklemiyor.'}
          </div>
        )}

        {enabled && (
          <div className="mt-3 flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs font-medium text-muted-foreground">Sıradaki hatırlatmalar</div>
              <button type="button" disabled={busy} className="text-xs font-medium text-primary hover:underline"
                onClick={() => run(sendTestPush, 'Deneme bildirimi gönderildi. Birkaç saniye içinde gelir.')}>
                Deneme gönder
              </button>
            </div>
            {upcoming.length === 0
              ? <div className="text-xs text-muted-foreground">Önümüzdeki 5 haftada hatırlatılacak bir şey yok.</div>
              : upcoming.map(r => (
                <div key={`${r.key}:${r.fireDate}`} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">{r.title}</span>
                  <span className="flex-shrink-0 text-xs text-muted-foreground tabular-nums">{formatDate(r.fireDate, 'd MMM')}</span>
                </div>
              ))}
          </div>
        )}

        {message && (
          <div className={`mt-3 text-xs rounded-lg px-3 py-2 ${message.tone === 'ok' ? 'text-muted-foreground bg-background' : 'text-destructive bg-destructive/10'}`}>
            {message.text}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
