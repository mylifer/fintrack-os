"""Seçim sayfası: python3 sayfa.py -> index.html"""
from pathlib import Path
from uret import I, svg
import json
data=[{'n':int(k[:2]),'ad':v[0],'not':v[1],'svg':svg(k)} for k,v in I.items()]
Path('index.html').write_text('''<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>FinTrack ikon adayları</title>
<meta name="claude:search" content="FinTrack iPhone uygulaması için on ikon adayı. Bir ikona dokununca telefon ana ekranında, açık ve koyu duvar kâğıdında ve küçük boyda önizlenir. İkon galerisi, uygulama simgesi seçimi.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0c0c0d);--ink:light-dark(#111,#f4f4f5);--soft:light-dark(#5b5b63,#a5a5ad);--field:light-dark(#b8f5d0,#123524);--sel:light-dark(#111,#b8f5d0)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif}
main{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);min-height:100vh}
section{padding:32px clamp(16px,4vw,48px)}h1{font-size:34px;line-height:1.1;margin:0 0 8px;letter-spacing:-.02em}p{margin:0;color:var(--soft)}
#g{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:24px 18px;margin-top:28px}
#g button{all:unset;cursor:pointer;display:block;border-radius:20px}#g button:focus-visible{outline:3px solid var(--sel);outline-offset:6px}
svg{display:block;width:100%;border-radius:22.5%}#g .i{border-radius:26px;padding:6px;border:3px solid transparent}#g [aria-pressed=true] .i{border-color:var(--sel)}
#g b{display:block;margin:6px 6px 0}aside{background:var(--field);padding:32px 24px;display:flex;flex-direction:column;align-items:center;gap:20px;position:sticky;top:0;height:100vh;overflow:auto}
.p{display:flex;gap:14px;width:100%;max-width:440px}.t{flex:1;border-radius:30px;padding:26px 14px 18px;display:grid;grid-template-columns:repeat(3,1fr);gap:16px 10px;align-content:start;font-size:13px;text-align:center}
.a{background:linear-gradient(160deg,#dfe9f7,#f7d9c8);color:#111}.k{background:linear-gradient(160deg,#1b2440,#08090d);color:#fff}.t i{display:block;aspect-ratio:1;border-radius:22.5%;background:currentColor;opacity:.13}.t div:first-child{grid-column:span 2}
#ad{font-size:26px;font-weight:700;line-height:1.15}aside p{color:var(--ink);max-width:40ch;text-align:center}.r{display:flex;gap:18px;align-items:end}
@media(max-width:820px){main{display:flex;flex-direction:column-reverse}aside{position:static;height:auto}#g{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style></head><body><main><section><h1>FinTrack ikon adayları</h1><p>Bir ikona dokun, telefonda nasıl duracağını gör. Beğendiğinin numarasını sohbete yaz; renk ya da şekil birleştirmek de olur.</p><div id="g"></div></section>
<aside><div id="ad"></div><p id="not"></p><div class="p"><div class="t a"></div><div class="t k"></div></div><div class="r"></div></aside></main>
<script>{
const D='''+json.dumps(data,ensure_ascii=False).replace('</','<\\/')+''';
const g=document.getElementById('g');let uid=0;
// Aynı ikon sayfada birkaç kez çizilir: gizli kopyanın kimliği ötekini bozmasın
const ic=d=>{const u='u'+(uid++);return d.svg.replace(/id="/g,'id="'+u).replace(/url\\(#/g,'url(#'+u)};
g.innerHTML=D.map(d=>`<button data-n="${d.n}" aria-pressed="false"><div class="i">${ic(d)}</div><b>${d.n}. ${d.ad}</b></button>`).join('');
const show=n=>{const d=D[n-1];for(const b of g.children)b.setAttribute('aria-pressed',b.dataset.n==n);
document.getElementById('ad').textContent=d.n+'. '+d.ad;document.getElementById('not').textContent=d.not;
for(const t of document.querySelectorAll('.t'))t.innerHTML=`<div>${ic(d)}<span>FinTrack</span></div>`+'<i></i>'.repeat(7);
document.querySelector('.r').innerHTML=[60,40,29].map(s=>`<div style="width:${s}px">${ic(d)}</div>`).join('')};
g.onclick=e=>{const b=e.target.closest('button');if(!b)return;show(+b.dataset.n);if(innerWidth<=820)scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'})};show(1);
}</script></body></html>''')
