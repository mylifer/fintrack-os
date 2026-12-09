#!/usr/bin/env python3
"""iOS çökme raporunu (.ips) özetler: sebep, çöken akışın çerçeveleri."""
import json, sys
from collections import Counter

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
    frames = t.get("frames", [])
    print("çöken akış:", t.get("name") or t.get("queue") or "", "·", len(frames), "çerçeve")
    def line(f):
        img = imgs[f["imageIndex"]]["name"] if f.get("imageIndex") is not None and f["imageIndex"] < len(imgs) else "?"
        return f"{img}  {f.get('symbol','?')}"
    for f in frames[:70]:
        print("  " + line(f) + f" +{f.get('symbolLocation','')}")
    if len(frames) > 140:
        print("  ... en alttakiler:")
        for f in frames[-70:]:
            print("  " + line(f) + f" +{f.get('symbolLocation','')}")
    if len(frames) > 200:
        print("  en çok tekrar eden çerçeveler (özyineleme):")
        for k, n in Counter(line(f) for f in frames).most_common(25):
            print(f"  {n:6d}  {k}")
