'use client'

import { useMemo, useState } from 'react'
import { IconAlertTriangle, IconChevronRight, IconDots, IconSearch } from '@tabler/icons-react'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import { cn } from '@/lib/utils'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { foldText } from '@/lib/auto-category'
import { usePeopleStore } from '@/store'
import type { Category, Person } from '@/types'
import { optionDisplayOrder, type PlanRow, type RowKind, type RowOption, type RowStatus } from '@/lib/statement-import/classify'
import { chosenIndex, rowTitle, selectedOption, sourceName, type RowChoices, type RowEdit } from '@/lib/statement-import/commit'
import { RefundLinkPicker, refundLinkable, refundLinkSelection } from './RefundLinkPicker'

/* ── Önizleme listesi ────────────────────────────────────────────────────────
   Hiyerarşi: (Sorun) → Kontrol et → Girilecek → Zaten sistemde → Kayda girmez.
   Dikkat isteyenler açık ve en üstte; sorunsuzlar kapalı başlar. Geniş ekranda
   tablo: Tarih | Açıklama | Alıcı | Kategori | Karar | Tutar | ⋯; telefonda
   alıcı ve kategori başlığın altına, karar onun altına iner. Önerisi olan satıra
   önerilen karar baştan uygulanır ("otomatik"); karar sütununda seçili karar ve
   "Değiştir" durur, seçenekler satırın altında düğme olarak açılır (tek tık).
   Önerisi olmayan satırın seçenekleri baştan açıktır. Satıra ya da ⋯'e tıklamak
   ayrıntı penceresini açar; "İade, alıma bağla" seçilince aday alımlar satırın
   altında açılır. */

export const STATUS_META: Record<'error' | RowStatus, { label: string; dot: string; hint: string }> = {
  error:  { label: 'Sorun',          dot: 'bg-destructive',       hint: 'Bunlar çözülmeden kayıt yapılmaz.' },
  review: { label: 'Kontrol et',     dot: 'bg-orange-600',        hint: 'Önerilen kararlar uygulandı; yanlış olanı değiştir' },
  new:    { label: 'Girilecek',      dot: 'bg-green-600',         hint: 'Geçmiş kayıtlarından öğrenilen alıcı ve kategoriyle' },
  exists: { label: 'Zaten sistemde', dot: 'bg-muted-foreground/60', hint: 'Tekrar girilmeyecek' },
  info:   { label: 'Kayda girmez',   dot: 'bg-sky-500',           hint: 'Bonus, hesap içi aktarım ve takip dışı hareketler' },
}

/** Yüklenmiş (onaylanmış) ekstrede bölümler olmuş olanı anlatır */
const COMMITTED_META: Partial<Record<RowStatus, { label: string; hint: string }>> = {
  review: { label: 'Karar verilenler', hint: 'Bu satırlarda verdiğin kararlar; değiştirip kaydedebilirsin' },
  new:    { label: 'Otomatik girilenler', hint: 'Karar gerekmeden girilenler (sonradan “Girme” dediklerin dahil)' },
  exists: { label: 'Zaten sistemdeydi', hint: 'Yüklediğin gün sistemde vardı' },
}

const ORDER: RowStatus[] = ['review', 'new', 'exists', 'info']

const SUBGROUPS: Partial<Record<RowStatus, [string, (r: PlanRow) => boolean][]>> = {
  new: [
    ['Harcamalar', r => r.kind === 'purchase'],
    ['Yeni taksitli alımlar', r => r.kind === 'installment-new'],
    ['Faiz ve ücretler', r => r.kind === 'fee'],
    ['Gelirler', r => r.kind === 'income'],
    ['Faiz ve stopaj', r => r.kind === 'interest' || r.kind === 'tax'],
    ['Transferler ve kart ödemeleri', r => r.kind === 'transfer-out' || r.kind === 'transfer-in'],
    ['Diğer', () => true],
  ],
  exists: [
    ['Tek çekim ve iadeler', r => r.kind === 'purchase' || r.kind === 'refund' || r.kind === 'fee'],
    ['Taksitler', r => r.kind === 'installment' || r.kind === 'lump'],
    ['Açılış bakiyesindeki taksitler', r => r.kind === 'opening'],
    ['Ödemeler', r => r.kind === 'payment'],
    ['Önceki kararla girilmeyenler', () => true],
  ],
}

