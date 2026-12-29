#!/bin/bash
# table.sh "DESKTOPS" "PROBE-CHROME …" [switches]: can.mjs on each desktop in each way; one line of JSON for each
set -u
: "${1:?which desktops?}" "${2:?which ways?}"
cd "$(dirname "$0")/.." || exit
mkdir -p out || exit 1
failed=0
for d in $1; do for w in $2; do
  rm -f "out/$d-$w"*
  if LIMIT=100 ./rig.sh "$d" node probe/can.mjs "${w%-*}" "${w#*-}" --ignore-gpu-blocklist "${@:3}" >"out/$d-$w.out" 2>&1 && [ -s "out/$d-$w.json" ]; then
    tr -d '\n' <"out/$d-$w.json" | sed 's/  */ /g' && echo
  else
    failed=1
    echo "$d $w failed"
    tail -12 "out/$d-$w.out" | cut -c1-300
  fi
done; done
exit "$failed"
