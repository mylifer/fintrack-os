import { describe, it, expect } from 'vitest'
import { summarizeMarketMoves, type AssetMove } from './market-moves'
import type { InvestmentAsset } from '@/types'

/* Etiket çözümü normalde store'daki assetLabel'dır; testte sade bir eşlem. */
const LABELS: Record<string, string> = {
  GOLD_GRAM: 'Gr Altın',
  GOLD_QUARTER: 'Çeyrek Altın',
  USD: 'USD',
  EUR: 'EUR',
  'TEFAS:AFA': 'AFA',
  'TEFAS:TTE': 'TTE',
  'BIST:THYAO': 'THYAO',
  'CRYPTO:BTC': 'BTC',
}
const labelOf = (a: InvestmentAsset) => LABELS[a] ?? a
const move = (asset: string, amount: number): AssetMove => ({ asset: asset as InvestmentAsset, amount })

describe('summarizeMarketMoves', () => {
  it('tek varlıklı grupta varlığın adını yazar', () => {
    expect(summarizeMarketMoves([move('TEFAS:AFA', 120.5)], labelOf))
      .toEqual([{ label: 'Fon fiyatı (AFA)', amount: 120.5 }])
    expect(summarizeMarketMoves([move('BIST:THYAO', -40)], labelOf))
      .toEqual([{ label: 'Hisse fiyatı (THYAO)', amount: -40 }])
    expect(summarizeMarketMoves([move('CRYPTO:BTC', 9)], labelOf))
      .toEqual([{ label: 'Kripto fiyatı (BTC)', amount: 9 }])
  })

  it('altın türlerini tek satırda toplar, adı yazmaz', () => {
    expect(summarizeMarketMoves([move('GOLD_GRAM', 100), move('GOLD_QUARTER', 50)], labelOf))
      .toEqual([{ label: 'Altın fiyatı', amount: 150 }])
  })

  it('her döviz ayrı satır ve Türkçe adıyla', () => {
    expect(summarizeMarketMoves([move('USD', 300), move('EUR', -120)], labelOf)).toEqual([
      { label: 'Dolar kuru', amount: 300 },
      { label: 'Euro kuru',  amount: -120 },
    ])
  })

  it('satırlar mutlak büyüklüğe göre sıralanır', () => {
    const out = summarizeMarketMoves([move('USD', 10), move('GOLD_GRAM', -90), move('TEFAS:AFA', 40)], labelOf)
    expect(out.map(i => i.label)).toEqual(['Altın fiyatı', 'Fon fiyatı (AFA)', 'Dolar kuru'])
  })

  it('kuruş altı gürültü elenir', () => {
    expect(summarizeMarketMoves([move('USD', 0.004), move('GOLD_GRAM', 0.001)], labelOf)).toEqual([])
  })

  it('sınırı aşan satırlar "Diğer piyasa hareketleri"nde toplanır', () => {
    const out = summarizeMarketMoves(
      [move('GOLD_GRAM', 500), move('USD', 300), move('TEFAS:AFA', 200), move('BIST:THYAO', 70), move('CRYPTO:BTC', 30)],
      labelOf,
      3,
    )
    expect(out).toEqual([
      { label: 'Altın fiyatı',     amount: 500 },
      { label: 'Dolar kuru',       amount: 300 },
      { label: 'Fon fiyatı (AFA)', amount: 200 },
      { label: 'Diğer piyasa hareketleri', amount: 100 },
    ])
  })

  it('iki fon tek satırda toplanır ve ad yazılmaz', () => {
    expect(summarizeMarketMoves([move('TEFAS:AFA', 60), move('TEFAS:TTE', 15)], labelOf))
      .toEqual([{ label: 'Fon fiyatı', amount: 75 }])
  })

  it('grup içi hareketler birbirini götürürse satır çıkmaz', () => {
    expect(summarizeMarketMoves([move('TEFAS:AFA', 50), move('TEFAS:TTE', -50)], labelOf)).toEqual([])
  })
})
