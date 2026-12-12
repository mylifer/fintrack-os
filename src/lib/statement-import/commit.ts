import { foldText } from '@/lib/auto-category'
import { toMajor, toMinor } from '@/lib/utils/money'
import type { BatchOp } from '@/lib/sync/engine'
import type { CategorySplit, Person, Transaction } from '@/types'
import { hasDuplicateCategory, primarySplitCategoryId, rescaleSplits, splitsForInstallments } from '@/lib/utils/categorySplits'
import { txIdFromSeed, type Action, type CrossWsSource, type CrossWsTarget, type DraftTx, type PlanRow, type TransferMode } from './classify'
import { simulateOps } from './diff-explain'
import { baseAmount } from '@/lib/utils/fx'

/* ── Onaylanan kararlardan tek seferlik yazım ────────────────────────────────
   SAF: kararlar + düzenlemeler → localBatch işlemleri ve geri alma işlemleri.
   Hepsi tek IndexedDB işleminde yazılır (ya hepsi ya hiçbiri), outbox buluta
   taşır. Kimlikler satırdan türetildiği için aynı onay iki kez gönderilse de
   aynı satırlar yazılır (çift kayıt oluşmaz). */

export interface RowEdit {
  description?: string
  recipientId?: string | null
  /** Yeni alıcı adı (recipientId yerine) */
  newRecipient?: string
  categoryId?: string
  /** Çoklu kategori payları (büyüklük, toplamı satırın tutarı). null: bölme kaldırıldı */
  categorySplits?: CategorySplit[] | null
  /** categoryId alıcıdan otomatik geldi (elle seçilmedi): başka alıcı seçilince yenilenebilir */
  categoryAuto?: boolean
  familyMemberId?: string | null
  /** Etiketler (abonelik işareti "abonelik" etiketidir) */
  tags?: string[]
  /** Not (İşlem Ekle'deki "Not" alanı) */
  notes?: string
  /** Kaydın tarihi (varsayılan bankanın tarihi; taksitli kayıtta değişmez) */
  date?: string
  /** Kaydın tutarı, işaretsiz (varsayılan bankanın tutarı; taksitli kayıtta değişmez).
   *  İşaret seçeneğin taslağından gelir: iade eksi kalır. */
  amount?: number
  /** İadenin bağlandığı alım (null: bağlantı kaldırıldı) */
  refundOfId?: string | null
  /** Bu düzenleme bir alım seçilerek dolduruldu ("İade, alıma bağla"); karar değişince geri alınır */
  linkFill?: true
  /** Transferin karşı hesabı (gelen transferde kaynak, giden transferde hedef) */
  fromAccountId?: string
  /** Gelen transferin kaynağı başka çalışma alanında (null: bu alandaki hesaba dönüldü) */
  fromWs?: CrossWsSource | null
  toAccountId?: string
  /** Elle giden transferin hedef türü ve hedefi (bkz. DraftTx.transferMode) */
  transferMode?: TransferMode
  debtId?: string
  crossWs?: CrossWsTarget
}

export interface CommitInput {
  rows: readonly PlanRow[]
  /** Satır anahtarı → seçilen seçeneğin ANAHTARI (indeks değil: plan yeniden
   *  kurulunca seçeneklerin sırası/sayısı değişebilir) */
  choices: Readonly<RowChoices>
  edits: Readonly<Record<string, RowEdit>>
  accountId: string
  existing: ReadonlyMap<string, Transaction>
  people: readonly Person[]
  nowIso: string
  todayStr: string
  /** Yeni alıcı kimliği üretici (testte sabit) */
  newId?: () => string
  /** Aktif çalışma alanı — alanlar arası transferin karşı bacağına yazılır */
  workspaceId?: string | null
}

