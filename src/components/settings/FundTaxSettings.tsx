'use client'

import { useEffect, useMemo, useState } from 'react'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow, SettingSwitch } from './SettingRow'
import { useInvestmentStore, useSettingsStore } from '@/store'
import { isTefasAsset, tefasAsset, tefasCodesIn } from '@/lib/tefas'
import { formatCurrency } from '@/lib/utils/currency'
import { useFundTaxConfig } from '@/store/settings.store'
import { holdingTax } from '@/lib/utils/fund-tax'

/* Ayarlar > TEFAS Fon Stopajı ───────────────────────────────────────────────
   TEFAS'ın yayınladığı birim pay değeri BRÜTTÜR; stopaj payın geri alımında
   (satış) kâr üzerinden kesilir. Bu kart iki şeyi birden sürer:
     • Yatırımlar özetindeki "Net (stopaj sonrası)" satırı
     • Yeni satışlarda otomatik yazılan "… Satış Stopajı" gider kaydı
   Oranı UYGULAMA BİLMEZ, kullanıcı girer: yürürlükteki oran fon türüne ve
   tarihe göre değişir, bazı fonlarda istisna vardır. Kapalıyken hiçbir tutar
   etkilenmez. Tercih bu tarayıcıda saklanır (includeFundGain ile aynı yer). */

/** "0,5" / "0.5" → 0.5; boş → null. Geçersizse 0. Aralık (0–100) store'da
 *  kırpılır (clampRate). */
function parseRateInput(v: string): number | null {
  const t = v.trim().replace(',', '.')
  if (t === '') return null
  return parseFloat(t) || 0
}

/** Oran alanı — boş bırakılınca fon varsayılan orana döner. Yazılırken alan
 *  kullanıcının metnini korur (taslak): "0" yazınca alan boşalıp "0,5" → 5
 *  olmasın; değer her tuşta kaydedilir, odak gidince store'daki değer görünür.
 *  type="text" + inputMode="decimal": Türkçe klavyedeki virgül de kabul edilir. */
function RateInput({ value, placeholder, onChange, label }: {
  value: string
  placeholder: string
  onChange: (v: string) => void
  label: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className="relative w-[92px] flex-shrink-0">
      <input
        type="text"
        inputMode="decimal"
        value={draft ?? value}
        placeholder={placeholder}
        aria-label={label}
        onChange={e => {
          const v = e.target.value
          if (!/^\d*[.,]?\d*$/.test(v.trim())) return
          setDraft(v)
          onChange(v)
        }}
        onBlur={() => setDraft(null)}
        className="h-8 w-full rounded-lg border border-input bg-background dark:bg-muted pl-2.5 pr-6 text-sm tabular-nums transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">%</span>
    </div>
  )
}

