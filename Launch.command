#!/bin/sh
cd -- "$(dirname -- "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'Install Node.js 22.12 or newer from https://nodejs.org/en/download'
  printf '%s\n' 'Then open this folder in Terminal and run: node tools/launch.mjs'
  exit 1
fi
exec node tools/launch.mjs
