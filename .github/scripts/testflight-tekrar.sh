#!/usr/bin/env bash
# GitHub boş Mac bulamadığı için hiç BAŞLAMADAN düşen yüklemeyi yeniden başlatır.
# Gerçek hata (derleme, imza, yükleme) yeniden denenmez: aynı hatayı verir ve
# görülmesi gerekir. Daha yeni bir yükleme varsa eskisi bırakılır.
#   Kullanım: REPO=sahip/depo RUN_ID=123 testflight-tekrar.sh
set -euo pipefail
: "${REPO:?}" "${RUN_ID:?}"
MAX_ATTEMPT=${MAX_ATTEMPT:-8}      # ilk deneme dahil
PAUSE=${PAUSE:-600}                # iki deneme arası (sn): yoğunluk geçsin
POLL=${POLL:-60}
NO_MAC='not acquired by Runner'

api() { # geçici ağ/API hatası denetimi düşürmesin
  local i
  for i in 1 2 3 4 5; do gh api "$@" && return 0; sleep "$((i * ${API_WAIT:-10}))"; done
  return 1
}

while :; do
  read -r status conclusion attempt workflow branch < <(
    api "repos/$REPO/actions/runs/$RUN_ID" --jq '"\(.status) \(.conclusion) \(.run_attempt) \(.workflow_id) \(.head_branch)"')
  if [ "$status" != completed ]; then sleep "$POLL"; continue; fi
  if [ "$conclusion" != failure ]; then echo "Bitti: $conclusion ($attempt. deneme)"; exit 0; fi

  newest=$(api "repos/$REPO/actions/workflows/$workflow/runs?branch=$branch&per_page=1" --jq '.workflow_runs[0].id')
  if [ "$newest" != "$RUN_ID" ]; then echo "Daha yeni bir yükleme var ($newest); bu bırakıldı."; exit 0; fi

  jobs=$(api "repos/$REPO/actions/runs/$RUN_ID/jobs" --jq '.jobs[] | select(.conclusion != "success" and .conclusion != "skipped") | .id')
  [ -n "$jobs" ] || { echo "Düşen iş bulunamadı."; exit 1; }
  for job in $jobs; do
    notes=$(api "repos/$REPO/check-runs/$job/annotations" --jq '.[].message')
    if ! grep -q "$NO_MAC" <<<"$notes"; then
      echo "Makine sorunu değil, yeniden denenmedi: ${notes:-açıklama yok}"; exit 0
    fi
  done

  if [ "$attempt" -ge "$MAX_ATTEMPT" ]; then
    echo "::error::$attempt denemede de boş Mac bulunamadı; yükleme yapılamadı."; exit 1
  fi
  echo "$attempt. denemede Mac bulunamadı; $PAUSE sn sonra yeniden denenecek."
  sleep "$PAUSE"
  # Beklerken elle başlatılmış olabilir: o zaman yalnız izlemeye devam edilir
  gh api -X POST "repos/$REPO/actions/runs/$RUN_ID/rerun-failed-jobs" >/dev/null || echo "Yeniden başlatılamadı; durum yeniden okunacak."
  sleep "$POLL"
done
