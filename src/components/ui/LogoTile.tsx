'use client'

import { useEffect, useRef, useState } from 'react'
import { analyzeLogoEdge, type LogoEdge } from '@/lib/colors/logoEdge'

/* Küçük logonun kenarı bir kez okunur ve adrese göre saklanır (bkz. logoEdge.ts).
   Başka siteden gelen görsel okumaya izin vermezse sonuç null → beyaz zemin. */
const edgeCache = new Map<string, LogoEdge>()
function readEdge(src: string): Promise<LogoEdge> {
  if (edgeCache.has(src)) return Promise.resolve(edgeCache.get(src)!)
  return new Promise(resolve => {
    const img = new Image()
    if (!src.startsWith('data:') && !src.startsWith('/')) img.crossOrigin = 'anonymous'
    const done = (v: LogoEdge) => { edgeCache.set(src, v); resolve(v) }
    img.onload = () => {
      try {
        const w = Math.min(img.naturalWidth, 64), h = Math.min(img.naturalHeight, 64)
        const c = document.createElement('canvas')
        c.width = w; c.height = h
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (!ctx) return done(null)
        ctx.drawImage(img, 0, 0, w, h)
        done(analyzeLogoEdge(ctx.getImageData(0, 0, w, h).data, w, h))
      } catch { done(null) }
    }
    img.onerror = () => done(null)
    img.src = src
  })
}

/* ── Logo kutusu ──────────────────────────────────────────────────────────
   Banka, mağaza ve alıcı logolarının tek ortak çerçevesi. Logo kutuyu
   tamamen doldurur (iç boşluk yok), köşeler kutu boyuna orantılı yuvarlanır
   ve kenarlık yerine içe doğru ince bir halka çizilir. Böylece:
   - logo küçük bir pul gibi çerçevenin ortasında yüzmez,
   - kenarlık + overflow-hidden + yuvarlak köşe birleşiminin yarattığı
     kesik/tırtıklı kenar oluşmaz,
   - logo yüklenene kadar görünen yedek (baş harf) katmanı, logo gelince
     tamamen gizlenir; kenarlardan sızmaz.
   Logo yüklenemezse yalnızca yedek görünür.
   Netlik: kaynak görsel kutunun ekrandaki piksel boyundan küçükse (çoğu
   favicon 16–32 px gelir) büyütülmez; beyaz zeminde ortalanır. Yeterince
   büyükse kutuyu doldurur. Böylece logolar hiçbir yerde bulanıklaşmaz.
   Küçük logonun zemini beyaz değil, logonun kendi kenarına göre seçilir:
   kenarı saydamsa zemin yok, tek renkse o renk (koyu temada beyaz çerçeve
   görünmesin — kullanıcı, Ara 2026). */

interface Props {
  src: string | null
  alt: string
  /** Kutu boyu, ör. 'w-5 h-5' */
  box: string
  /** Logo yokken ya da yüklenemezse gösterilen içerik (baş harf vb.) */
  fallback: React.ReactNode
  /** Yedeğin zemin rengi */
  fallbackBg?: string
  className?: string
  onError?: () => void
  /** Kullanıcının yüklediği görsel (PNG vb.): zemin ve çerçeve çizilmez,
   *  saydam alanlar arkadaki yüzeyi gösterir; görsel oranı korunarak sığar. */
  transparent?: boolean
}

export function LogoTile({ src, alt, box, fallback, fallbackBg, className = '', onError, transparent = false }: Props) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  // null: kutuyu doldur; sayı: düşük çözünürlüklü logonun çizileceği CSS px
  const [smallPx, setSmallPx] = useState<number | null>(null)
  const [edge, setEdge] = useState<{ src: string; value: LogoEdge; fill: boolean } | null>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const loaded = !!src && loadedSrc === src
  const logoEdge = loaded && !transparent && edge?.src === src ? edge.value : null
  // Logonun zemini: kenarı saydamsa yok, tek renkse o renk, yoksa beyaz
  const tileBg = logoEdge?.kind === 'transparent' ? 'transparent' : logoEdge?.kind === 'solid' ? logoEdge.color : '#fff'
  const bare = transparent || logoEdge?.kind === 'transparent'
  const showImg = !!src && failedSrc !== src

  function onReady(img: HTMLImageElement) {
    // Kutunun cihaz pikseli boyu; kaynak bundan küçükse doldurmak bulanıklaştırır.
    const box = img.parentElement?.clientWidth ?? img.clientWidth
    const need = box * (window.devicePixelRatio || 1)
    // Küçük kaynak CSS pikselinde en çok 1,25 kat büyütülür (gözle görülür
    // bulanıklık sınırı) ve kutunun %80'ini geçmez.
    // Yüklenen görsel her zaman kutuya oranı korunarak sığar (saydam kenarlar
    // zaten boşluk bırakır); küçültme/ortalama yalnız favicon'lar içindir.
    const small = !transparent && img.naturalWidth < need * 0.9
    setSmallPx(small ? Math.min(box * 0.8, img.naturalWidth * 1.25) : null)
    setLoadedSrc(src)
    if (!transparent && src) {
      const s = src
      // Küçük logo: en çok 2 kat büyütme gerekiyorsa kendi şekli olan logo kutuyu doldurur
      const fill = img.naturalWidth * 2 >= box
      void readEdge(s).then(value => setEdge({ src: s, value, fill }))
    }
  }

  // Önbellekteki görsel, React olayları bağlanmadan yüklenmiş olabilir.
  useEffect(() => {
    const img = imgRef.current
    if (src && img?.complete && img.naturalWidth > 0) onReady(img)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnızca kaynak değişince
  }, [src])

  return (
    <span
      className={`${box} relative inline-flex flex-shrink-0 overflow-hidden select-none ${className}`}
      // Zemin logonun kenarına göre: saydam kenarlı logoda yok (beyaz çerçeve olmasın).
      style={{ borderRadius: '24%', background: !transparent && loaded ? tileBg : undefined }}
    >
      {!loaded && (
        <span className="absolute inset-0 flex items-center justify-center" style={{ background: fallbackBg }}>
          {fallback}
        </span>
      )}
      {showImg && (
        // eslint-disable-next-line @next/next/no-img-element -- dış/kullanıcı kaynaklı küçük ikon (data: URL ya da favicon); next/image optimizasyonu bu kaynaklara uygulanamaz
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          className={[
            transparent ? 'absolute inset-0 w-full h-full object-contain'
              : smallPx === null ? 'absolute inset-0 w-full h-full object-cover' : 'absolute inset-0 m-auto object-contain',
            loaded ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
          style={smallPx === null ? undefined : bare && edge?.fill
            // Kendi şekli olan logo kutuyu doldurur (yuvarlak kare kutuyla örtüşür)
            ? { width: '100%', height: '100%' }
            : { width: smallPx, height: smallPx }}
          onLoad={e => onReady(e.currentTarget)}
          onError={() => { setFailedSrc(src); onError?.() }}
        />
      )}
      {loaded && !bare && (
        <span
          className="absolute inset-0 pointer-events-none ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.12]"
          style={{ borderRadius: 'inherit' }}
          aria-hidden
        />
      )}
    </span>
  )
}