const KIND_TAG: Partial<Record<RowKind, (r: PlanRow) => string>> = {
  'installment-new': r => `${r.installment!.count} taksit`,
  'installment-missing': r => `Taksit ${r.installment!.index}/${r.installment!.count}`,
  'installment-lump-dup': r => `Taksit ${r.installment!.index}/${r.installment!.count} · tek çekim duruyor`,
  installment: r => (r.installment ? `Taksit ${r.installment.index}/${r.installment.count}` : 'Taksit'),
  opening: r => `Taksit ${r.installment!.index}/${r.installment!.count} · açılış bakiyesinde`,
  lump: r => `Taksit ${r.installment!.index}/${r.installment!.count} · tek kayıt`,
  'amount-diff': r => `Taksit ${r.installment!.index}/${r.installment!.count}`,
  fee: () => 'Faiz/ücret',
  payment: () => 'Kart ödemesi',
  internal: () => 'Hesap içi',
  investment: () => 'Yatırım',
}

const sumMinor = (list: PlanRow[]) => list.reduce((t, r) => t + Math.round((r.amount ?? 0) * 100), 0) / 100

/** Kart ekstresinde harcama olağan durumdur: harcama düz, alacak yeşil "+". */
/** Kayda girecek tutar bankanınkinden farklıysa (elle düzeltildi ya da "Tek iade
 *  olarak gir": toplam) işaretsiz tutar; değilse undefined */
function recordedAmount(row: PlanRow, opt: RowOption | undefined, edit: RowEdit | undefined): number | undefined {
  const a = opt?.actions.find(x => x.type === 'create')
  if (a?.type !== 'create' || a.draft.installments || row.amount === null) return undefined
  const v = edit?.amount ?? Math.abs(a.draft.amount)
  return Math.round(v * 100) === Math.round(Math.abs(row.amount) * 100) ? undefined : v
}

function Amount({ row, quiet, recorded }: { row: PlanRow; quiet?: boolean; recorded?: number }) {
  if (row.amount === null) {
    return <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">bonus {row.bonus! > 0 ? '+' : '−'}{formatCurrency(Math.abs(row.bonus!))}</span>
  }
  const credit = row.amount < 0
  return (
    <div className="text-right whitespace-nowrap">
      <div className={cn('text-sm tabular-nums', quiet ? 'font-medium text-muted-foreground' : 'font-semibold', credit && 'text-green-600')}>
        {credit ? '+' : ''}{formatCurrency(Math.abs(row.amount))}
      </div>
      {row.installment && row.installment.count > 1 && row.installment.total > 0 && (
        <div className="text-xs text-muted-foreground tabular-nums" title={`Alımın toplam tutarı (${row.installment.count} taksit)`}>
          toplam {credit ? '+' : ''}{formatCurrency(row.installment.total)}
        </div>
      )}
      {recorded !== undefined && <div className="text-xs font-medium text-primary tabular-nums" title="Kayda bu tutarla girer">kayıt {credit ? '+' : ''}{formatCurrency(recorded)}</div>}
      {row.foreign && <div className="text-xs text-muted-foreground tabular-nums">{row.foreign.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} {row.foreign.currency}</div>}
    </div>
  )
}

const Dot = () => <span className="text-muted-foreground/50">·</span>


