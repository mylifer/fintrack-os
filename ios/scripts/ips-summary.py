#!/usr/bin/env python3
"""iOS çökme raporunu (.ips) özetler: sebep, çöken akışın çerçeveleri."""
import json, sys

raw = open(sys.argv[1]).read()
head, _, body = raw.partition("\n")
try:
    d = json.loads(body)
except Exception:
    print(raw[:8000]); sys.exit(0)
print("istisna:", json.dumps(d.get("exception")))
print("sonlandırma:", json.dumps(d.get("termination"))[:1500])
for k in ("asi", "lastExceptionBacktrace", "ktriageinfo"):
    if d.get(k): print(k + ":", json.dumps(d[k])[:3000])
imgs = d.get("usedImages", [])
for t in d.get("threads", []):
    if not t.get("triggered"): continue
    print("çöken akış:", t.get("name") or t.get("queue") or "")
    for f in t.get("frames", [])[:70]:
        img = imgs[f["imageIndex"]]["name"] if f.get("imageIndex") is not None and f["imageIndex"] < len(imgs) else "?"
        print(f"  {img}  {f.get('symbol','?')} +{f.get('symbolLocation','')}")
