'use client'

import { useInvestmentsView } from '@/components/layout/InvestmentsViewProvider'
import { INVESTMENTS_VIEWS, type InvestmentsView } from '@/lib/investments-view'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/Select'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow } from './SettingRow'

/* Ayarlar > Tercihler > Yatırımlar sayfası düzeni. Seçim anında uygulanır ve
   çereze yazılır; Yatırımlar sayfasındaki segment seçiciyle aynı tercihi
   paylaşır. Kısa açıklama seçili düzenin ne gösterdiğini söyler. */
export function InvestmentsViewSettings() {
  const { view, setView } = useInvestmentsView()
  const current = INVESTMENTS_VIEWS.find(v => v.key === view) ?? INVESTMENTS_VIEWS[0]

  return (
    <SettingRow
      id="ayar-yatirim-gorunumu"
      icon={IC.more}
      title="Yatırımlar sayfası düzeni"
      short={current.hint}
      long={<>
        {current.description}{' '}
        Beş düzen de aynı kolonları ve aynı tutarları gösterir; değişen yalnızca sunum. Seçim anında
        uygulanır ve bu tarayıcıda hatırlanır. Sayfanın üstündeki seçiciden de değiştirebilirsin.
      </>}
      action={
        <Select value={view} onValueChange={v => setView(v as InvestmentsView)}>
          <SelectTrigger aria-label="Yatırımlar sayfası düzeni" className="h-9 min-w-32 rounded-xl">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {INVESTMENTS_VIEWS.map(o => (
              <SelectItem key={o.key} value={o.key}>
                {o.label}{o.key === 'classic' ? ' (varsayılan)' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  )
}
