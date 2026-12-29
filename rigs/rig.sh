#!/bin/bash
# rig.sh DESKTOP COMMAND…: runs a command in this folder on a Linux desktop without a monitor; pictures and logs go to out/. Needs docker.
#   rig.sh gnome node probe/can.mjs x11 x11      FILM=out/gnome.mp4 rig.sh gnome npx paperhands demo
set -u
: "${1:?which desktop?}"
cd "$(dirname "$0")" || exit
docker image inspect ph-rig >/dev/null 2>&1 || docker build -q -t ph-rig . || exit
mkdir -p out && chmod 777 out
# KDE and Hyprland draw through a graphics device only; the one that `modprobe vgem` makes is memory and no card.
vgem=$(for d in /sys/class/drm/*; do case $(readlink -f "$d/device") in */vgem) printf -- '--device /dev/dri/%s ' "${d##*/}" ;; esac; done)
# seccomp: Chromium makes its sandbox out of user namespaces, which docker forbids
exec docker run --rm $vgem --init --shm-size=1g --security-opt seccomp=unconfined -v "$PWD:/rig" -v "$PWD/inside:/rig/inside:ro" -w /rig \
  -e OUT=/rig/out -e PATH=/rig/inside:/usr/local/sbin:/usr/local/bin:/usr/bin \
  $(for v in FILM RIG_SIZE RIG_SCALE LIMIT BARE PROBE_TYPE PROBE_TOP PROBE_TAG PROBE_FOCUS PLAIN BLIND; do [ -n "${!v:-}" ] && printf -- '-e %s=%s ' $v "${!v}"; done) \
  ph-rig desk "$@"
