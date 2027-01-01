"""FinTrack uygulama ikonu adayları (25 Ara 2026). Her aday 1024x1024, kenardan kenara SVG.
Köşeleri iOS yuvarlar. Çalıştır: python3 uret.py  ->  01-….svg … 10-….svg"""
from pathlib import Path

def grad(i, a, b, x2=0, y2=1, mid=None):
    m = f'<stop offset=".5" stop-color="{mid}"/>' if mid else ''
    return f'<linearGradient id="{i}" x1="0" y1="0" x2="{x2}" y2="{y2}"><stop stop-color="{a}"/>{m}<stop offset="1" stop-color="{b}"/></linearGradient>'

def shadow(i, dy=18, blur=22, color='#000', op=.25):
    return f'<filter id="{i}" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="{dy}" stdDeviation="{blur}" flood-color="{color}" flood-opacity="{op}"/></filter>'

# Türk lirası simgesi (çizim; yazı tipine bağlı değil), kabaca 0..300 x 0..400
def lira(x, y, s, color, w=52):
    return (f'<g transform="translate({x} {y}) scale({s})" fill="none" stroke="{color}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round">'
            '<path d="M95 20V375C205 375 280 300 285 195"/><path d="M10 190 220 95"/><path d="M10 285 220 190"/></g>')

I = {}
I['01-basamak-f'] = ('Basamak F', 'F harfi, çubukları yükselen bir grafik gibi basamaklanıyor.',
  grad('bg', '#1E2A5A', '#0B1030') + grad('a', '#8FB4FF', '#3D6BFF', 1, 0),
  '<rect width="1024" height="1024" fill="url(#bg)"/>'
  '<rect x="272" y="232" width="136" height="560" rx="68" fill="#fff"/>'
  '<rect x="272" y="232" width="480" height="136" rx="68" fill="#fff"/>'
  '<rect x="452" y="452" width="210" height="136" rx="68" fill="url(#a)"/>')

I['02-yukselis'] = ('Yükseliş', 'Dört çubuk ve sonuncunun üstünde parlayan nokta. En yalın "büyüme" anlatımı.',
  grad('bg', '#0FB67A', '#067A56') + shadow('s', 14, 18, '#034833', .35),
  '<rect width="1024" height="1024" fill="url(#bg)"/><g filter="url(#s)" fill="#fff">'
  '<rect x="212" y="600" width="120" height="196" rx="60" opacity=".55"/><rect x="372" y="530" width="120" height="266" rx="60" opacity=".7"/>'
  '<rect x="532" y="460" width="120" height="336" rx="60" opacity=".85"/><rect x="692" y="384" width="120" height="412" rx="60"/>'
  '<circle cx="752" cy="274" r="68" fill="#FFE27A"/></g>')

arc = lambda c, off, ln: f'<circle cx="512" cy="512" r="262" fill="none" stroke="{c}" stroke-width="120" stroke-linecap="round" pathLength="100" stroke-dasharray="{ln} {100-ln}" stroke-dashoffset="{-off}" transform="rotate(-90 512 512)"/>'
I['03-butce-halkasi'] = ('Bütçe halkası', 'Harcama dağılımı halkası: üç renk, ortada açık alan. Beyaz zeminde canlı durur.',
  grad('bg', '#FFFFFF', '#EEF1F6'),
  '<rect width="1024" height="1024" fill="url(#bg)"/>' + arc('#3B6CF6', 5, 36) + arc('#FF7A59', 55, 15) + arc('#19B88A', 84, 8)
  + '<circle cx="512" cy="512" r="70" fill="#131A2E"/>')

I['04-lira'] = ('Lira', 'Altın sarısı zeminde kalın ₺. Ne uygulaması olduğu ilk bakışta belli.',
  grad('bg', '#FFD24A', '#F5A300'),
  '<rect width="1024" height="1024" fill="url(#bg)"/><circle cx="512" cy="512" r="344" fill="#fff" opacity=".22"/>'
  + lira(334, 278, 1.18, '#2B1B00', 64))

I['05-rota'] = ('Rota', '"Track" yani iz sürmek: paranın yolu ve vardığı nokta, birlikte F harfini çiziyor.',
  grad('bg', '#FF7A5C', '#E8385F', 1, 1),
  '<rect width="1024" height="1024" fill="url(#bg)"/>'
  '<g fill="none" stroke="#fff" stroke-width="108" stroke-linecap="round"><path d="M340 792V410a158 158 0 0 1 158-158H650"/><path d="M340 560H540"/></g>'
  '<circle cx="726" cy="252" r="86" fill="#FFE08A"/><circle cx="726" cy="252" r="33" fill="#E8385F"/><circle cx="340" cy="792" r="26" fill="#E8385F"/>')

I['06-cuzdan'] = ('Cüzdan', 'Cepten çıkan iki kartla koyu bir cüzdan. En tanıdık finans simgesi.',
  grad('bg', '#EAF0FF', '#C9D8FF') + grad('w', '#24336B', '#131C42') + shadow('s', 26, 30, '#22336F', .35),
  '<rect width="1024" height="1024" fill="url(#bg)"/><g filter="url(#s)">'
  '<rect x="272" y="244" width="480" height="300" rx="52" fill="#FF8A65"/><rect x="236" y="318" width="552" height="300" rx="56" fill="#3E72FF"/>'
  '<rect x="196" y="404" width="632" height="396" rx="84" fill="url(#w)"/></g>'
  '<path d="M828 520H700a82 82 0 0 0 0 164H828z" fill="#3A4C90"/><circle cx="706" cy="602" r="32" fill="#fff"/>')

