#!/bin/bash
# clean.sh PACKAGE.tgz [DISTRO…]: what must somebody install on a fresh system before `npx paperhands demo` shows a hand?
# The screen is that of a rig next door, so that nothing but Node and the named libraries comes into the clean system. Pictures go to out/.
set -u
: "${1:?which package?}"
cd "$(dirname "$0")" || exit
package=$(realpath "$1"); shift; mkdir -p out && chmod 777 out
[ $# -gt 0 ] || set -- ubuntu:24.04 ubuntu:26.04 fedora:latest archlinux:latest
docker rm -f ph-screen-$$ >/dev/null 2>&1; docker volume create ph-x11-$$ >/dev/null
docker run -d --rm --name ph-screen-$$ --ipc=shareable -v ph-x11-$$:/tmp/.X11-unix -v "$PWD/out:/out" -e LIMIT=3000 ph-rig desk x11 sleep infinity >/dev/null
trap 'docker rm -f ph-screen-$$ >/dev/null; docker volume rm ph-x11-$$ >/dev/null' EXIT
for image; do
  # Node the way each system offers it; Ubuntu 24.04 only has 18, so there it comes from nodejs.org. The libraries are the ones that a desktop has brought along.
  case $image in
    ubuntu:24.04) node='apt-get update && apt-get install -y curl ca-certificates xz-utils && f=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/ | grep -o "node-v[0-9.]*-linux-x64.tar.xz" | head -1) && curl -fsSL https://nodejs.org/dist/latest-v24.x/$f | tar xJ -C /usr/local --strip 1' ;;
    ubuntu:*) node='apt-get update && apt-get install -y --no-install-recommends nodejs npm' ;;
    fedora:*) node='dnf install -y --setopt=install_weak_deps=False nodejs npm' ;;
    archlinux:*) node='pacman -Syu --noconfirm nodejs npm' ;;
  esac
  case $image in
    ubuntu:*) libraries='apt-get install -y --no-install-recommends libgtk-3-0t64 libnss3 libasound2t64 libgbm1 fonts-dejavu-core' ;;
    fedora:*) libraries='dnf install -y --setopt=install_weak_deps=False gtk3 nss alsa-lib mesa-libgbm libX11-xcb dejavu-sans-fonts' ;;
    archlinux:*) libraries='pacman -S --noconfirm gtk3 nss alsa-lib ttf-dejavu' ;;
  esac
  # Fedora: Chromium loads libX11-xcb while it runs and falls over without a word when it is not there
  tag=ph-clean-${image//[:.]/-}
  echo "== $image"
  printf 'FROM %s AS node\nENV DEBIAN_FRONTEND=noninteractive\nRUN %s\nFROM node AS desktop\nRUN %s\n' "$image" "$node" "$libraries" >"out/$tag.dockerfile"
  for stage in node desktop; do docker build -q -t "$tag:$stage" --target $stage - <"out/$tag.dockerfile" >/dev/null || continue 2; done
  try() {
    docker run --rm --init --shm-size=1g --ipc=container:ph-screen-$$ --security-opt seccomp=unconfined --user 1000 -e HOME=/tmp -e electron_config_cache=/electron -e DISPLAY=:99 -e NPM_CONFIG_UPDATE_NOTIFIER=false \
      -v ph-x11-$$:/tmp/.X11-unix -v "$package:/paperhands.tgz:ro" -v ph-electron:/electron "$tag:$1" bash -c "cd; npx --yes --package=/paperhands.tgz paperhands ${*:2}"
  }
  docker run --rm -v ph-electron:/c "$tag:node" chmod 777 /c
  echo "-- demo with node $(docker run --rm "$tag:node" node -v) alone:"; try node demo --once 2>&1 | head -c 1500
  echo "-- doctor:"; try node doctor 2>&1 | head -c 2500
  echo "-- demo with the libraries of a desktop:"
  try desktop demo --once 2>&1 & demo=$!
  for i in $(seq 60); do kill -0 $demo 2>/dev/null || break; docker exec ph-screen-$$ env DISPLAY=:99 RIG=x11 shot "/out/$tag-$i.png"; sleep .6; done
  wait $demo; echo "exit $?"
done
