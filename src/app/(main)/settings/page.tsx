'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Header } from '@/components/layout/Header'
import { Button, buttonVariants } from '@/components/ui/button'
import { SettingGroup, SettingRow, SettingNote, scanStatus } from '@/components/settings/SettingRow'
import { IC } from '@/components/layout/sidebar/icons'
import { BackupManager }  from '@/components/backup/BackupManager'
import { TransactionImportModal } from '@/components/settings/TransactionImportModal'
import { WorkspaceManager } from '@/components/settings/WorkspaceManager'
import { SharingSettings } from '@/components/settings/SharingSettings'
import { AccountSettings, DeleteAccountRow } from '@/components/settings/AccountSettings'
import { PrivacySettings } from '@/components/settings/PrivacySettings'
import { InvestmentsViewSettings } from '@/components/settings/InvestmentsViewSettings'
import { FundTaxSettings } from '@/components/settings/FundTaxSettings'
import { ActivityLogCard } from '@/components/settings/ActivityLogCard'
import { ErrorLogsCard } from '@/components/settings/ErrorLogsCard'
import { InstallmentSplitRepair } from '@/components/settings/InstallmentSplitRepair'
import { RefundSignRepair } from '@/components/settings/RefundSignRepair'
import { InstallmentRegroupRepair } from '@/components/settings/InstallmentRegroupRepair'
import { InstallmentAnomalyCheck } from '@/components/settings/InstallmentAnomalyCheck'
import { BankBalanceCheck } from '@/components/settings/BankBalanceCheck'
import { HealthHeaderRow } from '@/components/settings/HealthHeaderRow'
import { NotProblemButton, NotProblemNote, useNotProblem } from '@/components/settings/HealthIgnore'
import { HEALTH_SCAN_EVENT, takeHealthScanRequest } from '@/lib/data-health/useDataHealth'
import { DuplicateTransactionRepair } from '@/components/settings/DuplicateTransactionRepair'
import { AccountRefundRepair } from '@/components/settings/AccountRefundRepair'
import { DebtPaidRepair } from '@/components/settings/DebtPaidRepair'
import { InvestmentLedgerRepair } from '@/components/settings/InvestmentLedgerRepair'
import { InvestmentSellLedgerRepair } from '@/components/settings/InvestmentSellLedgerRepair'
import { SettingsBackBar, SettingsMobileIndex, useHashSection, settingsSection, DEFAULT_SETTINGS_SECTION, type SettingsSectionId } from '@/components/settings/SettingsSectionNav'
import { ScanAllContext } from '@/components/settings/scanAll'
import { useIsMobile } from '@/lib/hooks/useIsMobile'
import { loadDemoData, clearAllData } from '@/lib/seed'
import { scanDemoData, removeDemoData, type DemoScan } from '@/lib/demo-cleanup'
import { SelectField } from '@/components/ui/Select'
import { transactionsToCsvString, downloadCsv, csvFilenameSlug } from '@/lib/utils/csv'
import { txTouchesAccount } from '@/lib/utils/calculations'
import { useTransactionStore, useCategoryStore, useAccountStore } from '@/store'
import { scanInstallmentRounding, type InstallmentRoundingScan } from '@/lib/utils/installments'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { EXPORT_RANGE_PRESETS, exportRange, exportRangeSlug, inExportRange, monthsWithData, type ExportRangePreset } from '@/lib/utils/export-range'

const ALL_ACCOUNTS = ''