export interface CommitResult {
  ops: BatchOp[]
  undo: BatchOp[]
  createdTxIds: string[]
  createdPeople: Person[]
  deletedTxIds: string[]
  patchedTxIds: string[]
  /** "Girme" kararı verilen satırların sabit anahtarları (bir dahaki yüklemede sorulmaz) */
  skippedKeys: string[]
  /** Onaylanamaz: kategori seçilmemiş vb. */
  problems: { rowKey: string; message: string }[]
  /** Borç ödemeleri (TL). Borç yamaları buradan ÇAĞIRANDA hesaplanır
   *  (debtPaymentPatches — başka alanın borcu Dexie'den okunur) ve aynı
   *  localBatch'e eklenir; saf modül borç durumunu bilmez. */
  debtPayments: { debtId: string; amount: number }[]
}

/** Satır anahtarı → seçilen seçeneğin anahtarı (RowOption.key) */
export type RowChoices = Record<string, string>

/** Kullanıcının seçtiği seçeneğin satırdaki GÜNCEL indeksi. Seçim yoksa ya da
 *  seçilen seçenek yeniden kurulan planda artık yoksa null (karar yeniden sorulur). */
export function chosenIndex(row: Pick<PlanRow, 'key' | 'options'>, choices: Readonly<RowChoices>): number | null {
  const key = choices[row.key]
  if (key === undefined) return null
  const i = row.options.findIndex(o => o.key === key)
  return i < 0 ? null : i
}

/** Önerilen kararlar baştan uygulanmış hali: kullanıcının kararı ya da satırın
 *  varsayılanı olmayan "Kontrol et" satırına önerilen seçenek yazılır. Kullanıcının
 *  kararları ayrı saklanır; `auto` önerilenle doldurulan satırların anahtarlarıdır
 *  (listede "otomatik" diye gösterilir, kullanıcı değiştirince kalkar). */
export function withRecommended(
  rows: readonly PlanRow[],
  choices: Readonly<RowChoices>,
): { choices: RowChoices; auto: ReadonlySet<string> } {
  const out: RowChoices = { ...choices }
  const auto = new Set<string>()
  for (const r of rows) {
    if (r.status !== 'review' || r.recommended === null) continue
    const rec = r.options[r.recommended]
    if (!rec || selectedOption(r, choices) !== null) continue
    out[r.key] = rec.key
    auto.add(r.key)
  }
  return { choices: out, auto }
}

/** Aynı ekstre yeniden okununca (okuyucu düzeltmesi: satır eklendi/sırası değişti)
 *  satır anahtarları ("L5") kayar; kararlar ve düzenlemeler satırın kalıcı
 *  kimliği (stableKey: tarih + işyeri + tutar) üzerinden yeni satırlara taşınır.
 *  Karşılığı olmayanlar atılır — o satır yeniden sorulur. */
export function remapByStableKey<T>(
  oldRows: readonly Pick<PlanRow, 'key' | 'stableKey'>[],
  newRows: readonly Pick<PlanRow, 'key' | 'stableKey'>[],
  values: Readonly<Record<string, T>>,
): Record<string, T> {
  const stableOf = new Map(oldRows.map(r => [r.key, r.stableKey]))
  const keyOf = new Map(newRows.map(r => [r.stableKey, r.key]))
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(values)) {
    const nk = keyOf.get(stableOf.get(k) ?? '')
    if (nk !== undefined) out[nk] = v
  }
  return out
}

/** Satırın ekranda görünen başlığı: elle yazılan açıklama, yoksa seçili kararın
 *  gireceği kaydın açıklaması ("Gelir olarak gir" → "[İade]" öneki olmadan),
 *  karar yoksa satırın kendi başlığı. */
export function rowTitle(row: PlanRow, choices: Readonly<RowChoices>, edit?: Pick<RowEdit, 'description'>): string {
  if (edit?.description !== undefined) return edit.description
  const i = selectedOption(row, choices)
  const creates = i !== null ? row.options[i]?.actions.filter(a => a.type === 'create') ?? [] : []
  return creates.length === 1 && creates[0].type === 'create' ? creates[0].draft.description : row.title
}

