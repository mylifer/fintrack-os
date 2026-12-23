import { describe, expect, it } from 'vitest'
import { isOrbitApp, orbitFiles } from './orbit-bridge'

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')

describe('iPhone köprüsü', () => {
  it('base64 paketini aynı içerikli dosyaya çevirir', async () => {
    const [f] = orbitFiles({ id: '1', files: [{ name: 'döküm.csv', type: 'text/csv', data: b64('Tarih;Açıklama\n01.12.2026;ŞOK') }] })
    expect(f.name).toBe('döküm.csv')
    expect(f.type).toBe('text/csv')
    expect(await f.text()).toBe('Tarih;Açıklama\n01.12.2026;ŞOK')
  })

  it('bozuk ve boş paketleri atlar, ötekileri açar', () => {
    const files = orbitFiles({ id: '1', files: [
      { name: 'bozuk.pdf', type: 'application/pdf', data: '%%%' },
      { name: 'boş.pdf', type: 'application/pdf', data: '' },
      { name: 'iyi.pdf', type: 'application/pdf', data: b64('%PDF') },
    ] })
    expect(files.map(f => f.name)).toEqual(['iyi.pdf'])
  })

  it('tarayıcıda uygulama içi sayılmaz', () => {
    expect(isOrbitApp()).toBe(false)
  })
})