interface ListProps {
  rows: PlanRow[]
  blockers: string[]
  /** Geçerli kararlar (önerilenle doldurulanlar dahil) */
  choices: RowChoices
  /** Önerilen kararla otomatik doldurulan satırlar */
  autoKeys: ReadonlySet<string>
  edits: Record<string, RowEdit>
  categories: Category[]
  problems: { rowKey: string; message: string }[]
  query: string
  onQuery: (q: string) => void
  onChoose: (key: string, index: number) => void
  onOpen: (key: string) => void
  openKey: string | null
  /** Satırın düzenlemesi (iade satırında bağlanacak alımın seçimi) */
  onEdit: (key: string, patch: RowEdit) => void
  /** Kapalı bölümler (ilerleme listesinden atlarken açılabilsin diye yukarıda tutulur) */
  closed: Record<string, boolean>
  onToggleSection: (s: RowStatus, open?: boolean) => void
  /** Kısa süre vurgulanan satır (ilerleme listesinden gelindi) */
  highlightKey: string | null
  /** Yüklenmiş ekstre: liste ilk yüklemedeki haliyle, verilen kararlarla */
  committed?: boolean
  /** Toplu düzenleme: seçim modunda satıra dokunmak onu seçer */
  selecting?: boolean
  selectedKeys?: ReadonlySet<string>
  onSelect?: (keys: string[], on: boolean) => void
  onStartSelecting?: () => void
}

function SelectBox({ checked, partial }: { checked: boolean; partial?: boolean }) {
  return (
    <span aria-hidden="true" className={cn(
      'inline-flex size-4 flex-shrink-0 items-center justify-center rounded border text-xs leading-none',
      checked || partial ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/50 bg-background',
    )}>{checked ? '✓' : partial ? '–' : ''}</span>
  )
}