/** Ekstredeki/dökümdeki asıl ad, başlıktan farklıysa (kullanıcı talebi, 9 Ara
 *  2026): "Amazon" gibi düzenlenmiş başlığın hangi satırdan geldiği görünsün.
 *  Yalnız bu ekranda gösterilir, kayda yazılmaz. Ekstre satırı olmayan (ters
 *  kontrol) satırda gösterilmez. */
export function sourceName(row: Pick<PlanRow, 'raw' | 'lines'>, title: string): string | null {
  const raw = row.raw.trim()
  if (!raw || row.lines.length === 0) return null
  return foldText(raw).replace(/\s+/g, ' ') === foldText(title).replace(/\s+/g, ' ') ? null : raw
}

/** Seçili seçenek: kullanıcı seçimi, yoksa satırın varsayılanı. */
export function selectedOption(row: PlanRow, choices: Readonly<RowChoices>): number | null {
  return chosenIndex(row, choices) ?? row.defaultOption
}

/** Çekmecede var olan bir alıcı seçildi: kategori elle seçilmediyse alıcının
 *  geçmişteki kategorisiyle (varsa) doldurulur. Elle seçilen kategori kalır. */
export function recipientEdit(edit: RowEdit | undefined, recipientId: string | null, categoryOf: (id: string) => string | undefined): RowEdit {
  const patch: RowEdit = { recipientId }
  if (!recipientId) return patch
  if (edit?.categoryId !== undefined && !edit.categoryAuto) return patch
  const cat = categoryOf(recipientId)
  if (cat) { patch.categoryId = cat; patch.categoryAuto = true }
  return patch
}

/** Çekmecedeki alıcı düzenlemesine uyan karar: yeni alıcı → "Yeni alıcıyla gir",
 *  var olan alıcı → "Var olan alıcıyla gir", alıcı kaldırıldı → "Alıcısız gir".
 *  Satırda o seçenek yoksa (ya da alıcıya dokunulmadıysa) null. */
export function optionForEdit(row: Pick<PlanRow, 'options'>, edit: RowEdit | undefined): number | null {
  if (!edit) return null
  const key = edit.recipientId === undefined
    ? (edit.newRecipient !== undefined ? 'create-new' : null)
    : edit.recipientId === null ? 'create' : 'create-existing'
  if (!key) return null
  const i = row.options.findIndex(o => o.key === key)
  return i < 0 ? null : i
}

/** Her kayıt türünde düzenlenebilen alanlar (İşlem Ekle'deki gibi): açıklama,
 *  not, etiket ve — taksit dışında — tarih. Sınıflandırıcının kilitli
 *  (editable: false) taslaklarında da geçerli: kaydın NE olduğunu değil yalnız
 *  nasıl yazıldığını değiştirirler. */
function applyCommon(d: DraftTx, e: RowEdit | undefined): DraftTx {
  if (!e) return d
  const out = { ...d }
  if (e.description !== undefined) out.description = e.description
  if (e.notes !== undefined) out.notes = e.notes.trim() || undefined
  if (e.tags !== undefined) out.tags = e.tags
  if (e.date && !d.installments && !d.installmentOf) out.date = e.date
  if (e.amount !== undefined && e.amount > 0 && !d.installments && !d.installmentOf) out.amount = d.amount < 0 ? -e.amount : e.amount
  return out
}

/** Transfer satırlarına da yazılan isteğe bağlı alanlar (not, etiket) */
function transferExtras(d: DraftTx): Partial<Transaction> {
  return {
    ...(d.notes ? { notes: d.notes } : {}),
    ...(d.tags?.length ? { tags: [...new Set(d.tags)] } : {}),
  }
}

