'use client'

import { useState } from 'react'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingGroup, SettingRow, SettingSwitch } from './SettingRow'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/Input'
import { SelectField } from '@/components/ui/Select'
import { usePrivacyStore } from '@/store/privacy.store'
import { pinWait, useAppLockStore } from '@/store/app-lock.store'
import { PIN_PATTERN, waitMessage } from '@/lib/app-lock'

const TIMEOUT_OPTIONS = [
  { value: '0',  label: 'Uygulamadan çıkınca hemen' },
  { value: '1',  label: '1 dakika sonra' },
  { value: '5',  label: '5 dakika sonra' },
  { value: '15', label: '15 dakika sonra' },
]

export function PrivacySettings() {
  const hideAmounts    = usePrivacyStore(s => s.hideAmounts)
  const setHideAmounts = usePrivacyStore(s => s.setHideAmounts)
  const onlineLogos    = usePrivacyStore(s => s.onlineLogos)
  const setOnlineLogos = usePrivacyStore(s => s.setOnlineLogos)

  return (
    <>
      <SettingGroup title="Ekran">
        <SettingRow
          id="ayar-tutar-gizle"
          icon={IC.eyeOff}
          title="Tutarları gizle"
          short="Tutarlar ₺••• olarak görünür"
          long="Tüm tutarlar ₺••• olarak görünür; kalabalıkta ya da ekran paylaşırken işe yarar. Üst çubuktaki göz simgesiyle de açılıp kapanır."
          value={hideAmounts ? 'Açık' : 'Kapalı'}
          tone={hideAmounts ? 'ok' : 'off'}
          action={<SettingSwitch label="Tutarları gizle" checked={hideAmounts} onChange={setHideAmounts} />}
        />
        <AppLockRow />
      </SettingGroup>

      <SettingGroup title="İnternet">
        <SettingRow
          id="ayar-logo"
          icon={IC.globe}
          title="İnternetten logo getir"
          short="Alıcı adlarıyla logo aranır"
          long="Alıcı adları logo bulmak için Clearbit/Wikidata'ya, alan adları simge için Google'a gönderilir. Kapalıyken hiçbir ad dışarı çıkmaz, baş harf gösterilir. İşlem açıklamaları hiçbir durumda gönderilmez."
          value={onlineLogos ? 'Açık' : 'Kapalı'}
          tone={onlineLogos ? 'ok' : 'off'}
          action={<SettingSwitch label="İnternetten logo getir" checked={onlineLogos} onChange={setOnlineLogos} />}
        />
      </SettingGroup>
    </>
  )
}

/** Yanlış PIN'den sonra gösterilecek yazı: bekleme başladıysa kalan süre. */
function pinError(text: string): string {
  const wait = pinWait()
  return wait > 0 ? waitMessage(wait) : text
}

function AppLockRow() {
  const pinHash       = useAppLockStore(s => s.pinHash)
  const timeoutMin    = useAppLockStore(s => s.timeoutMin)
  const setPin        = useAppLockStore(s => s.setPin)
  const clearPin      = useAppLockStore(s => s.clearPin)
  const unlock        = useAppLockStore(s => s.unlock)
  const lock          = useAppLockStore(s => s.lock)
  const setTimeoutMin = useAppLockStore(s => s.setTimeoutMin)

  const [mode, setMode]       = useState<'idle' | 'set' | 'remove'>('idle')
  const [current, setCurrent] = useState('')
  const [pin, setPinStr]      = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError]     = useState('')
  const [busy, setBusy]       = useState(false)

  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8)

  function close() {
    setMode('idle'); setCurrent(''); setPinStr(''); setConfirm(''); setError('')
  }

  async function handleSet(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (pinHash && !(await unlock(current))) { setError(pinError('Mevcut PIN hatalı.')); return }
    if (!PIN_PATTERN.test(pin)) { setError('PIN 4–8 rakam olmalı.'); return }
    if (pin !== confirm) { setError('PIN\'ler eşleşmiyor.'); return }
    setBusy(true)
    await setPin(pin)
    setBusy(false)
    close()
  }

  async function handleRemove(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const ok = await unlock(current)
    setBusy(false)
    if (!ok) { setError(pinError('PIN hatalı.')); return }
    clearPin()
    close()
  }

  return (
    <SettingRow
      id="ayar-uygulama-kilidi"
      icon={IC.lock}
      title="Uygulama kilidi (PIN)"
      short="Açılışta PIN sorulur"
      long="Açılışta ve uygulamaya geri dönüldüğünde PIN istenir. Bu cihaza özeldir ve çıkış yapınca silinir; PIN'i unutursan çıkış yapıp şifrenle girersin."
      value={pinHash ? 'Açık' : 'Kapalı'}
      tone={pinHash ? 'ok' : 'off'}
      action={mode === 'idle' && (
        <>
          {pinHash && <Button size="sm" variant="ghost" className="rounded-xl" onClick={lock}>Şimdi Kilitle</Button>}
          <Button size="sm" variant="secondary" className="rounded-xl" onClick={() => setMode('set')}>
            {pinHash ? 'Değiştir' : 'PIN Belirle'}
          </Button>
        </>
      )}
    >
      {pinHash && mode === 'idle' && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground flex-shrink-0">Kilitlenme</span>
          <SelectField
            value={String(timeoutMin)}
            onChange={e => setTimeoutMin(Number(e.target.value))}
            options={TIMEOUT_OPTIONS}
            className="flex-1 min-w-40 max-w-64 text-xs"
          />
          <button type="button" onClick={() => setMode('remove')} className="text-xs text-destructive hover:underline flex-shrink-0">
            Kilidi kaldır
          </button>
        </div>
      )}

      {mode === 'set' && (
        <form onSubmit={handleSet} className="flex flex-col gap-3 rounded-lg bg-background px-3 py-3 max-w-md">
          {pinHash && (
            <Input label="Mevcut PIN" type="password" inputMode="numeric" value={current} onChange={e => setCurrent(digits(e.target.value))} autoFocus />
          )}
          <Input label="Yeni PIN (4–8 rakam)" type="password" inputMode="numeric" value={pin} onChange={e => setPinStr(digits(e.target.value))} autoFocus={!pinHash} />
          <Input label="Yeni PIN tekrar" type="password" inputMode="numeric" value={confirm} onChange={e => setConfirm(digits(e.target.value))} />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={busy} className="rounded-xl px-4">Kaydet</Button>
            <Button type="button" size="sm" variant="secondary" className="rounded-xl" onClick={close}>İptal</Button>
          </div>
        </form>
      )}

      {mode === 'remove' && (
        <form onSubmit={handleRemove} className="flex flex-col gap-3 rounded-lg bg-background px-3 py-3 max-w-md">
          <Input label="Mevcut PIN" type="password" inputMode="numeric" value={current} onChange={e => setCurrent(digits(e.target.value))} autoFocus />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="danger" loading={busy} className="rounded-xl px-4">Kilidi Kaldır</Button>
            <Button type="button" size="sm" variant="secondary" className="rounded-xl" onClick={close}>İptal</Button>
          </div>
        </form>
      )}
    </SettingRow>
  )
}