export function PreviewList(props: ListProps) {
  const { rows, blockers, choices, edits, categories, problems, query, onQuery } = props
  const closed = props.closed
  const people = usePeopleStore(st => st.people)
  /** Kararının seçenekleri açık satır ("Değiştir") */
  const [changing, setChanging] = useState<string | null>(null)
  const personById = useMemo(() => new Map(people.map(p => [p.id, p])), [people])
  const catById = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])

  const catPath = (id?: string) => {
    const parts: string[] = []
    let c = id ? catById.get(id) : undefined
    for (let i = 0; c && i < 4; i++) { parts.unshift(c.name); c = c.parentId ? catById.get(c.parentId) : undefined }
    return parts.join(' › ') || undefined
  }

  const problemByKey = useMemo(() => new Map(problems.filter(p => p.message !== 'Karar verilmedi').map(p => [p.rowKey, p.message])), [problems])
  const q = foldText(query)
  const visible = (r: PlanRow) => !q || foldText([r.title, r.raw, r.recipientName ?? '', catPath(r.categoryId) ?? '', r.amount !== null ? Math.abs(r.amount).toFixed(2).replace('.', ',') : ''].join(' ')).includes(q)

  const byStatus = (s: RowStatus) => rows.filter(r => r.status === s)
  const pendingReview = rows.filter(r => r.status === 'review' && chosenIndex(r, choices) === null).length
  const autoCount = props.committed ? 0 : rows.filter(r => r.status === 'review' && props.autoKeys.has(r.key)).length
  const meta = (s: RowStatus) => ({ ...STATUS_META[s], ...(props.committed ? COMMITTED_META[s] : undefined) })
  // Yüklenmiş ekstrede "Girme" denen satırlar (karar ya da otomatik satırda)
  const skippedCount = props.committed
    ? rows.filter(r => (r.status === 'review' || r.status === 'new') && r.options[selectedOption(r, choices) ?? -1]?.actions.length === 0).length
    : 0

  function jump(s: RowStatus) {
    props.onToggleSection(s, true)
    requestAnimationFrame(() => document.getElementById(`stmt-sec-${s}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // ── Hücreler: alıcı (avatar), kategori (ikon), ek bilgi ──
  const noParty = (r: PlanRow) => r.kind === 'bonus' || r.kind === 'payment' || r.kind === 'transfer-in' || r.kind === 'transfer-out'

  const recipientCell = (r: PlanRow): React.ReactNode => {
    if (noParty(r)) return null
    const edit = edits[r.key]
    const pickedExisting = edit?.recipientId !== undefined
    // Seçili kararın gireceği kayıt ("“X” ile gir" seçildiyse alıcı X olur)
    const si = selectedOption(r, choices)
    const creates = si !== null ? r.options[si]?.actions.filter(a => a.type === 'create') ?? [] : []
    const draft = creates.length === 1 && creates[0].type === 'create' ? creates[0].draft : undefined
    const person: Person | undefined = pickedExisting
      ? (edit.recipientId ? personById.get(edit.recipientId) : undefined)
      : draft
        ? (!draft.newRecipient && draft.recipientId ? personById.get(draft.recipientId) : undefined)
        : (r.recipientId ? personById.get(r.recipientId) : undefined)
    const newName = pickedExisting ? undefined
      : edit?.newRecipient !== undefined ? edit.newRecipient
      : draft ? draft.newRecipient
      : r.newRecipient ? r.recipientName : undefined
    if (person) return <span className="inline-flex items-center gap-1.5 min-w-0"><PersonAvatar person={person} size="xs" /><span className="truncate">{person.name}</span></span>
    if (newName) {
      return (
        <span className="inline-flex items-center gap-1.5 min-w-0 text-primary font-medium" title="Yeni alıcı · onayda oluşturulur">
          <PersonAvatar person={{ name: newName, role: 'recipient' }} size="xs" />
          <span className="truncate">+ {newName}</span>
        </span>
      )
    }
    return null
  }

  const categoryCell = (r: PlanRow): React.ReactNode => {
    if (noParty(r)) return null
    const edit = edits[r.key]
    if (edit?.categorySplits && edit.categorySplits.length > 1) {
      const names = edit.categorySplits.map(x => catById.get(x.categoryId)?.name).filter(Boolean).join(', ')
      return (
        <span className="inline-flex items-center gap-1.5 min-w-0" title={names}>
          <span className="flex items-center">
            {edit.categorySplits.slice(0, 3).map((x, i) => {
              const c = catById.get(x.categoryId)
              return c ? <span key={`${x.categoryId}-${i}`} className={cn('flex', i > 0 && '-ml-1')}><CategoryIcon icon={c.icon} color={c.color} size={10} /></span> : null
            })}
          </span>
          <span className="truncate">{edit.categorySplits.length} kategori</span>
        </span>
      )
    }
    const cat = catById.get(edit?.categoryId ?? r.categoryId ?? '')
    if (!cat) {
      // "Girme" gibi kayıt oluşturmayan bir karar seçildiyse kategori gerekmez;
      // turuncu "Seçin" eksik iş varmış gibi gösteriyordu.
      const si = selectedOption(r, choices)
      if (si !== null && !r.options[si]?.actions.some(a => a.type === 'create')) return null
      return r.status === 'review' || r.status === 'new' ? <span className="text-orange-600">Seç</span> : null
    }
    const guess = r.categoryGuess && !edit?.categoryId
    return (
      <span className="inline-flex items-center gap-1.5 min-w-0" title={guess ? `${catPath(cat.id)} — tahmin; gerekçesi satırın ayrıntısında` : catPath(cat.id)}>
        <CategoryIcon icon={cat.icon} color={cat.color} size={10} />
        <span className={cn('truncate', guess && 'border-b border-dashed border-muted-foreground/60')}>{cat.name}</span>
      </span>
    )
  }

  /** Başlığın altındaki küçük bilgi: taksit, not, onaylanacak */
  const extraLine = (r: PlanRow) => {
    const bits: React.ReactNode[] = []
    const tag = KIND_TAG[r.kind]?.(r)
    if (tag) bits.push(<span key="t" className="whitespace-nowrap">{tag}</span>)
    if (r.note) bits.push(<span key="n" className="whitespace-nowrap">{r.note}</span>)
    if (r.sideEffects.some(a => a.type === 'patch' && a.patch.approvalStatus === 'approved')) bits.push(<span key="a" className="text-green-600 whitespace-nowrap">onaylanacak</span>)
    return bits.length ? bits.flatMap((b, i) => (i ? [<Dot key={`d${i}`} />, b] : [b])) : null
  }

  // ── Karar: seçili karar + "Değiştir"; seçenekler satırın altında düğme olarak ──
  // "Zaten var" / "Bilgi" satırlarında da gösterilir: oralarda da bir karar
  // (ör. "Sistemden sil") seçilebilir, ama seçili karar kullanıcının değil
  // sistemin varsayılanı olabilir → selectedOption (kullanıcı talebi, 12 Ara 2026).
  const decision = (r: PlanRow) => {
    const sel = r.status === 'review' ? chosenIndex(r, choices) : selectedOption(r, choices)
    if (sel === null && r.status === 'review') {
      return <span className="text-xs font-medium text-orange-700 dark:text-orange-400" title={r.issue}>Karar bekliyor</span>
    }
    const open = changing === r.key
    // Karar gerektirmeyen satır (bilgi / zaten var) "Karar bekliyor" görünmez
    const label = sel !== null ? r.options[sel].label : r.status === 'info' ? 'Kayda girmez' : 'Zaten var'
    return (
      <div className="flex items-center gap-1.5 min-w-0 text-xs">
        <span className="truncate font-medium" title={label}>{label}</span>
        {props.autoKeys.has(r.key) && (
          <span className="flex-shrink-0 rounded-full bg-primary/10 px-1.5 py-px text-xs font-semibold text-primary" title="Önerilen karar otomatik uygulandı">otomatik</span>
        )}
        {r.options.length > 1 && (
          <button type="button" aria-expanded={open} aria-label={`${r.title} kararını değiştir`}
            onClick={() => setChanging(open ? null : r.key)}
            className="flex-shrink-0 rounded px-1 text-primary hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {open ? 'Kapat' : 'Değiştir'}
          </button>
        )}
      </div>
    )
  }

  /** Kararın seçenekleri: önerisi olmayan satırda baştan, ötekilerde "Değiştir"le açık */
  const decisionOptions = (r: PlanRow) => {
    const sel = r.status === 'review' ? chosenIndex(r, choices) : selectedOption(r, choices)
    if (r.status !== 'review') return changing === r.key ? optionButtons(r, sel) : null
    if (sel !== null && changing !== r.key) return null
    return optionButtons(r, sel)
  }

  const optionButtons = (r: PlanRow, sel: number | null) => {
    return (
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${r.title} için karar`}>
        {optionDisplayOrder(r.options).map(i => {
          const o = r.options[i]
          const on = sel === i
          return (
            <button key={o.key} type="button" aria-pressed={on}
              onClick={() => { props.onChoose(r.key, i); setChanging(null) }}
              className={cn('rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                on ? 'border-primary bg-primary text-primary-foreground'
                  : r.recommended === i ? 'border-dashed border-primary/60 bg-background hover:bg-muted' : 'border-border bg-background hover:bg-muted')}>
              {o.label}{r.recommended === i && !on && <span className="ml-1 text-xs font-semibold text-primary">önerilen</span>}
            </button>
          )
        })}
      </div>
    )
  }

  /* Geniş ekranda tablo sütunları, telefonda alt alta (yatay kaydırma yok):
     Tarih | Açıklama | Alıcı | Kategori | Karar | Tutar | ⋯ */
  const selecting = !!props.selecting
  const isSelected = (key: string) => !!props.selectedKeys?.has(key)
  const COLS = selecting
    ? 'md:grid-cols-[76px_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.9fr)_260px_110px_32px]'
    : 'md:grid-cols-[52px_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.9fr)_260px_110px_32px]'
  const headerRow = (
    <div className={cn('hidden md:grid gap-x-3 px-4 py-2 text-xs font-semibold text-muted-foreground border-b border-border/60', COLS)}>
      <span>Tarih</span><span>Açıklama</span><span>Alıcı</span><span>Kategori</span><span>Karar</span><span className="text-right">Tutar</span><span />
    </div>
  )

  const rowView = (r: PlanRow) => {
    const edit = edits[r.key]
    const quiet = r.status === 'exists' || r.status === 'info'
    const extra = extraLine(r)
    const selOpt = r.options[selectedOption(r, choices) ?? -1]
    const linking = refundLinkable(r, selOpt)
    const opts = decisionOptions(r)
    const title = rowTitle(r, choices, edit)
    const source = sourceName(r, title)
    const picked = selecting && isSelected(r.key)
    const activate = () => selecting ? props.onSelect?.([r.key], !picked) : props.onOpen(r.key)
    return (
      <div
        key={r.key}
        id={`stmt-row-${r.key}`}
        role={selecting ? 'checkbox' : 'button'} tabIndex={0}
        aria-checked={selecting ? picked : undefined}
        aria-label={selecting ? `${title} seç` : undefined}
        onClick={activate}
        onKeyDown={e => { if (e.key === 'Enter' || (selecting && e.key === ' ')) { e.preventDefault(); activate() } }}
        className={cn(
          'group grid gap-x-3 gap-y-1 md:items-center px-4 py-2.5 border-t border-border/60 first:border-t-0 cursor-pointer hover:bg-muted/40',
          selecting ? 'grid-cols-[72px_minmax(0,1fr)_auto]' : 'grid-cols-[48px_minmax(0,1fr)_auto]',
          COLS,
          picked && 'bg-primary/10',
          props.openKey === r.key && 'bg-primary/5',
          props.highlightKey === r.key && 'bg-primary/10 ring-2 ring-inset ring-primary/60',
          'scroll-mt-24 transition-colors',
        )}
      >
        <div className="flex items-start md:items-center gap-2 text-xs text-muted-foreground tabular-nums whitespace-nowrap pt-0.5 md:pt-0">
          {selecting && <SelectBox checked={picked} />}{formatDate(r.date, 'd MMM')}
        </div>
        <div className="min-w-0">
          <div className={cn('text-sm truncate group-hover:underline underline-offset-2', quiet ? 'text-foreground/80' : 'font-medium')} title={`${r.raw} — ayrıntı için tıkla`}>
            {title}{r.lines.length > 1 && <span className="text-muted-foreground font-normal"> · {r.lines.length} satır</span>}
          </div>
          {source && (
            <div className="mt-0.5 text-xs text-muted-foreground line-clamp-2 [overflow-wrap:anywhere]" title={source} data-testid="stmt-source-name">
              {source}
            </div>
          )}
          {/* Telefonda alıcı ve kategori başlığın altında */}
          <div className="mt-0.5 flex md:hidden items-center gap-1.5 text-xs text-muted-foreground min-w-0 overflow-hidden whitespace-nowrap">
            {[recipientCell(r), categoryCell(r)].filter(Boolean).flatMap((b, i) => (i ? [<Dot key={`m${i}`} />, <span key={`c${i}`} className="contents">{b}</span>] : [<span key={`c${i}`} className="contents">{b}</span>]))}
          </div>
          {extra && <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground min-w-0 overflow-hidden whitespace-nowrap">{extra}</div>}
        </div>
        <div className="hidden md:flex text-xs text-muted-foreground min-w-0">{recipientCell(r)}</div>
        <div className="hidden md:flex text-xs text-muted-foreground min-w-0">{categoryCell(r)}</div>
        <div className={cn('col-start-2 col-span-2 row-start-2 md:row-start-auto md:col-start-auto md:col-span-1 min-w-0', selecting && 'pointer-events-none')} onClick={e => { if (!selecting) e.stopPropagation() }}>
          {r.status === 'review' || r.options.length > 1 ? decision(r) : null}
        </div>
        <div className="row-start-1 col-start-3 md:row-start-auto md:col-start-auto"><Amount row={r} quiet={quiet} recorded={recordedAmount(r, selOpt, edit)} /></div>
        <button
          type="button" aria-label={`${r.title} ayrıntısı`} title="Ayrıntı"
          onClick={e => { e.stopPropagation(); props.onOpen(r.key) }}
          className="hidden md:inline-flex size-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <IconDots className="size-4" />
        </button>
        {opts && !selecting && (
          <div className="col-start-2 col-span-2 md:col-start-2 md:col-span-6 mt-1.5 min-w-0 flex flex-col gap-1.5" onClick={e => e.stopPropagation()}>
            {/* Neden karar isteniyor: eskiden yalnız "Karar bekliyor"un üstüne
                gelince çıkan ipuçtaydı, kullanıcı satıra bakıp nedenini
                anlayamadığını söyledi (12 Ara 2026). */}
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {r.issue && <span className="font-medium text-foreground">{r.issue}. </span>}{r.reason}
            </p>
            {opts}
          </div>
        )}
        {linking && !selecting && (
          <div className="col-start-2 col-span-2 md:col-start-2 md:col-span-6 mt-1.5 min-w-0">
            <RefundLinkPicker row={r} required={selOpt?.key === 'link'} selectedId={refundLinkSelection(r, choices, edit)} onPick={patch => props.onEdit(r.key, patch)} />
          </div>
        )}
        {problemByKey.has(r.key) && (
          <div className="col-start-2 col-span-2 md:col-span-6 mt-1 flex items-center gap-1.5 text-xs font-medium text-destructive">
            <IconAlertTriangle className="size-3.5 flex-shrink-0" />{problemByKey.get(r.key)} — düzeltmek için tıkla
          </div>
        )}
      </div>
    )
  }

  const pills: [RowStatus, string, number][] = [
    ['review', meta('review').label, props.committed ? byStatus('review').length : pendingReview],
    ['new', meta('new').label, byStatus('new').length],
    ['exists', meta('exists').label, byStatus('exists').length],
    ['info', meta('info').label, byStatus('info').length],
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {pills.filter(([s]) => byStatus(s).length > 0).map(([s, label, n]) => (
          <button key={s} type="button" onClick={() => jump(s)}
            className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted/50 transition-colors">
            <span className={cn('size-2 rounded-full', STATUS_META[s].dot)} />
            <span className="text-sm font-semibold text-foreground tabular-nums">{s === 'review' && n === 0 ? '✓' : n}</span>{label}
          </button>
        ))}
        {skippedCount > 0 && (
          <span className="flex items-center gap-2 rounded-xl border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground">
            <span className="text-sm font-semibold text-foreground tabular-nums">{skippedCount}</span>satıra “Girme” dedin
          </span>
        )}
      </div>
      <div className="flex gap-2">
        <div className="relative flex-1 min-w-0">
          <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <input
            value={query} onChange={e => onQuery(e.target.value)} placeholder="İşyeri, alıcı, kategori ya da tutar ara"
            className="h-9 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>
        {props.onStartSelecting && !selecting && (
          <button type="button" onClick={props.onStartSelecting}
            className="h-9 flex-shrink-0 rounded-xl border border-border bg-card px-3 text-sm font-medium hover:bg-muted/50">
            Toplu düzenle
          </button>
        )}
      </div>

      {blockers.length > 0 && (
        <section className="rounded-xl border border-destructive/40 bg-card overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
            <span className={cn('size-2 rounded-full', STATUS_META.error.dot)} />
            <h2 className="text-sm font-semibold">Sorun <span className="font-normal text-muted-foreground tabular-nums">{blockers.length}</span></h2>
            <span className="text-xs text-muted-foreground hidden sm:inline">{STATUS_META.error.hint}</span>
          </div>
          {blockers.map(b => <div key={b} className="px-4 py-2.5 text-sm text-destructive border-t border-border/60 first:border-t-0">{b}</div>)}
        </section>
      )}

      {ORDER.map(s => {
        const all = byStatus(s)
        const list = all.filter(visible)
        if (!list.length) return null
        const isClosed = !!closed[s] && !q
        const subs = SUBGROUPS[s]
        let body: React.ReactNode
        if (!subs) body = list.map(rowView)
        else {
          const placed = new Set<string>()
          body = subs.map(([label, f]) => {
            const part = list.filter(r => !placed.has(r.key) && f(r))
            part.forEach(r => placed.add(r.key))
            if (!part.length) return null
            const sum = sumMinor(part)
            return (
              <div key={label}>
                <div className="flex justify-between px-4 py-1.5 bg-muted/50 text-xs font-semibold text-muted-foreground tabular-nums">
                  <span>{label} <span className="font-normal">{part.length}</span></span>
                  <span>{sum < 0 ? '+' : ''}{formatCurrency(Math.abs(sum))}</span>
                </div>
                {part.map(rowView)}
              </div>
            )
          })
        }
        const sum = sumMinor(list)
        return (
          <section key={s} id={`stmt-sec-${s}`} className="rounded-xl border border-border bg-card overflow-hidden scroll-mt-20">
            <div
              role="button" tabIndex={0}
              onClick={() => props.onToggleSection(s)}
              onKeyDown={e => { if (e.key === 'Enter') props.onToggleSection(s) }}
              className="flex items-center gap-2.5 px-4 py-3 cursor-pointer select-none"
            >
              {selecting && (() => {
                const n = list.filter(r => isSelected(r.key)).length
                const all = n === list.length
                return (
                  <button type="button" role="checkbox" aria-checked={all ? true : n ? 'mixed' : false}
                    aria-label={`${meta(s).label} bölümündeki tüm satırları seç`}
                    onClick={e => { e.stopPropagation(); props.onSelect?.(list.map(r => r.key), !all) }}
                    onKeyDown={e => e.stopPropagation()}
                    className="-m-1 p-1">
                    <SelectBox checked={all} partial={n > 0 && !all} />
                  </button>
                )
              })()}
              <span className={cn('size-2 rounded-full flex-shrink-0', STATUS_META[s].dot)} />
              <h2 className="text-[15px] font-semibold whitespace-nowrap">
                {meta(s).label}{' '}
                <span className="font-normal text-muted-foreground tabular-nums">{s === 'review' && pendingReview ? `${pendingReview}/${list.length}` : list.length}</span>
              </h2>
              <span className="text-xs text-muted-foreground/80 hidden md:inline truncate">{meta(s).hint}</span>
              {(() => { const n = list.filter(r => problemByKey.has(r.key)).length; return n > 0 && (
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-destructive/10 text-destructive whitespace-nowrap">{n} eksik</span>
              ) })()}
              <span className="flex-1" />
              {s === 'review' && autoCount > 0
                ? <span className="text-xs text-muted-foreground whitespace-nowrap"><b className="font-semibold text-primary tabular-nums">{autoCount}</b> otomatik</span>
                : s === 'new' && <span className="text-sm text-muted-foreground tabular-nums">{sum < 0 ? '+' : ''}{formatCurrency(Math.abs(sum))}</span>}
              <IconChevronRight className={cn('size-4 text-muted-foreground transition-transform flex-shrink-0', !isClosed && 'rotate-90')} />
            </div>
            {!isClosed && <div className="border-t border-border">{headerRow}{body}</div>}
          </section>
        )
      })}
    </div>
  )
}
