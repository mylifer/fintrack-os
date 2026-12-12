import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/* AGENTS.md arayüz kuralı: 12 px etiketler (`text-xs`) büyük harfsizdir —
   `uppercase` ve `tracking-*` yok. 12 px büyük harf 14 px küçük harfle aynı
   yükseklikte görünür, etiketler satırlarla yarışır (kullanıcı iki kez
   bildirdi). Kaynak taranır: aynı sınıf dizgesinde `text-xs` ile birlikte
   `uppercase` ya da `tracking-` geçemez. */

const SRC = join(__dirname, '..')

function tsxFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...tsxFiles(p))
    else if (e.name.endsWith('.tsx')) out.push(p)
  }
  return out
}

describe('arayüz kuralı — 12 px etiket', () => {
  it('text-xs sınıfı uppercase / tracking-* ile birlikte yazılmaz', () => {
    const hits: string[] = []
    // Tek bir sınıf dizgesi: tırnak ya da ters tırnak arası
    const strings = /(["'`])([^"'`\n]*)\1/g
    for (const file of tsxFiles(SRC)) {
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        for (const m of line.matchAll(strings)) {
          const cls = m[2].split(/\s+/)
          if (cls.includes('text-xs') && cls.some(c => c === 'uppercase' || c.startsWith('tracking-'))) {
            hits.push(`${relative(SRC, file)}:${i + 1}`)
          }
        }
      })
    }
    expect(hits).toEqual([])
  })
})
