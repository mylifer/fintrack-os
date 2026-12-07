'use client'

import { useCallback, useRef } from 'react'

/* Recharts tooltip'ini pencere içinde tutan ref callback. İlk kez
   _NetWorthChart.tsx için yazıldı; özet grafiği (FlowOverview) de kullanır.
   AGENTS.md kuralı: useState/useLayoutEffect ile çözülmeye çalışılmaz. */

/** Tooltip'i pencere (solda: içerik alanı) içinde tutar.
 *
 *  allowEscapeViewBox tooltip'in grafiğin sınırını aşmasına izin verir — uzun
 *  kalem listesi kesilmesin diye gerekli — ama bu kez PENCEREYİ aşabiliyor:
 *  dizüstü gibi kısa ekranlarda sağ alttaki tooltip ekranın dışına taşıyordu.
 *  Recharts'ın yerleşimi pencereyi bilmez; düzeltme burada.
 *
 *  Konumu recharts, içerik render edildikten SONRA sarmalayıcının style'ına
 *  yazar ve bunu React'ten bağımsız yapar — yani render sırasında ölçmek
 *  (ya da her render'da ölçmek) işe yaramaz: ölçülen konum bir öncekidir ve
 *  imleç aynı gün içinde kayarken hiç yeniden render olmaz. Bu yüzden
 *  sarmalayıcının style'ı MutationObserver ile izleniyor ve kaydırma doğrudan
 *  DOM'a yazılıyor (React state'i yok: her kare için render tetiklemek
 *  gereksiz).
 *
 *  Ölçümden önce transform sıfırlanır; böylece kaydırma her zaman kaydırmasız
 *  konumdan hesaplanır ve imleç ortaya dönünce eski kaydırma yapışık kalmaz. */
const EDGE = 8

export function useKeepInViewport() {
  const cleanup = useRef<(() => void) | null>(null)

  /* Ref CALLBACK'i, effect değil: recharts tooltip bileşenini imleç grafiğe
     girmeden de bir kez render eder (active=false → null döner). O ilk
     render'da element yoktur; `[]` bağımlılıklı bir effect orada boşa çalışır
     ve kutu asıl belirdiğinde bir daha çalışmaz. Ref callback ise elementin
     kendisi bağlanıp çözüldükçe tetiklenir. */
  return useCallback((el: HTMLDivElement | null) => {
    cleanup.current?.()
    cleanup.current = null
    if (!el) return

    const measure = () => {
      // Ölçümden önce sıfırla: kaydırma her zaman kaydırmasız konumdan
      // hesaplanır, yoksa imleç ortaya dönünce eski kaydırma yapışık kalır.
      el.style.transform = 'translate(0px, 0px)'
      const r = el.getBoundingClientRect()
      // Sol sınır pencere değil içerik alanı: kenar çubuğu tooltip'in üstünde
      // durur, sola yakın noktada kutu onun altına girip kesiliyordu (hesap
      // detayındaki dar bakiye grafiği, kullanıcı Ara 2026).
      const area = el.closest('[data-content-area]')
      const minLeft = Math.max(0, area?.getBoundingClientRect().left ?? 0) + EDGE
      let x = 0, y = 0
      if (r.right > window.innerWidth - EDGE) x = window.innerWidth - EDGE - r.right
      if (r.left + x < minLeft) x = minLeft - r.left
      if (r.bottom > window.innerHeight - EDGE) y = window.innerHeight - EDGE - r.bottom
      if (r.top + y < EDGE) y = EDGE - r.top
      el.style.transform = `translate(${x}px, ${y}px)`
    }
    // Bir de sonraki karede: yerleşim recharts'ın style yazımından sonra
    // oturuyor (içerik `w-max` ile genişler, yazı tipi geç gelebilir), ilk
    // ölçüm o noktada birkaç piksel eski kalabiliyor.
    let raf = 0
    const schedule = () => {
      measure()
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    }
    schedule()

    // Konumu recharts, içerik render edildikten SONRA sarmalayıcının style'ına
    // yazar ve bunu React'ten bağımsız yapar: imleç aynı günün üzerinde
    // kayarken içerik hiç yeniden render olmaz. Bu yüzden style değişimi
    // izlenir ve kaydırma doğrudan DOM'a yazılır.
    const wrapper = el.parentElement
    const obs = wrapper ? new MutationObserver(schedule) : null
    if (wrapper && obs) obs.observe(wrapper, { attributes: true, attributeFilter: ['style'] })
    // İçerik de kutuyu taşırabilir: `w-max` genişlik güne göre değişir (uzun
    // kalem listesi, uzun işyeri adı) ve bu recharts'ın style'ına dokunmaz.
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    // Sarmalayıcı yeni konuma GEÇİŞLE gider (recharts'ın kendi animasyonu):
    // style yazıldığı an ölçülen konum ara karedir, kutu asıl yerine geçiş
    // bitince oturur. Bu yüzden geçiş sonunda bir kez daha ölçülür.
    wrapper?.addEventListener('transitionend', schedule)
    window.addEventListener('resize', schedule)
    cleanup.current = () => {
      cancelAnimationFrame(raf)
      obs?.disconnect()
      ro.disconnect()
      wrapper?.removeEventListener('transitionend', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])
}