export default function SettingsPage() {
  const isMobile = useIsMobile()
  const hashSection = useHashSection()
  const mobileSection = isMobile ? hashSection : null
  // Aynı anda tek bölüm görünür (kullanıcı seçimi, 18 Ara 2026). Telefonda
  // bölüm seçilmemişse yalnız liste; bilgisayarda varsayılan ilk bölüm.
  // Bölümler gizlenir ama kurulu kalır: açık formlar ve tarama sonuçları
  // bölümler arasında gidip gelince kaybolmaz.
  const section: SettingsSectionId = hashSection ?? DEFAULT_SETTINGS_SECTION
  const vis = (id: SettingsSectionId) =>
    ((isMobile ? mobileSection !== id : section !== id) ? 'hidden ' : '')
  const [demoLoading, setDemoLoading]   = useState(false)
  const [confirmDemo, setConfirmDemo]   = useState(false)
  const [clearLoading, setClearLoading] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearPhrase, setClearPhrase]   = useState('')
  const [clearError, setClearError]     = useState<string | null>(null)
  const [importOpen, setImportOpen]     = useState(false)
  const [exportAccountId, setExportAccountId] = useState<string>(ALL_ACCOUNTS)
  // Tarih aralığı: takvim yok; hazır seçenekler + "Özel" için iki ay listesi
  const [exportPreset, setExportPreset] = useState<ExportRangePreset>('all')
  const [customFrom, setCustomFrom]     = useState('')
  const [customTo, setCustomTo]         = useState('')

  const transactions = useTransactionStore(s => s.transactions)
  const categories   = useCategoryStore(s => s.categories)
  const accounts     = useAccountStore(s => s.accounts)

  // Arşiv hesapların işlemleri de dışa aktarılabilir olmalı; listede sona
  // alınıp etiketlenir.
  const exportAccounts = useMemo(
    () => [...accounts].sort((a, b) =>
      Number(a.isArchived) - Number(b.isArchived) || a.name.localeCompare(b.name, 'tr-TR'),
    ),
    [accounts],
  )

  // İşlemi olan aylar ("Özel" aralığın seçenekleri), yeniden eskiye
  const exportMonths = useMemo(() => monthsWithData(transactions.map(t => t.date)), [transactions])
  const range = exportRange(exportPreset, { from: customFrom, to: customTo })
  const rangedTxs = useMemo(
    () => (range ? transactions.filter(tx => inExportRange(tx.date, range)) : transactions),
    // range nesnesi her çizimde yeni; sınırları üzerinden hatırlanır
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, range?.from, range?.to],
  )

  function pickExportPreset(p: ExportRangePreset) {
    setExportPreset(p)
    // Özel ilk açılışta son 3 ayı (işlemi olan) önerir
    if (p === 'custom' && !customFrom && exportMonths.length > 0) {
      setCustomTo(exportMonths[0].value)
      setCustomFrom(exportMonths[Math.min(2, exportMonths.length - 1)].value)
    }
  }

  // Transferin iki bacağı da ilgili hesaba sayılır (txTouchesAccount).
  const txCountByAccount = useMemo(() => {
    const counts = new Map<string, number>()
    for (const tx of rangedTxs) {
      counts.set(tx.accountId, (counts.get(tx.accountId) ?? 0) + 1)
      if (tx.toAccountId && tx.toAccountId !== tx.accountId) {
        counts.set(tx.toAccountId, (counts.get(tx.toAccountId) ?? 0) + 1)
      }
    }
    return counts
  }, [rangedTxs])

  const exportOptions = useMemo(() => [
    { value: ALL_ACCOUNTS, label: `Tüm hesaplar (${rangedTxs.length} işlem)` },
    ...exportAccounts.map(a => ({
      value: a.id,
      label: `${a.name}${a.isArchived ? ' (arşiv)' : ''} — ${txCountByAccount.get(a.id) ?? 0} işlem`,
    })),
  ], [exportAccounts, txCountByAccount, rangedTxs.length])

  const exportCount = exportAccountId === ALL_ACCOUNTS
    ? rangedTxs.length
    : txCountByAccount.get(exportAccountId) ?? 0

  function handleExportCsv() {
    const account = exportAccountId === ALL_ACCOUNTS
      ? undefined
      : accounts.find(a => a.id === exportAccountId)
    // Seçilen hesap silinmiş/değişmişse tüm işlemlere düşmek yerine iptal et.
    if (exportAccountId !== ALL_ACCOUNTS && !account) return

    const rows = account
      ? rangedTxs.filter(tx => txTouchesAccount(tx, account.id))
      : rangedTxs
    if (rows.length === 0) return

    const csv  = transactionsToCsvString(rows, categories, accounts)
    // Aralık seçiliyse dosya adı aralığı, değilse indirme gününü taşır
    const suffix = range ? exportRangeSlug(range) : `-${new Date().toISOString().slice(0, 10)}`
    downloadCsv(
      csv,
      account ? `islemler-${csvFilenameSlug(account.name)}${suffix}.csv` : `tum-islemler${suffix}.csv`,
    )
  }

  async function handleLoadDemo() {
    setDemoLoading(true)
    try {
      await loadDemoData()
      window.location.reload()
    } catch (err) {
      console.error('[settings:load-demo]', err)
      setDemoLoading(false)
      setConfirmDemo(false)
    }
  }

  // Taksit kuruş düzeltmesi: eski yuvarlamayla (kalan ilk taksitlere dağıtılmış)
  // bölünmüş grupları bankanın kuralına (kalan tamamen 1. taksite) çevirir.
  const fixInstallmentRounding = useTransactionStore(s => s.fixInstallmentRounding)
  const [roundingRaw, setRoundingScan] = useState<InstallmentRoundingScan | null>(null)
  // "Sorun değil" denmiş gruplar listeden ve düzeltmeden düşer
  const roundingNp = useNotProblem('kurus')
  const roundingScan = roundingRaw && {
    fixes: roundingNp.visible(roundingRaw.fixes, f => f.groupId),
    unresolved: roundingNp.visible(roundingRaw.unresolved, u => u.groupId),
  }
  const roundingHidden = roundingRaw ? roundingNp.hiddenKeys([...roundingRaw.fixes, ...roundingRaw.unresolved].map(f => f.groupId)) : []
  const [roundingFixing, setRoundingFixing] = useState(false)
  const [roundingDone, setRoundingDone]   = useState<number | null>(null)

  function handleRoundingScan() {
    setRoundingDone(null)
    setRoundingScan(scanInstallmentRounding(transactions))
  }

  async function handleRoundingFix() {
    setRoundingFixing(true)
    try {
      const n = await fixInstallmentRounding(new Set(roundingHidden))
      setRoundingDone(n)
      setRoundingScan(null)
    } catch (err) {
      console.error('[settings:installment-rounding]', err)
    } finally {
      setRoundingFixing(false)
    }
  }

  const [demoScan, setDemoScan]           = useState<DemoScan | null>(null)
  const [demoScanLoading, setScanLoading] = useState(false)
  const [demoRemoving, setDemoRemoving]   = useState(false)

  async function handleDemoScan() {
    setScanLoading(true)
    try {
      setDemoScan(await scanDemoData())
    } catch (err) {
      console.error('[settings:demo-scan]', err)
    } finally {
      setScanLoading(false)
    }
  }

  async function handleDemoRemove() {
    if (!demoScan || demoScan.total === 0) return
    setDemoRemoving(true)
    try {
      await removeDemoData(demoScan)
      window.location.reload()
    } catch (err) {
      console.error('[settings:demo-remove]', err)
      setDemoRemoving(false)
    }
  }

  async function handleClearAll() {
    if (clearPhrase.trim().toLocaleUpperCase('tr-TR') !== 'SİL') return
    setClearLoading(true)
    setClearError(null)
    try {
      await clearAllData()
      window.location.reload()
    } catch (err) {
      // clearAllData silmeden ÖNCE güvenlik yedeği alır; yedek başarısızsa
      // hiçbir şey silinmeden buraya düşer — kullanıcıya nedenini göster.
      console.error('[settings:clear-all]', err)
      setClearError(err instanceof Error ? err.message : 'Silme başarısız — hiçbir veri silinmedi.')
      setClearLoading(false)
    }
  }

  const [scanTick, setScanTick] = useState(0)
  function handleScanAll() {
    setScanTick(t => t + 1)
    handleRoundingScan()
    void handleDemoScan()
  }

  // Başlıktaki "N sorun" işaretinden gelindiyse Tümünü tara kendiliğinden
  // çalışır (sayfa açılırken ya da Ayarlar zaten açıkken olayla).
  const scanAllRef = useRef(handleScanAll)
  useEffect(() => { scanAllRef.current = handleScanAll })
  useEffect(() => {
    const run = () => { if (takeHealthScanRequest()) scanAllRef.current() }
    run()
    window.addEventListener(HEALTH_SCAN_EVENT, run)
    return () => window.removeEventListener(HEALTH_SCAN_EVENT, run)
  }, [])

  const roundingStatus = scanStatus(!!roundingScan, roundingScan?.fixes.length ?? 0, roundingDone, roundingScan?.unresolved.length ?? 0)
  const demoStatus = scanStatus(!!demoScan, demoScan?.total ?? 0, null)

  const current = settingsSection(section)
  const showBody = !isMobile || mobileSection !== null

  return (
    <>
      {/* Telefonda: bölüm seçiliyse başlığın altında "Tüm ayarlar" geri satırı
          (bilgisayarda kenar çubuğunun Ayarlar katmanı gezintiyi yapar). */}
      <Header title="Ayarlar" below={mobileSection ? <SettingsBackBar id={mobileSection} /> : undefined} />

      {/* Diğer sayfalar gibi tüm genişliği kullanır (kullanıcı talebi, 18 Ara
          2026). İçerik "alt başlıklı liste" düzeninde: ara başlık + kart +
          satırlar (SettingRow; kullanıcı seçimi 2, 18 Ara 2026). */}
      <div className="p-4 lg:p-6 flex flex-col gap-5 w-full">
        {isMobile && !mobileSection && <SettingsMobileIndex />}

        {showBody && (
          <div data-testid="settings-section-head">
            <h2 className={`hidden lg:block text-xl font-semibold ${'danger' in current && current.danger ? 'text-destructive' : ''}`}>{current.label}</h2>
            <p className="text-sm text-muted-foreground lg:mt-1">{current.desc}</p>
          </div>
        )}

        <section id="hesap" className={`${vis('hesap')}flex flex-col gap-5`}>
          {/* Giriş (e-posta, şifre) · Güvenlik (iki adımlı doğrulama, diğer cihazlar) */}
          <AccountSettings />
        </section>

        <section id="gizlilik" className={`${vis('gizlilik')}flex flex-col gap-5`}>
          {/* Ekran (tutarları gizle, PIN kilidi) · İnternet (logo) */}
          <PrivacySettings />
        </section>

        <section id="tercihler" className={`${vis('tercihler')}flex flex-col gap-5`}>
          <SettingGroup title="Görünüm">
            <InvestmentsViewSettings />
          </SettingGroup>
          <SettingGroup title="Hesaplama">
            <FundTaxSettings />
          </SettingGroup>
          <SettingGroup title="Otomasyon">
            {/* Yönetim ekranı Kategoriler altında */}
            <SettingRow
              id="ayar-islem-kurallari"
              icon={IC.wand}
              title="İşlem kuralları"
              short="Açıklamaya göre kategori ve etiket önerir"
              long="Açıklamaya (ve isteğe bağlı hesap/tutara) göre işlemlere otomatik kategori, etiket ve alıcı önerir; işlem formunda ve ekstre içe aktarmada çalışır."
              action={
                <Link
                  href="/categories/rules"
                  className={`${buttonVariants({ variant: 'secondary', size: 'sm' })} rounded-xl`}
                >
                  Kuralları yönet
                </Link>
              }
            />
          </SettingGroup>
        </section>

        <section id="calisma-alanlari" className={`${vis('calisma-alanlari')}flex flex-col gap-5`}>
          <SettingGroup id="ayar-calisma-alanlari" title="Alanların">
            <WorkspaceManager />
          </SettingGroup>
          <SettingGroup title="Paylaşım">
            <SharingSettings />
          </SettingGroup>
        </section>

        <section id="veri-yonetimi" className={`${vis('veri-yonetimi')}flex flex-col gap-5`}>
          <SettingGroup title="Aktarım">
            <SettingRow
              id="ayar-ice-aktar"
              icon={IC.upload}
              title="İşlemleri içe aktar"
              short="CSV ya da Excel dökümü yükle"
              long="Banka dökümü ya da kart ekstresi yükle (CSV veya Excel .xlsx). Sütunları eşleştirip satırları gözden geçirdikten sonra içe aktarılır."
              action={
                <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)} className="rounded-xl">
                  ↑ Dosya Yükle
                </Button>
              }
            />

            {/* Export — tüm işlemler ya da tek hesap */}
            <SettingRow
              id="ayar-disa-aktar"
              icon={IC.download}
              title="İşlemleri dışa aktar"
              short="Tarih aralığı ve hesap seç, CSV dosyası"
              long={exportAccountId === ALL_ACCOUNTS
                ? 'Tüm işlemlerini ya da tek bir hesabın işlemlerini CSV dosyası olarak indir. Aralığı hazır seçeneklerden seç; başka bir aralık için "Özel"den başlangıç ve bitiş ayını seç. Excel veya başka bir uygulamada açabilirsin.'
                : 'Seçtiğin hesabın işlemleri CSV dosyası olarak iner; hesaplar arası transferlerin her iki bacağı da dahildir. Aralığı hazır seçeneklerden ya da "Özel"den seç. Excel veya başka bir uygulamada açabilirsin.'}
              value={exportCount === 0 ? 'İşlem yok' : `${exportCount} işlem`}
            >
              <div role="group" aria-label="Tarih aralığı" className="flex flex-wrap gap-1.5">
                {EXPORT_RANGE_PRESETS.map(p => (
                  <button
                    key={p.key}
                    type="button"
                    aria-pressed={exportPreset === p.key}
                    onClick={() => pickExportPreset(p.key)}
                    className={`h-8 rounded-full border px-3 text-xs font-medium transition-colors ${
                      exportPreset === p.key
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {exportPreset === 'custom' && (
                exportMonths.length === 0 ? (
                  <SettingNote>Henüz işlem yok; seçilecek ay bulunmadı.</SettingNote>
                ) : (
                  <div className="grid grid-cols-2 gap-2 max-w-xl">
                    <SelectField label="Başlangıç ayı" value={customFrom} onChange={e => setCustomFrom(e.target.value)} options={exportMonths} />
                    <SelectField label="Bitiş ayı" value={customTo} onChange={e => setCustomTo(e.target.value)} options={exportMonths} />
                  </div>
                )
              )}

              {range && (
                <div className="text-xs text-muted-foreground" data-testid="export-range-summary">
                  {formatDate(range.from)} – {formatDate(range.to)} arası
                </div>
              )}

              <div className="flex items-center gap-2 max-w-xl">
                <SelectField
                  value={exportAccountId}
                  onChange={e => setExportAccountId(e.target.value)}
                  options={exportOptions}
                  className="flex-1 min-w-0"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleExportCsv}
                  disabled={exportCount === 0}
                  className="flex-shrink-0 rounded-xl h-9"
                >
                  ↓ CSV İndir
                </Button>
              </div>
            </SettingRow>
          </SettingGroup>

          <SettingGroup id="ayar-yedekleme" title="Yedek">
            <BackupManager />
          </SettingGroup>
        </section>

        <section id="veri-sagligi" className={`${vis('veri-sagligi')}flex flex-col gap-5`}>
          <ScanAllContext.Provider value={scanTick}>
            <SettingGroup>
              <SettingRow
                id="ayar-tumunu-tara"
                icon={IC.pulse}
                title="11 kontrol"
                short="Tarama hiçbir şeyi değiştirmez; bulunanları önizleyip onarırsın"
                long="Hepsini birden tarayabilir ya da aşağıdan tek tek tarayabilirsin. Tarama hiçbir şeyi değiştirmez; onarım ayrı bir adımdır ve geri alınabilir. Borca bağlı ve çok kategorili kayıtlara otomatik dokunulmaz, “elle kontrol et” diye listelenir."
                action={
                  <Button size="sm" onClick={handleScanAll} className="rounded-xl">
                    Tümünü tara
                  </Button>
                }
              />
              <HealthHeaderRow />
            </SettingGroup>

            <SettingGroup title="Taksitler">
              {/* Taksit kuruşlarını bankayla eşitle */}
              <SettingRow
                id="ayar-onar-kurus"
                icon={IC.calc}
                title="Taksit kuruşları"
                short="Artan kuruş 1. taksite yazılır"
                long={<>
                  Bankalar artan kuruşun tamamını 1. taksite ekler (ör. 15.413 TL / 9 → 1.712,60 + 8 × 1.712,55).
                  Eski kayıtlarda kuruşlar ilk taksitlere dağıtılmıştı; bu, ekstreyle birkaç kuruş fark yaratır.
                  Toplam tutarlar değişmez, elle girdiğin özel tutarlara dokunulmaz.
                </>}
                value={roundingStatus.text}
                tone={roundingStatus.tone}
                action={
                  <Button size="sm" variant="secondary" onClick={handleRoundingScan} className="rounded-xl">
                    Tara
                  </Button>
                }
              >
                {roundingDone !== null && (
                  <SettingNote>
                    {roundingDone} taksitli işlem düzeltildi. Hemen ardından çıkan bildirimdeki “Geri al” ile birkaç saniye içinde geri alabilirsin.
                  </SettingNote>
                )}
                {roundingScan && (
                  <div className="flex flex-col gap-2 bg-background rounded-lg px-3 py-2">
                    {roundingScan.fixes.length === 0 ? (
                      <div className="text-xs text-muted-foreground">
                        {roundingScan.unresolved.length > 0
                          ? 'Otomatik düzeltilecek taksitli işlem yok.'
                          : roundingHidden.length ? 'Düzeltilecek taksitli işlem yok.' : 'Düzeltilecek taksitli işlem yok — hepsi banka kuralıyla bölünmüş.'}
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-3">
                          <div className="text-xs text-muted-foreground">
                            <span className="font-semibold text-foreground">{roundingScan.fixes.length} taksitli işlem</span>
                            {' '}({roundingScan.fixes.reduce((s, f) => s + f.changes.length, 0)} taksit satırı) düzeltilecek.
                          </div>
                          <Button
                            size="sm"
                            onClick={handleRoundingFix}
                            loading={roundingFixing}
                            className="flex-shrink-0 rounded-xl"
                          >
                            Düzelt
                          </Button>
                        </div>
                        <ul className="max-h-40 overflow-y-auto overflow-x-hidden flex flex-col gap-1 text-xs">
                          {roundingScan.fixes.map(f => {
                            const first = f.changes.find(c => c.tx.installIndex === 1)
                            return (
                              <li key={f.groupId} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                                <span className="truncate basis-full sm:basis-0 flex-1 min-w-0">{f.description || 'Taksitli işlem'}</span>
                                <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                                  {formatCurrency(f.total, f.changes[0].tx.currency)} / {f.changes[0].tx.installTotal}
                                  {first && <> · 1. taksit {formatCurrency(first.tx.amount, first.tx.currency)} → {formatCurrency(first.amount, first.tx.currency)}</>}
                                </span>
                                <NotProblemButton check="kurus" itemKey={f.groupId} />
                              </li>
                            )
                          })}
                        </ul>
                      </>
                    )}
                    {/* Borca bağlı ve çoklu paylı gruplar otomatik düzeltilmez */}
                    {roundingScan.unresolved.length > 0 && (
                      <div className="text-xs text-muted-foreground border-t border-border pt-2">
                        <span className="font-semibold text-foreground">{roundingScan.unresolved.length} taksitli işlem</span> otomatik
                        düzeltilmez; bunları açıp taksit tutarlarını elle kontrol et:
                        <ul className="mt-1 flex flex-col gap-0.5">
                          {roundingScan.unresolved.map(u => (
                            <li key={u.groupId} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                              <span className="truncate basis-full sm:basis-0 flex-1 min-w-0">· {u.description} ({u.reason})</span>
                              <NotProblemButton check="kurus" itemKey={u.groupId} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <NotProblemNote check="kurus" keys={roundingRaw ? [...roundingRaw.fixes, ...roundingRaw.unresolved].map(f => f.groupId) : []} />
                  </div>
                )}
              </SettingRow>

              {/* Taksitli bölünmüş işlemlerin kategori paylarını onar */}
              <div id="ayar-onar-pay"><InstallmentSplitRepair /></div>

              {/* Taksit grubunda işareti bozulmuş iadeler */}
              <div id="ayar-onar-iade-isaret"><RefundSignRepair /></div>

              {/* Dönem içi listeden tek çekim girilmiş taksitler */}
              <div id="ayar-onar-taksit-birlestir"><InstallmentRegroupRepair /></div>

              {/* Eksik, iki kez girilmiş ya da tutarı sapan taksitler (elle kontrol) */}
              <div id="ayar-onar-taksit-tutar"><InstallmentAnomalyCheck /></div>
            </SettingGroup>

            <SettingGroup title="İşlemler">
              {/* Son ekstre ile güncel bakiye arasındaki fark */}
              <div id="ayar-onar-banka"><BankBalanceCheck /></div>

              {/* Aynı harcamanın veriye iki kez düşmesi */}
              <div id="ayar-onar-mukerrer"><DuplicateTransactionRepair /></div>

              {/* Vadesiz dökümde gider yazılmış iadeler */}
              <div id="ayar-onar-vadesiz-iade"><AccountRefundRepair /></div>

              {/* İki cihazdan girilen borç ödemesinin toplamdan düşmesi */}
              <div id="ayar-onar-borc"><DebtPaidRepair /></div>

              {/* Demo leftovers scan & remove */}
              <SettingRow
                id="ayar-demo-kalinti"
                icon={IC.beaker}
                title="Demo kalıntıları"
                short="Geçmişte yüklenmiş demo kayıtları"
                long="Geçmişte yüklenmiş demo kayıtlarını (Garanti BBVA Vadesiz vb.) bulur; onayınla hem bu cihazdan hem buluttan kaldırır. Kendi kayıtlarına dokunmaz."
                value={demoStatus.text}
                tone={demoStatus.tone}
                action={
                  <Button size="sm" variant="secondary" onClick={handleDemoScan} loading={demoScanLoading} className="rounded-xl">
                    Tara
                  </Button>
                }
              >
                {demoScan && (
                  demoScan.total === 0 ? (
                    <SettingNote>Demo kalıntısı bulunamadı.</SettingNote>
                  ) : (
                    <div className="flex items-center justify-between gap-3 bg-background rounded-lg px-3 py-2">
                      <div className="text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">{demoScan.total} demo kaydı bulundu: </span>
                        {[
                          demoScan.accounts     && `${demoScan.accounts} hesap`,
                          demoScan.people       && `${demoScan.people} kişi`,
                          demoScan.transactions && `${demoScan.transactions} işlem`,
                          demoScan.budgets      && `${demoScan.budgets} bütçe`,
                          demoScan.debts        && `${demoScan.debts} borç`,
                          demoScan.recurring    && `${demoScan.recurring} tekrarlayan`,
                          demoScan.investments  && `${demoScan.investments} yatırım`,
                        ].filter(Boolean).join(', ')}
                      </div>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={handleDemoRemove}
                        loading={demoRemoving}
                        className="flex-shrink-0 rounded-xl"
                      >
                        Kaldır
                      </Button>
                    </div>
                  )
                )}
              </SettingRow>
            </SettingGroup>

            <SettingGroup title="Yatırımlar">
              {/* Döviz hesabına TL tutarıyla yazılmış eski yatırım kayıtları */}
              <div id="ayar-onar-doviz-yatirim"><InvestmentLedgerRepair /></div>

              {/* Alım değişince eski maliyetle kalmış satış kâr/zarar satırları */}
              <div id="ayar-onar-satis"><InvestmentSellLedgerRepair /></div>
            </SettingGroup>
          </ScanAllContext.Provider>
        </section>

        <section id="gecmis" className={`${vis('gecmis')}flex flex-col gap-5`}>
          <SettingGroup>
            {/* İşlem kaydı — son 90 günün eylemleri, geri alınabilir (0030) */}
            <div id="ayar-islem-kaydi"><ActivityLogCard /></div>
            {/* Hata kayıtları — son 30 gün, kullanıcının kendi kayıtları (0027) */}
            <div id="ayar-hata-kayitlari"><ErrorLogsCard /></div>
          </SettingGroup>
        </section>

        <section id="tehlikeli" className={`${vis('tehlikeli')}flex flex-col gap-5`}>
          <SettingGroup title="Örnek veri">
            <SettingRow
              id="ayar-demo-yukle"
              icon={IC.beaker}
              title="Demo veri yükle"
              short="6 aylık örnek veri yükler"
              long="6 aylık örnek işlem, hesap, bütçe ve borç yükler (Ocak–Haziran 2026). Sonradan Veri sağlığı → Demo kalıntıları ile kaldırabilirsin."
              action={confirmDemo ? (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setConfirmDemo(false)} className="rounded-xl">
                    İptal
                  </Button>
                  <Button size="sm" onClick={handleLoadDemo} loading={demoLoading} className="rounded-xl">
                    Evet, Yükle
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => setConfirmDemo(true)} className="rounded-xl">
                  Yükle
                </Button>
              )}
            />
          </SettingGroup>

          <SettingGroup title="Kalıcı silme">
            {/* Clear all — yazılı onay ister; silmeden önce otomatik güvenlik yedeği alınır */}
            <SettingRow
              id="ayar-tum-veriyi-sil"
              icon={IC.trash}
              danger
              title="Tüm veriyi sil"
              short="Hesap, işlem, bütçe ve borçlar silinir"
              long="Tüm hesap, işlem, bütçe ve borçları, ekstre taslaklarını ve işlem geçmişini kalıcı olarak siler. Kategoriler ve aileyle paylaştığın alanların kayıtları korunur. Silmeden önce buluta otomatik güvenlik yedeği alınır."
              action={!confirmClear && (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => { setConfirmClear(true); setClearPhrase(''); setClearError(null) }}
                  className="rounded-xl"
                >
                  Sıfırla
                </Button>
              )}
            >
              {confirmClear && (
                <div className="bg-background rounded-lg px-3 py-3">
                  <div className="text-xs text-muted-foreground mb-2">
                    Onaylamak için <span className="font-mono font-bold text-destructive">SİL</span> yaz:
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      autoFocus
                      aria-label="Onay ifadesi"
                      value={clearPhrase}
                      onChange={e => setClearPhrase(e.target.value)}
                      placeholder="SİL"
                      className="w-24 border border-border px-2 py-1.5 text-sm bg-card text-foreground focus:border-destructive outline-none rounded-lg font-mono"
                    />
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={handleClearAll}
                      loading={clearLoading}
                      disabled={clearPhrase.trim().toLocaleUpperCase('tr-TR') !== 'SİL'}
                      className="rounded-xl"
                    >
                      Kalıcı Olarak Sil
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => { setConfirmClear(false); setClearPhrase(''); setClearError(null) }} className="rounded-xl">
                      İptal
                    </Button>
                  </div>
                  {clearError && (
                    <div className="mt-2 text-xs text-destructive">
                      {clearError} — hiçbir veri silinmedi.
                    </div>
                  )}
                </div>
              )}
            </SettingRow>

            {/* Hesabı sil — hesap ve buluttaki tüm veri */}
            <DeleteAccountRow />
          </SettingGroup>
        </section>

        <section id="uygulama" className={`${vis('uygulama')}flex flex-col gap-5`}>
          <SettingGroup>
            <SettingRow
              icon={IC.info}
              title={<>FINTRACK<span className="text-primary">.</span>OS</>}
              short="Kişisel bütçe ve finans takip platformu"
              long="Açık uygulama yeni sürümü öne geldiğinde kendiliğinden alır; elle güncellemen gerekmez."
              value="Sürüm 1.0"
            />
            <SettingRow
              icon={IC.database}
              title="Verinin yeri"
              short="Bu cihaz ve bulut"
              long="Veri bu cihazda (IndexedDB) saklanır, hesabınla buluta eşitlenir. İnternet yokken de çalışırsın; bağlantı gelince değişiklikler gönderilir."
              value="Cihaz + bulut"
            />
          </SettingGroup>
        </section>

      </div>

      <TransactionImportModal open={importOpen} onClose={() => setImportOpen(false)} />
    </>
  )
}