I['07-gece-grafigi'] = ('Gece grafiği', 'Siyah zeminde ışıyan nane çizgisi. Koyu temayla aynı havada.',
  grad('bg', '#16201E', '#050807') + grad('f', '#5FF2BC', '#5FF2BC') +
  '<linearGradient id="ar" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#5FF2BC" stop-opacity=".42"/><stop offset="1" stop-color="#5FF2BC" stop-opacity="0"/></linearGradient>'
  '<filter id="g" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="26"/></filter>',
  '<rect width="1024" height="1024" fill="url(#bg)"/>'
  '<path d="M0 742 230 620 420 700 640 430 790 330V1024H0z" fill="url(#ar)"/>'
  '<g fill="none" stroke="#5FF2BC" stroke-linecap="round" stroke-linejoin="round"><path d="M-40 762 230 620 420 700 640 430 790 330" stroke-width="66" filter="url(#g)" opacity=".7"/>'
  '<path d="M-40 762 230 620 420 700 640 430 790 330" stroke-width="58"/></g>'
  '<circle cx="790" cy="330" r="84" fill="#0B1211"/><circle cx="790" cy="330" r="58" fill="#fff"/>')

I['08-cam-kartlar'] = ('Cam kartlar', 'Üst üste binen buzlu kartlar: birden çok hesap tek yerde. Yeni iOS görünümüne en yakını.',
  grad('bg', '#6A5CFF', '#23B7E8', 1, 1) + '<filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="20"/></filter>'
  '<clipPath id="c"><rect x="212" y="452" width="600" height="368" rx="72"/></clipPath>' + shadow('s', 24, 28, '#1B1466', .3),
  '<rect width="1024" height="1024" fill="url(#bg)"/><g id="k"><rect x="292" y="212" width="440" height="300" rx="60" fill="#FFB86B"/>'
  '<rect x="252" y="322" width="520" height="320" rx="66" fill="#FF6FA3"/></g>'
  '<rect x="212" y="452" width="600" height="368" rx="72" fill="#6A7BFF" filter="url(#s)"/>'
  '<g clip-path="url(#c)"><rect width="1024" height="1024" fill="url(#bg)"/><g filter="url(#b)"><rect x="292" y="212" width="440" height="300" rx="60" fill="#FFB86B"/><rect x="252" y="322" width="520" height="320" rx="66" fill="#FF6FA3"/></g>'
  '<rect x="212" y="452" width="600" height="368" fill="#fff" opacity=".34"/></g>'
  '<rect x="215" y="455" width="594" height="362" rx="69" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="6"/>'
  '<rect x="284" y="694" width="210" height="48" rx="24" fill="#fff"/><circle cx="716" cy="718" r="44" fill="#fff"/>')

I['09-geometrik-f'] = ('Geometrik F', 'Daire dilimleri ve karelerden kurulu F. Afiş gibi, uzaktan bile tanınır.',
  '', '<rect width="1024" height="1024" fill="#F4EBDD"/>'
  '<rect x="272" y="232" width="190" height="560" fill="#17213F"/>'
  '<path d="M462 232H752A190 190 0 0 1 562 422H462z" fill="#E94F37"/>'
  '<path d="M462 472A95 95 0 0 1 462 662z" fill="#F2B134"/><path d="M462 472H510a95 95 0 0 1 0 190H462z" fill="#F2B134"/>'
  '<circle cx="684" cy="720" r="72" fill="#2A9D8F"/>')

I['10-mercek-f'] = ('Mercek F', 'Bugünkü ikonun devamı: aynı mavi-beyaz dil, merceğin içinde bu kez FinTrack\'in F\'si.',
  grad('bg', '#FBFCFF', '#A9BBF0', 1, 1) + grad('h', '#3D6BFF', '#2446C8', 1, 1) + grad('l', '#FFFFFF', '#E3EAFF', 1, 1) + shadow('s', 26, 30, '#2B3F8C', .32),
  '<rect width="1024" height="1024" fill="url(#bg)"/><g filter="url(#s)">'
  '<path d="M642 642 796 796" stroke="url(#h)" stroke-width="112" stroke-linecap="round"/>'
  '<circle cx="454" cy="454" r="262" fill="url(#l)" stroke="#3D6BFF" stroke-width="56"/></g>'
  '<g fill="#2446C8"><rect x="362" y="318" width="74" height="280" rx="37"/><rect x="362" y="318" width="214" height="74" rx="37"/></g><rect x="458" y="430" width="88" height="74" rx="37" fill="#7FA0FF"/>')

def svg(k):
    _, _, defs, body = I[k]
    # Tek sayfada birden çok ikon: kimlikler karışmasın diye her ikona önek
    n = k[:2]
    import re
    out = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>{defs}</defs>{body}</svg>'
    out = re.sub(r'id="(\w+)"', rf'id="i{n}\1"', out)
    return re.sub(r'url\(#(\w+)\)', rf'url(#i{n}\1)', out)

if __name__ == '__main__':
    for k in I: Path(k + '.svg').write_text(svg(k))
