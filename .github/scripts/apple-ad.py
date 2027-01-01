#!/usr/bin/env python3
"""App Store Connect / TestFlight'taki uygulama adını UYGULAMA_ADI yapar.

Ad zaten doğruysa hiçbir şey yazmaz. Apple reddederse (ad başka uygulamada, kayıt
düzenlemeye kapalı) nedenini yazar ve başarısız olur; başka ad denemez.
Telefondaki ikonun altındaki ad buradan değil, CFBundleDisplayName'den gelir.

Ortam: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH, FT_BUNDLE_ID, UYGULAMA_ADI
"""
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../ios/scripts"))
import asc  # noqa: E402


def istek(method, path, body=None):
    st, res = asc.call(method, path, body)
    if st not in (200, 201):
        neden = "; ".join(f"{e.get('code', '')}: {e.get('detail') or e.get('title', '')}" for e in res.get("errors", []))
        asc.fail(f"Apple kabul etmedi ({st}): {neden or 'açıklama yok'}")
    return res


def main():
    ad = os.environ["UYGULAMA_ADI"].strip()
    if not 2 <= len(ad) <= 30:  # Apple'ın sınırı
        asc.fail("Ad 2-30 karakter olmalı.")
    bid = os.environ["FT_BUNDLE_ID"]
    apps = istek("GET", f"/apps?filter[bundleId]={urllib.parse.quote(bid)}&limit=10")["data"]
    app = next((a for a in apps if a["attributes"]["bundleId"] == bid), None)
    if not app:
        asc.fail(f"{bid} için uygulama kaydı yok.")
    print("şimdiki ad:", app["attributes"]["name"])

    # Yayındaki sürümün bilgisi düzenlenemez; yazılabilen kayıt ayrıdır
    kapali = {"READY_FOR_DISTRIBUTION", "READY_FOR_SALE", "REPLACED_WITH_NEW_INFO", "REPLACED_WITH_NEW_VERSION"}
    bilgiler = istek("GET", f"/apps/{app['id']}/appInfos?limit=10")["data"]
    durum = {b["id"]: b["attributes"].get("state") or b["attributes"].get("appStoreState") for b in bilgiler}
    print("kayıt durumları:", ", ".join(map(str, durum.values())))
    acik = [i for i, d in durum.items() if d not in kapali]
    if not acik:
        asc.fail("Düzenlemeye açık uygulama kaydı yok.")

    for bilgi in acik:
        for d in istek("GET", f"/appInfos/{bilgi}/appInfoLocalizations?limit=50")["data"]:
            dil, eski = d["attributes"]["locale"], d["attributes"].get("name")
            if eski == ad:
                print(f"{dil}: ad zaten {ad}")
                continue
            istek("PATCH", f"/appInfoLocalizations/{d['id']}",
                  {"data": {"type": "appInfoLocalizations", "id": d["id"], "attributes": {"name": ad}}})
            print(f"{dil}: {eski} → {ad}")

    son = istek("GET", f"/apps/{app['id']}")["data"]["attributes"]["name"]
    print("son ad:", son)
    if son != ad:
        asc.fail(f"Ad yazıldı ama Apple hâlâ '{son}' gösteriyor.")


if __name__ == "__main__":
    main()