function applyEdit(draft: DraftTx, e: RowEdit | undefined): DraftTx {
  const d = applyCommon(draft, e)
  // Gelen transfer, kaynağı başka çalışma alanındaki bir hesap
  if (d.type === 'transfer' && !d.toAccountId && !d.transferMode && e?.fromWs) {
    return { ...d, fromAccountId: undefined, fromWs: e.fromWs }
  }
  // Elle transfer: hedef onay ekranında seçilir (hesap / borç / diğer alan)
  if (d.manual && d.type === 'transfer') {
    const out = { ...d }
    if (!d.transferMode) {
      out.fromAccountId = e?.fromAccountId
      return out
    }
    const mode = e?.transferMode ?? d.transferMode
    out.transferMode = mode
    out.toAccountId = mode === 'account' ? e?.toAccountId : undefined
    out.debtId      = mode === 'debt' ? e?.debtId : undefined
    out.crossWs     = mode === 'workspace' ? e?.crossWs : undefined
    return out
  }
  if (!e || !d.editable || d.type === 'transfer') {
    if (d.fromAccountId && e?.fromAccountId) return { ...d, fromAccountId: e.fromAccountId }
    if (d.toAccountId && e?.toAccountId) return { ...d, toAccountId: e.toAccountId }
    return d
  }
  const out = { ...d }
  // Var olan alıcı seçildiyse (null = alıcısız) yeni alıcı adı yok sayılır
  if (e.recipientId !== undefined) { out.recipientId = e.recipientId; out.newRecipient = undefined }
  else if (e.newRecipient !== undefined) { out.newRecipient = e.newRecipient.trim() || undefined; out.recipientId = null }
  if (e.categoryId !== undefined) out.categoryId = e.categoryId
  if (e.categorySplits !== undefined) {
    const splits = e.categorySplits?.map(x => ({ categoryId: x.categoryId, amount: x.amount }))
    out.categorySplits = splits && splits.length > 1 ? splits : undefined
    // Tek kategori alanı en büyük payla damgalanır (İşlem Ekle ile aynı)
    if (out.categorySplits) out.categoryId = primarySplitCategoryId(out.categorySplits) ?? out.categoryId
  }
  if (e.familyMemberId !== undefined) out.familyMemberId = e.familyMemberId
  if (e.refundOfId !== undefined) out.refundOfId = e.refundOfId ?? undefined
  return out
}

/** Payları kaydın tutarına ölçekler ve kaydın işaretini verir (iade eksi) */
function signedSplits(splits: readonly CategorySplit[], amount: number): CategorySplit[] {
  const sign = amount < 0 ? -1 : 1
  return rescaleSplits(splits, Math.abs(amount)).map(s => ({ categoryId: s.categoryId, amount: sign * s.amount }))
}

