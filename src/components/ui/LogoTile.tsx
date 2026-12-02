'use client'

import { useEffect, useRef, useState } from 'react'

/* ── Logo kutusu ──────────────────────────────────────────────────────────
   Banka, mağaza ve alıcı logolarının tek ortak çerçevesi. Logo kutuyu
   tamamen doldurur (iç boşluk yok), köşeler kutu boyuna orantılı yuvarlanır
   ve kenarlık yerine içe doğru ince bir halka çizilir. Böylece:
   - logo küçük bir pul gibi çerçevenin ortasında yüzmez,
   - kenarlık + overflow-hidden + yuvarlak köşe birleşiminin yarattığı
     kesik/tırtıklı kenar oluşmaz,
   - logo yüklenene kadar görünen yedek (baş harf) katmanı, logo gelince
     tamamen gizlenir; kenarlardan sızmaz.
   Logo yüklenemezse yalnızca yedek görünür. */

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
}

export function LogoTile({ src, alt, box, fallback, fallbackBg, className = '', onError }: Props) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const loaded = !!src && loadedSrc === src
  const showImg = !!src && failedSrc !== src

  // Önbellekteki görsel, React olayları bağlanmadan yüklenmiş olabilir.
  useEffect(() => {
    const img = imgRef.current
    if (src && img?.complete && img.naturalWidth > 0) setLoadedSrc(src)
  }, [src])

  return (
    <span
      className={`${box} relative inline-flex flex-shrink-0 overflow-hidden select-none ${className}`}
      style={{ borderRadius: '24%' }}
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
          className={`absolute inset-0 w-full h-full object-cover bg-white ${loaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => setLoadedSrc(src)}
          onError={() => { setFailedSrc(src); onError?.() }}
        />
      )}
      {loaded && (
        <span
          className="absolute inset-0 pointer-events-none ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.12]"
          style={{ borderRadius: 'inherit' }}
          aria-hidden
        />
      )}
    </span>
  )
}
