#!/bin/sh
# Install one published @deepseek-ai/dsh version into a throwaway prefix and
# print the `--dsh-cmd` value the smoke script needs to drive it.
#
# Why a script: the smoke runs against "some DSH binary", and the CLI from npm
# is not the one on PATH. This keeps the version matrix reproducible without
# asking anyone to hand-assemble a command line.
#
# Usage:
#   scripts/smoke-dsh04/prepare-dsh-version.sh 0.3.0-rc.4 [/tmp/prefix]
#
# The npm cache is redirected by default because a root-owned ~/.npm answers
# EPERM; override it with NPM_CACHE=/your/cache.
#
# Prints two lines:
#   prefix:        the prefix the package was installed into
#   --dsh-cmd ...  the exact flag to pass to smoke.mjs

set -eu

version=${1:-}
prefix=${2:-}

if [ -z "$version" ]; then
  echo "usage: $0 <dsh-version> [prefix]" >&2
  exit 2
fi

if [ -z "$prefix" ]; then
  prefix="/tmp/dsh-prefix-$version"
fi

: "${NPM_CACHE:=/tmp/agycache}"

echo "installing @deepseek-ai/dsh@$version into $prefix" >&2
npm --cache "$NPM_CACHE" install "@deepseek-ai/dsh@$version" \
  --prefix "$prefix" --no-audit --no-fund >&2

cli="$prefix/node_modules/@deepseek-ai/dsh/lib/bin.js"
if [ ! -f "$cli" ]; then
  echo "expected CLI entry at $cli but it is missing" >&2
  exit 1
fi

# Prefer a Node that satisfies the CLI's engines. The desktop build ships one
# (Electron run as Node) and it reports the same version the profile boots with;
# DSH_NODE_EXECUTABLE is what the rest of this repository already uses for it.
if [ -n "${DSH_NODE_EXECUTABLE:-}" ] && [ -x "${DSH_NODE_EXECUTABLE}" ]; then
  runner="ELECTRON_RUN_AS_NODE=1 \"$DSH_NODE_EXECUTABLE\""
elif [ -x "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" ]; then
  runner="ELECTRON_RUN_AS_NODE=1 \"/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness\""
else
  runner=node
fi

echo "prefix: $prefix"
echo "--dsh-cmd $runner \"$cli\""