export function FundTaxSettings() {
  const enabled       = useSettingsStore(s => s.fundTaxEnabled)
  const setEnabled    = useSettingsStore(s => s.setFundTaxEnabled)
  const defaultRate   = useSettingsStore(s => s.fundTaxDefaultRate)
  const setDefault    = useSettingsStore(s => s.setFundTaxDefaultRate)
  const rates         = useSettingsStore(s => s.fundTaxRates)
  const setRate       = useSettingsStore(s => s.setFundTaxRate)
  const cfg           = useFundTaxConfig()

  const load         = useInvestmentStore(s => s.load)
  const transactions = useInvestmentStore(s => s.transactions)
  const fundPrices   = useInvestmentStore(s => s.fundPrices)
  const getHoldings  = useInvestmentStore(s => s.getHoldings)

  // Ayarlar sayfasına doğrudan girildiyse yatırımlar henüz yüklenmemiş olabilir;
  // fon listesi boş görünmesin diye bir kez yüklenir (salt okuma).
  useEffect(() => {
    if (!transactions.length) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Portföydeki fonlar — açık pozisyonu olmayanlar da listelenir ki tamamen
  // satılmış bir fonun oranı elle korunabilsin.
  const codes = useMemo(
    () => tefasCodesIn(transactions.map(t => t.asset)).sort((a, b) => a.localeCompare(b, 'tr-TR')),
    [transactions],
  )

  // Fon pozisyonları — oran satırlarının yanındaki karşılık tutarları için.
  const fundHoldings = getHoldings().filter(h => isTefasAsset(h.asset))
  const totalTax = fundHoldings.reduce((s, h) => s + holdingTax(h, cfg), 0)

  const noRate = enabled && defaultRate === 0 && Object.keys(rates).length === 0

  return (
    <>
      <SettingRow
        id="ayar-fon-stopaji"
        icon={IC.calc}
        title="Fon stopajını hesapla"
        short="Fon satışında kârdan stopaj düşülür"
        long={<>
          TEFAS&apos;ın yayınladığı birim pay değeri brüttür: stopaj payı sattığında kâr üzerinden kesilir.
          Bu ayar açıkken Yatırımlar özetine &quot;Net (stopaj sonrası)&quot; satırı eklenir ve yeni fon
          satışlarında kârdan hesaplanan kesinti &quot;… Satış Stopajı&quot; adıyla Vergi kategorisine gider
          olarak yazılır. Geçmiş kayıtlara dokunulmaz.
        </>}
        value={enabled ? 'Açık' : 'Kapalı'}
        tone={enabled ? 'ok' : 'off'}
        action={<SettingSwitch label="Stopajı hesapla" checked={enabled} onChange={setEnabled} />}
      >
        {noRate && (
          <div className="text-xs text-amber-600 dark:text-amber-500">
            Oran girilmedi: stopaj %0 hesaplanıyor, yani hiçbir tutar değişmiyor. Fonunun tabi olduğu güncel oranı yaz.
          </div>
        )}
      </SettingRow>

      <SettingRow
        icon={IC.receipt}
        title="Varsayılan stopaj oranı"
        short="Fon bazında oran girilmemiş fonlara uygulanır"
        long="Fon bazında oran girilmemiş tüm fonlara bu oran uygulanır. Oran bilgisi uygulamaya gömülü değildir ve otomatik güncellenmez; yürürlükteki oranı kendin doğrula. Satış kesintisi oran o anda neyse ona göre yazılır, sonradan oranı değiştirmek eski kayıtları güncellemez."
        value={totalTax > 0 && enabled ? <span className="tabular-nums">Karşılık {formatCurrency(totalTax)}</span> : undefined}
        action={
          <div className={enabled ? '' : 'opacity-50 pointer-events-none'}>
            <RateInput
              label="Varsayılan stopaj oranı"
              value={defaultRate ? String(defaultRate) : ''}
              placeholder="0"
              onChange={v => setDefault(parseRateInput(v) ?? 0)}
            />
          </div>
        }
      />

      {codes.length > 0 && (
        <SettingRow
          icon={IC.investments}
          title="Fon bazında oran"
          short={`${codes.length} fon · boş bırakılırsa varsayılan kullanılır`}
          long="Boş bırakılırsa varsayılan oran kullanılır, 0 yazmak istisna demektir. Hesap fon bazındadır: zarardaki bir fon, kârdaki fonun matrahını düşürmez."
        >
          <div className={`flex flex-col gap-1.5 ${enabled ? '' : 'opacity-50 pointer-events-none'}`}>
            {codes.map(code => {
              const h = fundHoldings.find(x => x.asset === tefasAsset(code))
              const own = rates[code]
              const tax = h ? holdingTax(h, cfg) : 0
              return (
                <div key={code} className="flex items-center gap-3 py-1">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-foreground truncate">
                      {code}
                      {fundPrices[code]?.name && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {fundPrices[code].name}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {h && h.pnl > 0
                        ? `Gerçekleşmemiş kâr ${formatCurrency(h.pnl)} · karşılık ${formatCurrency(tax)}`
                        : h
                          ? 'Kâr yok, stopaj hesaplanmaz'
                          : 'Açık pozisyon yok'}
                    </div>
                  </div>
                  <RateInput
                    label={`${code} stopaj oranı`}
                    value={own === undefined ? '' : String(own)}
                    placeholder={String(defaultRate)}
                    onChange={v => setRate(code, parseRateInput(v))}
                  />
                </div>
              )
            })}
          </div>
        </SettingRow>
      )}
    </>
  )
}