export function buildCommit(input: CommitInput): CommitResult {
  const { nowIso, todayStr, accountId } = input
  const newId = input.newId ?? (() => crypto.randomUUID())
  const ops: BatchOp[] = []
  const undo: BatchOp[] = []
  const createdTxIds: string[] = []
  /** İade → bağlandığı alım; alım ne sistemde ne bu onayda varsa kayıt yapılmaz */
  const refundLinks: { rowKey: string; id: string }[] = []
  const createdPeople: Person[] = []
  const deleted = new Set<string>()
  const patched = new Map<string, Partial<Transaction>>()
  const problems: CommitResult['problems'] = []
  const skippedKeys: string[] = []
  const debtPayments: CommitResult['debtPayments'] = []

  // Aynı adlı yeni alıcı tek kişi olur; var olan alıcıyla aynı adsa o kullanılır
  const personByName = new Map<string, string>()
  for (const p of input.people) if (p.role === 'recipient' && !p.deleted_at) personByName.set(foldText(p.name), p.id)
  const recipientFor = (name: string): string => {
    const key = foldText(name)
    const found = personByName.get(key)
    if (found) return found
    const person: Person = { id: newId(), name: name.trim(), role: 'recipient', createdAt: nowIso }
    createdPeople.push(person)
    personByName.set(key, person.id)
    return person.id
  }

  const txBase = (d: DraftTx) => ({
    currency: 'TRY' as const,
    accountId,
    description: d.description.trim(),
    merchant: d.merchant,
    recipientId: d.newRecipient ? recipientFor(d.newRecipient) : (d.recipientId ?? null),
    categoryId: d.categoryId,
    familyMemberId: d.familyMemberId ?? null,
    tags: d.tags?.length ? [...new Set(d.tags)] : undefined,
    notes: d.notes,
    refundOfId: d.refundOfId,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  const create = (rowKey: string, d: DraftTx) => {
    if (d.needsRefundOf && !d.refundOfId) {
      problems.push({ rowKey, message: 'İadenin bağlanacağı alım seçilmedi' })
      return
    }
    if (d.refundOfId) refundLinks.push({ rowKey, id: d.refundOfId })
    if (d.type !== 'transfer' && !d.categoryId) {
      problems.push({ rowKey, message: 'Kategori seçilmedi' })
      return
    }
    if (d.categorySplits && (d.categorySplits.some(x => !x.categoryId || !(x.amount > 0)) || hasDuplicateCategory(d.categorySplits))) {
      problems.push({ rowKey, message: 'Kategori payları eksik ya da aynı kategori iki kez seçili' })
      return
    }
    if (d.needsRecipient && !d.recipientId && !d.newRecipient) {
      problems.push({ rowKey, message: 'Alıcı seçilmedi' })
      return
    }
    if (!d.description.trim()) {
      problems.push({ rowKey, message: 'Açıklama boş' })
      return
    }
    /** Yazılırsa true; kimlikten zaten varsa false (borç ödemesi de yazılmaz) */
    const push = (tx: Transaction): boolean => {
      if (input.existing.has(tx.id) || createdTxIds.includes(tx.id)) return false   // kimlikten: zaten var
      ops.push({ kind: 'upsert', table: 'transactions', entity: tx })
      createdTxIds.push(tx.id)
      return true
    }
    if (d.type === 'transfer' && d.transferMode === 'debt') {
      if (!d.debtId) { problems.push({ rowKey, message: 'Ödenecek borç seçilmedi' }); return }
      const amount = Math.abs(d.amount)
      const wrote = push({
        id: txIdFromSeed(d.idSeed), type: 'transfer', amount, amountTry: amount, currency: 'TRY', date: d.date,
        accountId, debtId: d.debtId, description: d.description.trim(), ...transferExtras(d), isInstallment: false, createdAt: nowIso, updatedAt: nowIso,
      })
      // Kayıt zaten varsa ödemesi de borçta: ikinci kez ödenmez
      if (wrote) debtPayments.push({ debtId: d.debtId, amount })
      return
    }
    if (d.type === 'transfer' && d.transferMode === 'workspace') {
      const t = d.crossWs
      if (!t?.workspaceId) { problems.push({ rowKey, message: 'Hedef çalışma alanı seçilmedi' }); return }
      if (t.payDebt && !t.debtId) { problems.push({ rowKey, message: 'Ödenecek borç seçilmedi' }); return }
      if (!t.accountId) { problems.push({ rowKey, message: t.payDebt ? 'Ödemenin geçeceği hesap seçilmedi' : 'Hedef hesap seçilmedi' }); return }
      // transactions.store addCrossWorkspaceTransfer ile AYNI biçim: kaynak
      // alanda gider, hedef alanda gelir (+ borç ödemesi), ortak bağ kimliği.
      // Hedef hesaplar TL (seçici yalnız TL hesap gösterir): kur dönüşümü yok.
      const amount = Math.abs(d.amount)
      const link = txIdFromSeed(d.idSeed, 'ws-link')
      const outgoing: Transaction = {
        id: txIdFromSeed(d.idSeed), type: 'expense', amount, amountTry: amount, currency: 'TRY', date: d.date,
        accountId, icon: '⇄', description: d.description.trim(), ...transferExtras(d), isInstallment: false, createdAt: nowIso, updatedAt: nowIso,
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        workspaceTransferId: link, peerWorkspaceId: t.workspaceId,
      }
      push(outgoing)
      const incoming: Transaction = {
        ...outgoing, id: txIdFromSeed(d.idSeed, 'ws-in'), type: 'income', accountId: t.accountId,
        workspaceId: t.workspaceId, peerWorkspaceId: input.workspaceId ?? undefined,
      }
      push(incoming)
      if (t.payDebt && t.debtId) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { icon: _icon, ...fields } = incoming
        if (push({ ...fields, id: txIdFromSeed(d.idSeed, 'ws-debt'), type: 'transfer', debtId: t.debtId })) debtPayments.push({ debtId: t.debtId, amount })
      }
      return
    }
    if (d.type === 'transfer' && d.fromWs) {
      // Gelen para başka alandaki hesaptan: addCrossWorkspaceTransfer ile AYNI
      // biçim, yön ters — kaynak alanda gider (çıkış), bu hesapta gelir (giriş),
      // ortak bağ kimliği. Satırın kendi kaydı bu alandaki giriştir.
      const s = d.fromWs
      if (!s.workspaceId) { problems.push({ rowKey, message: 'Kaynak çalışma alanı seçilmedi' }); return }
      if (!s.accountId) { problems.push({ rowKey, message: 'Kaynak hesap seçilmedi' }); return }
      const amount = Math.abs(d.amount)
      const link = txIdFromSeed(d.idSeed, 'ws-link')
      const incoming: Transaction = {
        id: txIdFromSeed(d.idSeed), type: 'income', amount, amountTry: amount, currency: 'TRY', date: d.date,
        accountId, icon: '⇄', description: d.description.trim(), ...transferExtras(d), isInstallment: false, createdAt: nowIso, updatedAt: nowIso,
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        workspaceTransferId: link, peerWorkspaceId: s.workspaceId,
      }
      push(incoming)
      push({
        ...incoming, id: txIdFromSeed(d.idSeed, 'ws-out'), type: 'expense', accountId: s.accountId,
        workspaceId: s.workspaceId, peerWorkspaceId: input.workspaceId ?? undefined,
      })
      return
    }
    if (d.type === 'transfer') {
      const out = !!d.toAccountId
      if (!(out ? d.toAccountId : d.fromAccountId)) {
        problems.push({ rowKey, message: 'Transfer hesabı seçilmedi' })
        return
      }
      push({
        id: txIdFromSeed(d.idSeed), type: 'transfer', amount: Math.abs(d.amount), amountTry: Math.abs(d.amount),
        currency: 'TRY', date: d.date, accountId: out ? accountId : d.fromAccountId!, toAccountId: out ? d.toAccountId! : accountId,
        description: d.description.trim(), ...transferExtras(d), merchant: d.merchant, isInstallment: false, createdAt: nowIso, updatedAt: nowIso,
      })
      return
    }
    if (d.type === 'income') {
      push({
        ...txBase(d), id: txIdFromSeed(d.idSeed), type: 'income', amount: Math.abs(d.amount), amountTry: Math.abs(d.amount), date: d.date,
        isInstallment: false,
        ...(d.categorySplits ? { categorySplits: signedSplits(d.categorySplits, Math.abs(d.amount)) } : {}),
        ...(d.date > todayStr ? { approvalStatus: 'approved' as const, approvedAt: nowIso } : {}),
      })
      return
    }
    const base = txBase(d)
    if (d.installments) {
      const groupId = txIdFromSeed(d.idSeed)
      const count = d.installments.amounts.length
      const amounts = d.installments.amounts
      // Satın alma düzeyindeki paylar taksitlere kuruşu kuruşuna dağıtılır
      const rowSplits = d.categorySplits
        ? splitsForInstallments(rescaleSplits(d.categorySplits, toMajor(amounts.reduce((a, x) => a + toMinor(x), 0))), amounts)
        : null
      amounts.forEach((amount, i) => {
        const date = d.installments!.dates[i]
        push({
          ...base, id: txIdFromSeed(d.idSeed, i + 1), type: 'expense', amount, amountTry: amount, date,
          ...(rowSplits ? { categorySplits: rowSplits[i] } : {}),
          isInstallment: true, installTotal: count, installIndex: i + 1, installGroupId: groupId,
          // Taksitler onay kapısında beklemez (addInstallmentGroup ile aynı)
          approvalStatus: 'approved', approvedAt: nowIso,
        })
      })
      return
    }
    if (d.installmentOf) {
      push({
        ...base, id: txIdFromSeed(d.idSeed), type: 'expense', amount: d.amount, amountTry: d.amount, date: d.date,
        ...(d.categorySplits ? { categorySplits: signedSplits(d.categorySplits, d.amount) } : {}),
        isInstallment: true, installTotal: d.installmentOf.count, installIndex: d.installmentOf.index, installGroupId: d.installmentOf.groupId,
        approvalStatus: 'approved', approvedAt: nowIso,
      })
      return
    }
    push({
      ...base, id: txIdFromSeed(d.idSeed), type: 'expense', amount: d.amount, amountTry: d.amount, date: d.date,
      ...(d.categorySplits ? { categorySplits: signedSplits(d.categorySplits, d.amount) } : {}),
      isInstallment: false,
      ...(d.date > todayStr ? { approvalStatus: 'approved' as const, approvedAt: nowIso } : {}),
    })
  }

  const run = (rowKey: string, a: Action, edit: RowEdit | undefined) => {
    if (a.type === 'create') create(rowKey, applyEdit(a.draft, edit))
    else if (a.type === 'delete') a.txIds.forEach(id => { if (input.existing.has(id)) deleted.add(id) })
    else if (a.refundLinkFromEdit) {
      const id = edit?.refundOfId
      if (!id) { problems.push({ rowKey, message: 'İadenin bağlanacağı alım seçilmedi' }); return }
      refundLinks.push({ rowKey, id })
      if (!input.existing.has(a.txId)) return
      const link: Partial<Transaction> = { refundOfId: id }
      if (edit.description !== undefined) link.description = edit.description
      if (edit.recipientId !== undefined) link.recipientId = edit.recipientId
      if (edit.categoryId !== undefined) link.categoryId = edit.categoryId
      if (edit.familyMemberId !== undefined) link.familyMemberId = edit.familyMemberId
      if (edit.tags !== undefined) link.tags = edit.tags
      patched.set(a.txId, { ...(patched.get(a.txId) ?? {}), ...a.patch, ...link })
    }
    else if (input.existing.has(a.txId)) patched.set(a.txId, { ...(patched.get(a.txId) ?? {}), ...a.patch })
  }

  for (const row of input.rows) {
    const sel = selectedOption(row, input.choices)
    const chosen = sel !== null ? row.options[sel] : undefined
    if (row.status === 'review' && !chosen) {
      problems.push({ rowKey: row.key, message: 'Karar verilmedi' })
      continue
    }
    if ((row.status === 'review' || row.status === 'new') && chosen && chosen.actions.length === 0) skippedKeys.push(row.stableKey)
    for (const a of chosen?.actions ?? []) run(row.key, a, input.edits[row.key])
    for (const a of row.sideEffects) run(row.key, a, undefined)
  }
  for (const r of refundLinks) {
    if (!input.existing.has(r.id) && !createdTxIds.includes(r.id)) {
      problems.push({ rowKey: r.rowKey, message: 'Bağlanan alım bu onayda girilmiyor; önce o alımı gir ya da başka bir alım seç' })
    }
  }

  // Yeni alıcılar işlemlerden ÖNCE (yabancı anahtar sırası)
  const peopleOps: BatchOp[] = createdPeople.map(p => ({ kind: 'upsert', table: 'people', entity: p }))
  ops.unshift(...peopleOps)

  for (const [id, patch] of patched) {
    if (deleted.has(id)) continue
    const prev = input.existing.get(id)!
    const p: Record<string, unknown> = { ...patch }
    if (patch.approvalStatus === 'approved') p.approvedAt = nowIso
    if (patch.amount !== undefined) p.amountTry = patch.amount
    ops.push({ kind: 'patch', table: 'transactions', id, patch: p })
    const back: Record<string, unknown> = {}
    for (const k of Object.keys(p)) back[k] = (prev as unknown as Record<string, unknown>)[k] ?? null
    undo.push({ kind: 'patch', table: 'transactions', id, patch: back })
  }
  if (deleted.size) {
    ops.push({ kind: 'patchMany', table: 'transactions', ids: [...deleted], patch: { deleted_at: nowIso } })
    undo.push({ kind: 'patchMany', table: 'transactions', ids: [...deleted], patch: { deleted_at: null } })
    // Silinen kayıt bir borç ödemesiyse ödeme de geri alınır: liste YÖN
    // İŞARETLİDİR (eksi = geri alma), çağıran onu debtPaymentPatches(…, 1)
    // ile uygular. Eskiden silme yalnız tombstone yazıyordu; borcun "ödenen"
    // tutarı silinen ödemeyi saymaya devam ediyordu (12 Ara 2026).
    for (const id of deleted) {
      const t = input.existing.get(id)
      if (t?.debtId) debtPayments.push({ debtId: t.debtId, amount: -Math.abs(baseAmount(t)) })
    }
  }
  if (createdTxIds.length) undo.push({ kind: 'patchMany', table: 'transactions', ids: [...createdTxIds], patch: { deleted_at: nowIso } })
  if (createdPeople.length) undo.push({ kind: 'patchMany', table: 'people', ids: createdPeople.map(p => p.id), patch: { deleted_at: nowIso } })

  return { ops, undo, createdTxIds, createdPeople, deletedTxIds: [...deleted], patchedTxIds: [...patched.keys()].filter(id => !deleted.has(id)), skippedKeys, problems, debtPayments }
}

/** Kayıt hesaptan para çıkarır mı (+) yoksa sokar mı (−); kart için + borç artar. */
function outflow(t: Transaction, accountId: string): number {
  const a = toMinor(t.amount)
  if (t.type === 'transfer') return t.accountId === accountId ? a : t.toAccountId === accountId ? -a : 0
  if (t.accountId !== accountId) return 0
  return t.type === 'income' ? -a : a
}

/** Hesaba net etki (önizleme özeti için): + çıkış (kartta borç artışı), − giriş.
 *  `upTo` verilirse yalnız o tarihe kadarki kayıtlar sayılır (bankayla kıyasta
 *  ileri ayların taksitleri kesim tarihindeki borca girmez).
 *  Önce/sonra farkıdır: işlemlerin dokunduğu her kaydın onaydan sonraki hali
 *  (simulateOps — fark açıklamasıyla aynı) eksi önceki hali. Var olan kaydın
 *  yeniden yazılması yeni kayıt sayılmaz; tutar ya da tarih yaması sayılır. */
export function commitEffect(ops: readonly BatchOp[], accountId: string, existing: ReadonlyMap<string, Transaction>, upTo?: string): number {
  const counts = (t: Transaction | undefined): t is Transaction => !!t && !t.deleted_at && (!upTo || t.date <= upTo)
  const touched = new Set<string>()
  for (const op of ops) {
    if (op.table !== 'transactions') continue
    if (op.kind === 'upsert') touched.add(op.entity.id)
    else if (op.kind === 'patch') touched.add(op.id)
    else op.ids.forEach(id => touched.add(id))
  }
  const before = [...touched].map(id => existing.get(id)).filter((t): t is Transaction => !!t)
  const after = new Map(simulateOps(before, ops).map(t => [t.id, t]))
  let m = 0
  for (const id of touched) {
    const was = existing.get(id)
    const now = after.get(id)
    if (counts(now)) m += outflow(now, accountId)
    if (counts(was)) m -= outflow(was, accountId)
  }
  return toMajor(m)
}
