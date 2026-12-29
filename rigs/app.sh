#!/bin/bash
# app.sh PACKAGE.tgz: installs what `npm pack` made into app/, with its Electron, for the desktops to use
set -u
: "${1:?which package?}"
cd "$(dirname "$0")" || exit
rm -rf app/node_modules/paperhands; mkdir -p app && echo '{"private":true}' >app/package.json
(cd app && npm i --silent --no-fund "$(realpath "../$1" 2>/dev/null || realpath "$1")" && node node_modules/electron/install.js)
