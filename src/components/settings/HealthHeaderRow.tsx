'use client'

import { Button } from '@/components/ui/button'
import { IC } from '@/components/layout/sidebar/icons'
import { useDataHealth } from '@/lib/data-health/useDataHealth'
import { HEALTH_CHECKS, findingId } from '@/lib/data-health/scan'
import { dismissHealthFindings, clearHealthDismissed } from '@/lib/data-health/dismiss'
import { SettingRow } from './SettingRow'

/* Veri sağlığı → "Başlıktaki işaret": arka plan taramasının bulduğu sorunlar
   hangi kontrollerde, ve bunları başlıkta gösterme / yeniden göster.
   Gizleme cihaza özeldir ve kayıtlara dokunmaz; yeni bir sorun çıkınca
   işaret geri gelir. */
export function HealthHeaderRow() {
  const { count, findings, hidden } = useDataHealth()

  const byCheck = new Map<string, number>()
  for (const f of findings) byCheck.set(f.check, (byCheck.get(f.check) ?? 0) + 1)
  const list = [...byCheck].map(([check, n]) => `${HEALTH_CHECKS[check as keyof typeof HEALTH_CHECKS].title} (${n})`).join(', ')

  const value = count > 0 ? `${count} olası sorun` : hidden > 0 ? `${hidden} gizli` : 'Sorun yok'
  const tone = count > 0 ? 'warn' as const : 'ok' as const

  return (
    <SettingRow
      id="ayar-baslik-isareti"
      testId="health-header-row"
      icon={IC.shield}
      title="Başlıktaki işaret"
      short="Uygulama arka planda tarar, sorun bulursa başlıkta gösterir"
      long="Uygulama veri her değiştiğinde taksit, iade, mükerrer işlem ve borç kontrollerini arka planda yapar; hiçbir şeyi değiştirmez. Sorun bulursa başlıkta “N sorun” işareti ve menüde Ayarlar’ın yanında sayı çıkar. Sorun olmayan bir bulguyu kontrolün listesinde “Sorun değil” ile kalıcı olarak kaldırabilirsin; bütün cihazlarında listeden, onarımdan ve bu sayıdan çıkar. “Başlıkta gösterme” ise o anki bulguların hepsini yalnız bu cihazda ve yalnız başlıktan gizler; yeni bir sorun çıkınca işaret yeniden görünür. Vadesiz döküm iadeleri, yatırım ve demo kontrolleri yalnız “Tümünü tara” ile çalışır."
      value={value}
      tone={tone}
      action={
        count > 0 ? (
          <Button
            size="sm"
            variant="secondary"
            className="rounded-xl"
            onClick={() => dismissHealthFindings(findings.map(findingId))}
          >
            Başlıkta gösterme
          </Button>
        ) : hidden > 0 ? (
          <Button size="sm" variant="secondary" className="rounded-xl" onClick={clearHealthDismissed}>
            Yeniden göster
          </Button>
        ) : undefined
      }
    >
      {findings.length > 0 && (
        <div className="text-xs text-muted-foreground bg-background rounded-lg px-3 py-2">
          Bulunanlar: {list}. Aşağıda ilgili satırda “Tara” ile ayrıntısını görebilirsin.
        </div>
      )}
    </SettingRow>
  )
}
