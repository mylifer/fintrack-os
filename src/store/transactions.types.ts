import type { StoreApi } from 'zustand'
import type { Debt, Transaction, TransactionFilters, TxHistorySource } from '@/types'
import { type RemoveOptions } from './undo.store'

export interface CrossWorkspaceTransferInput {
  sourceAccountId: string
  targetWorkspaceId: string
  targetAccountId: string
  amount: number            // Kaynak hesabın para biriminde
  date: string
  description: string
  notes?: string
  /** Verilirse para hedef alandaki bu borcu öder: hedef hesaba giriş + aynı
   *  hesaptan borç ödemesi (hedef hesabın bakiyesi net değişmez). */
  targetDebtId?: string
}

/** Düzenleme girdisi: transfer, çıkış ya da giriş bacağından düzenlenebilir.
 *  Çıkıştan düzenlenirken kaynak alan aktif alandır (varsayılan); girişten
 *  düzenlenirken kaynak diğer alandır ve hedef aktif alandır. */
export interface CrossWorkspaceTransferEdit extends CrossWorkspaceTransferInput {
  /** Kaynak hesabın alanı (varsayılan: aktif alan). */
  sourceWorkspaceId?: string
  /** `amount` hangi hesabın para biriminde (varsayılan: kaynak). */
  amountIn?: 'source' | 'target'
}

export interface TransactionState {
  transactions: Transaction[]
  loading: boolean
  ready: boolean
  load: () => Promise<void>
  /** `debtPatches`: borç ödemesinin yamaları (debtPaymentEditPatches) — işlemle
   *  AYNI localBatch'te yazılır: İşlem Kaydı'nda tek grup, birlikte geri alınır. */
  add: (tx: Transaction, source?: TxHistorySource, debtPatches?: Map<string, Partial<Debt>>) => Promise<void>
  addCrossWorkspaceTransfer: (input: CrossWorkspaceTransferInput) => Promise<void>
  /** Kayıtlı bir transferi alanlar arası transfere çevirir ya da var olan
   *  alanlar arası transferin (çıkış bacağı `id`) hedefini/tutarını/tarihini
   *  TÜM bacaklarda birlikte günceller. `targetDebtId` verilirse hedef alandaki
   *  borç ödenir (ödeme bacağı eklenir/güncellenir; borç tutarları eski ödeme
   *  geri alınıp yenisi uygulanarak düzeltilir), verilmezse ödeme bacağı silinir. */
  updateCrossWorkspaceTransfer: (id: string, input: CrossWorkspaceTransferEdit) => Promise<void>
  /** Alanlar arası transferin çıkış bacağını sıradan satıra çevirmeden önce:
   *  karşı bacak(lar)ı siler, bağ alanlarını temizler. */
  detachCrossWorkspaceTransfer: (id: string) => Promise<void>
  /** Üretilen satırların id'lerini taksit sırasıyla döndürür (ilk taksit başta). */
  addInstallmentGroup: (
    base: Omit<Transaction, 'id' | 'installIndex' | 'installGroupId' | 'createdAt' | 'updatedAt'>,
    count: number,
    amounts?: number[],
    source?: TxHistorySource,
  ) => Promise<string[]>
  updateInstallmentGroup: (
    groupId: string,
    shared: Partial<Transaction> & { date: string },
    amounts: number[],
  ) => Promise<void>
  /** Var olan tekil işlemi taksitli gruba dönüştürür (satır 1. taksit olur, id korunur). */
  convertToInstallmentGroup: (
    id: string,
    shared: Partial<Transaction> & { date: string },
    amounts: number[],
  ) => Promise<void>
  /** Eski yuvarlamayla bölünmüş taksit gruplarını banka kuralına çevirir
   *  (kuruş kalanı 1. taksite). Tek undo ile geri alınır. Düzeltilen grup sayısını döner. */
  fixInstallmentRounding: (skip?: ReadonlySet<string>) => Promise<number>
  /** Taksitli + bölünmüş alışverişlerde kuruş kaymış kategori paylarını onarır
   *  (bkz. findInstallmentSplitFixes). Onarılan grup sayısını döner; geri alınabilir. */
  fixInstallmentSplits: (skip?: ReadonlySet<string>) => Promise<number>
  /** Taksit grubunda işareti bozulmuş iadeleri onarır: borca dönmüş taksitler
   *  ilk taksit tutarına (iadeye) çekilir (bkz. findRefundSignFixes).
   *  Onarılan grup sayısını döner; geri alınabilir. */
  fixRefundSignGroups: (skip?: ReadonlySet<string>) => Promise<number>
  /** Tek çekim girilmiş taksitleri seçilen gruplar için taksitli alıma çevirir
   *  (bkz. installment-regroup.ts). Tutar ve tarih değişmez; dönen sayı
   *  onarılan grup sayısıdır. */
  regroupInstallments: (keys: readonly string[]) => Promise<number>
  /** Kart farkı ekranının ve sipariş maillerinin düzeltmeleri: tutar/tarih/açıklama yamaları ve silmeler tek
   *  seferde yazılır, tek "Geri al" ile geri alınır (bkz. diff-explain.ts). */
  applyDiffFixes: (label: string, fixes: { patches: { txId: string; patch: Partial<Pick<Transaction, 'amount' | 'date' | 'description'>> }[]; deletes: string[] }) => Promise<void>
  update: (id: string, patch: Partial<Transaction>, source?: TxHistorySource, debtPatches?: Map<string, Partial<Debt>>) => Promise<void>
  updateMany: (
    ids: string[],
    patch: Partial<Transaction>,
    opts?: { addTags?: string[] },
    source?: TxHistorySource,
  ) => Promise<void>
  renameTag: (oldTag: string, newTag: string) => Promise<void>
  remove: (id: string, opts?: RemoveOptions, source?: TxHistorySource) => Promise<void>
  removeMany: (ids: string[]) => Promise<void>
  getFiltered: (filters: TransactionFilters, transactions?: Transaction[]) => Transaction[]
}

/** Eylem dosyalarının (transactions.*.ts) store'a erişimi */
export type TransactionSet = StoreApi<TransactionState>['setState']
export type TransactionGet = StoreApi<TransactionState>['getState']
