#!/bin/bash
# usage: scripts_colshots.sh tag view1 view2 ...  (scratch helper, deleted at the end)
tag=$1; shift
i=0
for v in "$@"; do
  i=$((i+1))
  node scripts/smoke.mjs "dev/tracks.html?track=solaris&view=$v" --no-webgpu --wait-for "window.__ready === true" --out artifacts/tracks/colonnade/$tag-$i.png --timeout 180000 2>&1 | grep -E "ERRORS|rror|tracks ready" | sed "s|^|[$i $v] |"
done
